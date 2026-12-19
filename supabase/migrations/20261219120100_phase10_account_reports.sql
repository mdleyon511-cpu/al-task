-- =============================================================================
-- AL Task Phase 10.1 — Confidential Account Reports
-- Reports are reviewed by people. This workflow never changes account status.
-- =============================================================================

create table public.account_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete restrict,
  reported_user_id uuid not null references public.profiles(id) on delete restrict,
  category text not null,
  details text not null,
  status text not null default 'submitted',
  assigned_to uuid references public.profiles(id) on delete set null,
  resolution_note text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint ar_not_self check (reporter_id <> reported_user_id),
  constraint ar_category_valid check (category in ('impersonation','spam','harassment','scam','other')),
  constraint ar_status_valid check (status in ('submitted','in_review','actioned','dismissed')),
  constraint ar_details_length check (char_length(btrim(details)) between 20 and 2000),
  constraint ar_resolution_length check (resolution_note is null or char_length(btrim(resolution_note)) between 8 and 1200),
  constraint ar_review_consistency check (
    (status in ('actioned','dismissed')) = (reviewed_at is not null and reviewed_by is not null)
  ),
  constraint ar_one_report_per_pair unique (reporter_id, reported_user_id)
);
create index ar_queue_idx on public.account_reports(status, created_at desc);
create index ar_reported_user_idx on public.account_reports(reported_user_id, created_at desc);
create index ar_reporter_history_idx on public.account_reports(reporter_id, created_at desc);
create trigger ar_set_updated_at before update on public.account_reports
  for each row execute function private.set_updated_at();

