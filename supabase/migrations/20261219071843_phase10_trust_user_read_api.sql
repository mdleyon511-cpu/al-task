-- AL Task Phase 10: safe Trust Center read APIs.
-- The Phase 10 case tables, RLS policies, private evidence bucket, reviewer
-- RPCs and restriction engine already existed in the linked database before
-- this repository migration was recorded. Validate that foundation first;
-- never recreate or overwrite live case history.
do $precheck$
begin
  if to_regclass('public.account_appeals') is null
     or to_regclass('public.account_appeal_events') is null
     or to_regclass('public.account_appeal_evidence') is null
     or to_regclass('public.account_appeal_internal_notes') is null
     or to_regclass('public.account_reports') is null
     or to_regclass('public.account_report_events') is null
     or to_regclass('public.account_report_internal_notes') is null
     or to_regclass('public.account_restrictions') is null then
    raise exception 'phase10_trust_schema_missing';
  end if;
  if not exists (select 1 from storage.buckets where id='account-appeals' and public=false
                 and file_size_limit=5242880
                 and allowed_mime_types=array['image/png','image/jpeg','image/webp']) then
    raise exception 'phase10_private_evidence_bucket_missing_or_misconfigured';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.account_appeals'::regclass)
     or not (select relrowsecurity from pg_class where oid='public.account_appeal_events'::regclass)
     or not (select relrowsecurity from pg_class where oid='public.account_appeal_evidence'::regclass)
     or not (select relrowsecurity from pg_class where oid='public.account_reports'::regclass)
     or not (select relrowsecurity from pg_class where oid='public.account_restrictions'::regclass) then
    raise exception 'phase10_trust_rls_not_enabled';
  end if;
  if to_regprocedure('public.trust_submit_appeal(text,uuid,uuid,text,text)') is null
     or to_regprocedure('public.trust_decide_appeal(uuid,text,text,text)') is null
     or to_regprocedure('public.trust_restrict_account(uuid,text,text,text,integer,boolean,boolean,text)') is null
     or to_regprocedure('public.trust_submit_account_report(text,text,text)') is null then
    raise exception 'phase10_trust_review_rpc_missing';
  end if;
end;
$precheck$;

create or replace function public.trust_my_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_out jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode='28000'; end if;
  perform public.trust_refresh_my_restriction();

  select jsonb_build_object(
    'account_status',p.account_status::text,
    'restrictions',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',r.id,'restriction_level',r.restriction_level,'public_reason',r.public_reason,
        'is_permanent',r.is_permanent,'is_emergency',r.is_emergency,
        'effective_at',r.effective_at,'expires_at',r.expires_at,'lifted_at',r.lifted_at,'lift_reason',r.lift_reason
      ) order by r.created_at desc)
      from public.account_restrictions r where r.user_id=v_uid
    ),'[]'::jsonb),
    'appeals',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',a.id,'appeal_type',a.appeal_type,'subject',a.subject,'status',a.status,
        'decision_public_reason',a.decision_public_reason,'created_at',a.created_at,'updated_at',a.updated_at,
        'target_label',case when a.appeal_type='verification'
          then coalesce(una.account_username,una.account_url,n.name,'Network verification')
          else coalesce(ar.restriction_level,'Account restriction') end
      ) order by a.created_at desc)
      from public.account_appeals a
      left join public.network_account_verification_requests vr on vr.id=a.verification_request_id
      left join public.user_network_accounts una on una.id=vr.user_network_account_id
      left join public.networks n on n.id=una.network_id
      left join public.account_restrictions ar on ar.id=a.restriction_id
      where a.user_id=v_uid
    ),'[]'::jsonb),
    'verifications',coalesce((
      select jsonb_agg(jsonb_build_object(
        'request_id',vr.id,'account_id',una.id,'network_name',n.name,
        'account_username',una.account_username,'account_url',una.account_url,
        'status',vr.status::text,'review_note',vr.review_note,'reviewed_at',vr.reviewed_at,'created_at',vr.created_at
      ) order by vr.created_at desc)
      from public.network_account_verification_requests vr
      join public.user_network_accounts una on una.id=vr.user_network_account_id
      join public.networks n on n.id=una.network_id
      where vr.user_id=v_uid
    ),'[]'::jsonb),
    'reports',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',r.id,'target_username',r.target_username_snapshot,'category',r.category,
        'status',r.status,'resolution_note',r.resolution_note,'created_at',r.created_at
      ) order by r.created_at desc)
      from public.account_reports r where r.reporter_id=v_uid
    ),'[]'::jsonb)
  ) into v_out
  from public.profiles p where p.id=v_uid;

  if v_out is null then raise exception 'profile_not_found' using errcode='no_data_found'; end if;
  return v_out;
