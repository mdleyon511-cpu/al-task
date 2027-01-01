-- Phase 10 follow-up: prevent direct account-status bypass and preserve active restriction state.
begin;
revoke all on function public.admin_set_account_status(uuid, public.account_status, text) from public, anon, authenticated;
CREATE OR REPLACE FUNCTION public.trust_decide_appeal(p_appeal_id uuid, p_decision text, p_public_reason text, p_internal_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_admin uuid := private.require_admin_permission('trust_appeals.review');
  v_a public.account_appeals%rowtype;
  v_req public.network_account_verification_requests%rowtype;
  v_acc public.user_network_accounts%rowtype;
  v_restriction public.account_restrictions%rowtype;
  v_new_status text;
begin
  select * into v_a from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_a.user_id=v_admin then raise exception 'cannot_review_own_appeal' using errcode = '42501'; end if;
  if v_a.status not in ('pending','in_review') then raise exception 'appeal_already_decided' using errcode = 'check_violation'; end if;
  if v_a.assigned_reviewer_id is not null and v_a.assigned_reviewer_id<>v_admin then
    raise exception 'appeal_assigned_to_another_reviewer' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') or char_length(btrim(coalesce(p_public_reason,''))) not between 10 and 500 then
    raise exception 'appeal_decision_invalid' using errcode = 'check_violation';
  end if;
  if p_internal_note is not null and char_length(p_internal_note)>1500 then raise exception 'internal_note_too_long' using errcode = 'check_violation'; end if;

  if v_a.appeal_type='verification' and p_decision='approve' then
    select * into v_req from public.network_account_verification_requests r where r.id=v_a.verification_request_id for update;
    if not found or v_req.status<>'rejected' then raise exception 'verification_appeal_target_changed' using errcode = 'check_violation'; end if;
    select * into v_acc from public.user_network_accounts a where a.id=v_req.user_network_account_id for update;
    if not found or v_acc.status<>'rejected' then raise exception 'verification_account_not_reopenable' using errcode = 'check_violation'; end if;
    if exists(select 1 from public.user_network_accounts a where a.user_id=v_acc.user_id and a.network_id=v_acc.network_id and a.id<>v_acc.id and a.status in ('pending','manual_review','verified'))
      or exists(select 1 from public.user_network_accounts a where a.network_id=v_acc.network_id and a.normalized_identifier=v_acc.normalized_identifier and a.id<>v_acc.id and a.status in ('pending','manual_review','verified')) then
      raise exception 'verification_slot_conflict' using errcode = 'unique_violation';
    end if;
    update public.user_network_accounts set status='manual_review' where id=v_acc.id;
    update public.network_account_verification_requests
      set status='manual_review',reviewed_by=null,reviewed_at=null,review_note=null,verified_by_method=null
      where id=v_req.id;
    v_new_status:='approved';
    perform private.trust_write_appeal_event(v_a.id,v_a.user_id,'status_changed',v_a.status,'approved','public',
      'Your appeal was accepted. The network account has returned to manual verification review; it is not verified yet.',v_admin,'admin','{}'::jsonb);
  elsif v_a.appeal_type='restriction' and p_decision='approve' then
    select * into v_restriction from public.account_restrictions r where r.id=v_a.restriction_id for update;
    if not found or v_restriction.lifted_at is not null then raise exception 'restriction_already_lifted' using errcode = 'check_violation'; end if;
    update public.account_restrictions set lifted_at=now(),lifted_by=v_admin,lift_reason=p_public_reason where id=v_restriction.id;
    if not exists (
      select 1 from public.account_restrictions active
      where active.user_id = v_a.user_id
        and active.id <> v_restriction.id
        and active.lifted_at is null
    ) then
      update public.profiles set account_status='active' where id=v_a.user_id;
    end if;
    v_new_status:='approved';
  else
    v_new_status:='rejected';
  end if;

  update public.account_appeals set status=v_new_status,decision_public_reason=btrim(p_public_reason),decided_by=v_admin,decided_at=now()
    where id=v_a.id;
  perform private.trust_write_appeal_event(v_a.id,v_a.user_id,'status_changed',v_a.status,v_new_status,'public',
    case when v_new_status='approved' then 'Your appeal was accepted. '||btrim(p_public_reason) else 'Your appeal was not approved. '||btrim(p_public_reason) end,
    v_admin,'admin','{}'::jsonb);
  if p_internal_note is not null and char_length(btrim(p_internal_note))>=3 then
    insert into public.account_appeal_internal_notes(appeal_id,author_id,body) values (v_a.id,v_admin,btrim(p_internal_note));
    perform private.trust_write_appeal_event(v_a.id,v_a.user_id,'note_added',null,null,'internal','Internal review note added.',v_admin,'admin','{}'::jsonb);
  end if;
  perform private.create_notification(v_a.user_id,'security_event','Appeal decision updated',
    case when v_new_status='approved' then 'Your account appeal was accepted.' else 'Your account appeal was reviewed. Open the Trust Center to see the decision.' end,
    'account_appeal',v_a.id);
  perform private.log_admin_activity('trust_decide_appeal','account_appeals',v_a.id::text,
    jsonb_build_object('status',v_a.status),jsonb_build_object('status',v_new_status,'decision',p_decision,'reason',p_public_reason));
end;
$function$;
CREATE OR REPLACE FUNCTION public.trust_submit_appeal(p_appeal_type text, p_verification_request_id uuid, p_restriction_id uuid, p_subject text, p_message text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid;
  v_owner uuid;
  v_status text;
  v_restriction_lifted boolean;
  v_account_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then raise exception 'profile_not_found' using errcode = 'no_data_found'; end if;
  if p_appeal_type is null or p_appeal_type not in ('verification','restriction') then raise exception 'invalid_appeal_type' using errcode = 'check_violation'; end if;
  if char_length(btrim(coalesce(p_subject,''))) not between 5 and 120
     or char_length(btrim(coalesce(p_message,''))) not between 20 and 3000 then
    raise exception 'appeal_details_invalid' using errcode = 'check_violation';
  end if;
  -- Expire an ended temporary restriction when the user returns to the Trust Center.
  if p_appeal_type = 'restriction' then
    update public.account_restrictions r
      set lifted_at = now(), lifted_by = v_uid, lift_reason = 'Temporary restriction period ended.'
      where r.id = p_restriction_id and r.user_id = v_uid and r.lifted_at is null
        and r.expires_at is not null and r.expires_at <= now();
    if found and not exists (
      select 1 from public.account_restrictions active
      where active.user_id = v_uid and active.lifted_at is null
    ) then
      update public.profiles set account_status = 'active' where id = v_uid;
    end if;
    select r.user_id,(r.lifted_at is not null) into v_owner,v_restriction_lifted from public.account_restrictions r where r.id = p_restriction_id;
    if v_owner is distinct from v_uid or v_restriction_lifted is distinct from false then raise exception 'restriction_not_appealable' using errcode = 'check_violation'; end if;
    if exists (select 1 from public.account_appeals a where a.restriction_id=p_restriction_id and a.status in ('pending','in_review')) then
      raise exception 'appeal_already_open' using errcode = 'unique_violation';
    end if;
  else
    select r.user_id,r.status::text,r.user_network_account_id into v_owner,v_status,v_account_id
      from public.network_account_verification_requests r where r.id=p_verification_request_id for update;
    if v_owner is distinct from v_uid or v_status <> 'rejected' then raise exception 'verification_not_appealable' using errcode = 'check_violation'; end if;
    if exists (select 1 from public.account_appeals a where a.verification_request_id=p_verification_request_id and a.status in ('pending','in_review')) then
      raise exception 'appeal_already_open' using errcode = 'unique_violation';
    end if;
  end if;
  if (select count(*) from public.account_appeals a where a.user_id=v_uid and a.created_at > now()-interval '7 days') >= 5 then
    raise exception 'appeal_rate_limited' using errcode = 'check_violation';
  end if;
  insert into public.account_appeals(user_id,appeal_type,verification_request_id,restriction_id,subject,message)
  values (v_uid,p_appeal_type,p_verification_request_id,p_restriction_id,btrim(p_subject),btrim(p_message))
  returning id into v_id;
  perform private.trust_write_appeal_event(v_id,v_uid,'submitted',null,'pending','public','Your appeal was submitted and is waiting for a human review.',v_uid,'user','{}'::jsonb);
  perform private.create_notification(v_uid,'security_event','Appeal received','Your account appeal was received and added to the human review queue.','account_appeal',v_id);
  return v_id;
end;
$function$;
commit;