create table public.account_report_events (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.account_reports(id) on delete restrict,
  reporter_id uuid not null references public.profiles(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_kind text not null,
  visibility text not null default 'reporter',
  event_type text not null,
  status_from text,
  status_to text,
  message text not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint arev_actor_valid check (actor_kind in ('reporter','admin','system')),
  constraint arev_visibility_valid check (visibility in ('reporter','admin')),
  constraint arev_event_valid check (event_type in ('submitted','assigned','reviewed'))
);
create index arev_report_idx on public.account_report_events(report_id, created_at);
create trigger arev_append_only before update or delete on public.account_report_events
  for each row execute function private.prevent_mutation();

alter table public.account_reports enable row level security;
alter table public.account_report_events enable row level security;

create policy ar_select_reporter_or_trust on public.account_reports
  for select to authenticated
  using (reporter_id = (select auth.uid()) or (select private.has_admin_permission('trust.view')));
create policy arev_select_reporter_or_trust on public.account_report_events
  for select to authenticated
  using (
    (reporter_id = (select auth.uid()) and visibility = 'reporter')
    or (select private.has_admin_permission('trust.view'))
  );

revoke all on public.account_reports, public.account_report_events from public, anon, authenticated;
grant select on public.account_reports, public.account_report_events to authenticated;

create or replace function public.my_account_report_submit(
  p_reported_username text,
  p_category text,
  p_details text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reporter uuid := private.require_user();
  v_reported uuid;
  v_username text := regexp_replace(btrim(coalesce(p_reported_username,'')), '^@', '');
  v_report_id uuid;
begin
  if v_username !~ '^[A-Za-z0-9_]{3,30}$' then
    raise exception 'report_username_invalid' using errcode = 'check_violation';
  end if;
  if p_category not in ('impersonation','spam','harassment','scam','other') then
    raise exception 'report_category_invalid' using errcode = 'check_violation';
  end if;
  if char_length(btrim(coalesce(p_details,''))) < 20 or char_length(btrim(p_details)) > 2000 then
    raise exception 'report_details_invalid' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.account_reports r
      where r.reporter_id = v_reporter and r.created_at > clock_timestamp() - interval '24 hours') >= 5 then
    raise exception 'report_rate_limited' using errcode = 'too_many_connections';
  end if;

  select p.id into v_reported
  from public.profiles p
  where lower(p.username) = lower(v_username)
  limit 1;

  if not found then raise exception 'reported_user_not_found' using errcode = 'no_data_found'; end if;
  if v_reported = v_reporter then raise exception 'cannot_report_self' using errcode = 'check_violation'; end if;

  insert into public.account_reports(reporter_id,reported_user_id,category,details)
  values(v_reporter,v_reported,p_category,btrim(p_details))
  returning id into v_report_id;

  insert into public.account_report_events(report_id,reporter_id,actor_id,actor_kind,visibility,event_type,status_to,message)
  values(v_report_id,v_reporter,v_reporter,'reporter','reporter','submitted','submitted','Your report was submitted for confidential human review.');

  return v_report_id;
exception when unique_violation then
  raise exception 'report_already_submitted' using errcode = 'unique_violation';
end;
$$;

create or replace function public.my_account_reports_list(p_limit integer default 20,p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_limit integer := least(greatest(coalesce(p_limit,20),1),50);
  v_offset integer := least(greatest(coalesce(p_offset,0),0),10000);
  v_items jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_items
  from (
    select r.id,r.category,r.status,r.details,r.created_at,r.updated_at,
      target.username as reported_username,r.resolution_note
    from public.account_reports r
    join public.profiles target on target.id=r.reported_user_id
    where r.reporter_id=v_uid
    order by r.created_at desc
    limit v_limit offset v_offset
  ) x;
  return jsonb_build_object('items',v_items);
end;
$$;

create or replace function public.admin_account_reports_list(
  p_status text default null,
  p_search text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_admin_permission('trust.view');
  v_limit integer := least(greatest(coalesce(p_limit,25),1),50);
  v_offset integer := least(greatest(coalesce(p_offset,0),0),10000);
  v_total bigint;
  v_items jsonb;
begin
  if p_status is not null and p_status not in ('submitted','in_review','actioned','dismissed') then
    raise exception 'report_filter_invalid' using errcode = 'check_violation';
  end if;
  select count(*) into v_total
  from public.account_reports r
  join public.profiles reporter on reporter.id=r.reporter_id
  join public.profiles target on target.id=r.reported_user_id
  where (p_status is null or r.status=p_status)
    and (coalesce(btrim(p_search),'')='' or reporter.username ilike '%'||left(btrim(p_search),60)||'%'
      or target.username ilike '%'||left(btrim(p_search),60)||'%' or r.id::text ilike '%'||left(btrim(p_search),60)||'%');

  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_items
  from (
    select r.id,r.category,r.details,r.status,r.created_at,r.updated_at,r.assigned_to,
      reporter.username as reporter_username,target.username as reported_username,
      reviewer.username as reviewer,r.resolution_note,
      (select count(*)::integer from public.account_reports rr
        where rr.reported_user_id=r.reported_user_id
          and rr.created_at >= clock_timestamp()-interval '30 days') as target_reports_30d,
      (select count(distinct rr.reporter_id)::integer from public.account_reports rr
        where rr.reported_user_id=r.reported_user_id
          and rr.created_at >= clock_timestamp()-interval '30 days') as distinct_reporters_30d,
      (select count(*)::integer from public.account_reports rr
        where rr.reporter_id=r.reporter_id
          and rr.created_at >= clock_timestamp()-interval '30 days') as reports_by_reporter_30d
    from public.account_reports r
    join public.profiles reporter on reporter.id=r.reporter_id
    join public.profiles target on target.id=r.reported_user_id
    left join public.profiles reviewer on reviewer.id=r.assigned_to
    where (p_status is null or r.status=p_status)
      and (coalesce(btrim(p_search),'')='' or reporter.username ilike '%'||left(btrim(p_search),60)||'%'
        or target.username ilike '%'||left(btrim(p_search),60)||'%' or r.id::text ilike '%'||left(btrim(p_search),60)||'%')
    order by r.created_at desc
    limit v_limit offset v_offset
  ) x;
  return jsonb_build_object('items',v_items,'total',v_total,'hasNext',v_offset+v_limit<v_total);
end;
$$;

create or replace function public.admin_account_report_assign(
  p_report_id uuid,
  p_reviewer_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $phase10$
declare
  v_admin uuid := private.require_admin_permission('trust.assign');
  v_report public.account_reports;
  v_old uuid;
begin
  if not private.user_has_admin_permission(p_reviewer_id,'trust.review') then
    raise exception 'reviewer_not_authorised' using errcode = '42501';
  end if;
  select * into v_report from public.account_reports r where r.id=p_report_id for update;
  if not found then raise exception 'report_not_found' using errcode = 'no_data_found'; end if;
  if v_report.reporter_id=v_admin then raise exception 'cannot_review_own_request' using errcode = '42501'; end if;
  if v_report.status in ('actioned','dismissed') then raise exception 'report_closed' using errcode = 'check_violation'; end if;
  if v_report.reporter_id=p_reviewer_id then raise exception 'cannot_review_own_request' using errcode = '42501'; end if;
  v_old := v_report.assigned_to;
  update public.account_reports set assigned_to=p_reviewer_id,
    status=case when status='submitted' then 'in_review' else status end
  where id=p_report_id;
  insert into public.account_report_events(report_id,reporter_id,actor_id,actor_kind,visibility,event_type,status_from,status_to,message)
  values(p_report_id,v_report.reporter_id,v_admin,'admin','admin','assigned',v_report.status,
    case when v_report.status='submitted' then 'in_review' else v_report.status end,'Report reviewer assignment changed.');
  perform private.log_admin_activity('account_report_assign','account_reports',p_report_id::text,
    jsonb_build_object('assigned_to',v_old),jsonb_build_object('assigned_to',p_reviewer_id));
end;
$phase10$;

create or replace function public.admin_account_report_review(
  p_report_id uuid,
  p_status text,
  p_resolution_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.review');
  v_report public.account_reports;
begin
  if p_status not in ('in_review','actioned','dismissed') then
    raise exception 'report_status_invalid' using errcode = 'check_violation';
  end if;
  if p_status in ('actioned','dismissed')
     and char_length(btrim(coalesce(p_resolution_note,''))) < 8 then
    raise exception 'report_resolution_required' using errcode = 'check_violation';
  end if;

  select * into v_report from public.account_reports r where r.id=p_report_id for update;
  if not found then raise exception 'report_not_found' using errcode = 'no_data_found'; end if;
  if v_report.reporter_id = v_admin then raise exception 'cannot_review_own_request' using errcode = '42501'; end if;
  if v_report.status in ('actioned','dismissed') then raise exception 'report_closed' using errcode = 'check_violation'; end if;
  if v_report.assigned_to is not null and v_report.assigned_to<>v_admin then
    raise exception 'report_assigned_to_another_reviewer' using errcode = '42501';
  end if;

  update public.account_reports
  set status=p_status,
      resolution_note=case when p_status in ('actioned','dismissed') then btrim(p_resolution_note) else resolution_note end,
      reviewed_by=case when p_status in ('actioned','dismissed') then v_admin else reviewed_by end,
      reviewed_at=case when p_status in ('actioned','dismissed') then clock_timestamp() else reviewed_at end
  where id=p_report_id;

  insert into public.account_report_events(report_id,reporter_id,actor_id,actor_kind,visibility,event_type,status_from,status_to,message)
  values(p_report_id,v_report.reporter_id,v_admin,'admin','reporter','reviewed',v_report.status,p_status,
    case when p_status='in_review' then 'Your report is being reviewed.'
         when p_status='actioned' then 'Your report was reviewed and appropriate action was recorded.'
         else 'Your report was reviewed and dismissed.' end);

  perform private.log_admin_activity('account_report_review','account_reports',p_report_id::text,
    jsonb_build_object('status',v_report.status),
    jsonb_build_object('status',p_status,'resolution_note',p_resolution_note));
end;
$$;

revoke all on function public.my_account_report_submit(text,text,text) from public,anon,authenticated,service_role;
revoke all on function public.my_account_reports_list(integer,integer) from public,anon,authenticated,service_role;
revoke all on function public.admin_account_reports_list(text,text,integer,integer) from public,anon,authenticated,service_role;
revoke all on function public.admin_account_report_assign(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.admin_account_report_review(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.my_account_report_submit(text,text,text) to authenticated;
grant execute on function public.my_account_reports_list(integer,integer) to authenticated;
grant execute on function public.admin_account_reports_list(text,text,integer,integer) to authenticated;
grant execute on function public.admin_account_report_assign(uuid,uuid) to authenticated;
grant execute on function public.admin_account_report_review(uuid,text,text) to authenticated;

comment on table public.account_reports is
  'Phase 10: confidential user reports; only a human reviewer can resolve them. Report counts never change account_status.';
comment on function public.my_account_report_submit(text,text,text) is
  'RPC (authenticated): submit one confidential report per reporter/target pair, max five reports per 24 hours; does not change account status.';
comment on function public.admin_account_report_review(uuid,text,text) is
  'RPC (admin: trust.review): record report review outcome and audit event; it never bans, suspends or restricts the reported account.';