end;
$function$;

create or replace function public.trust_my_appeal(p_appeal_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_out jsonb;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode='28000'; end if;
  select jsonb_build_object(
    'appeal',jsonb_build_object(
      'id',a.id,'appeal_type',a.appeal_type,'subject',a.subject,'message',a.message,'status',a.status,
      'decision_public_reason',a.decision_public_reason,'created_at',a.created_at,'updated_at',a.updated_at,'decided_at',a.decided_at
    ),
    'verification',case when a.verification_request_id is null then null else (
      select jsonb_build_object(
        'request_id',vr.id,'status',vr.status::text,'review_note',vr.review_note,'reviewed_at',vr.reviewed_at,
        'account_username',una.account_username,'account_url',una.account_url,'network_name',n.name
      )
      from public.network_account_verification_requests vr
      join public.user_network_accounts una on una.id=vr.user_network_account_id
      join public.networks n on n.id=una.network_id
      where vr.id=a.verification_request_id and vr.user_id=v_uid
    ) end,
    'restriction',case when a.restriction_id is null then null else (
      select jsonb_build_object(
        'id',r.id,'restriction_level',r.restriction_level,'public_reason',r.public_reason,
        'is_permanent',r.is_permanent,'is_emergency',r.is_emergency,
        'effective_at',r.effective_at,'expires_at',r.expires_at,'lifted_at',r.lifted_at,'lift_reason',r.lift_reason
      ) from public.account_restrictions r where r.id=a.restriction_id and r.user_id=v_uid
    ) end,
    'evidence',coalesce((
      select jsonb_agg(jsonb_build_object('id',e.id,'object_path',e.object_path,'original_name',e.original_name,
        'mime_type',e.mime_type,'size_bytes',e.size_bytes,'created_at',e.created_at) order by e.created_at)
      from public.account_appeal_evidence e where e.appeal_id=a.id and e.user_id=v_uid
    ),'[]'::jsonb),
    'events',coalesce((
      select jsonb_agg(jsonb_build_object('event_type',ev.event_type,'from_status',ev.from_status,
        'to_status',ev.to_status,'message',ev.message,'actor_kind',ev.actor_kind,'metadata',ev.metadata,'created_at',ev.created_at)
        order by ev.created_at)
      from public.account_appeal_events ev where ev.appeal_id=a.id and ev.user_id=v_uid and ev.visibility='public'
    ),'[]'::jsonb)
  ) into v_out
  from public.account_appeals a
  where a.id=p_appeal_id and a.user_id=v_uid;

  if v_out is null then raise exception 'appeal_not_found' using errcode='no_data_found'; end if;
  return v_out;
end;
$function$;

create or replace function public.trust_my_reports()
returns table(report_id uuid,target_username text,category text,status text,resolution_note text,created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $function$
  select r.id,r.target_username_snapshot,r.category,r.status,r.resolution_note,r.created_at
  from public.account_reports r
  where r.reporter_id=(select auth.uid())
  order by r.created_at desc
  limit 100;
$function$;

comment on function public.trust_my_overview() is 'User-only Trust Center overview. Returns only own appeal, restriction, verification and report metadata; excludes internal reviewer notes and identities.';
comment on function public.trust_my_appeal(uuid) is 'User-only appeal detail and public event history. Internal notes and reviewer-only material are never returned.';
comment on function public.trust_my_reports() is 'User-only report history. Returns only reports submitted by auth.uid().';

do $trust_acl$
declare r record;
begin
  for r in
    select p.oid::regprocedure as signature
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'trust_my_%'
  loop
    execute format('revoke all on function %s from public, anon',r.signature);
    execute format('grant execute on function %s to authenticated',r.signature);
  end loop;
end;
$trust_acl$;
