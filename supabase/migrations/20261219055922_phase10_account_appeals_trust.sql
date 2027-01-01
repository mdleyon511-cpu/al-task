-- AL Task Phase 10: Account Appeal & Trust Management
-- Additive migration. Existing accounts, verification decisions, wallet records and support tickets are preserved.
-- Reports never trigger an automatic restriction. Every trust decision is made by an authorised human reviewer.

-- ---------------------------------------------------------------------------
-- 1. Trust data model
-- ---------------------------------------------------------------------------
create table public.account_restrictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete restrict,
  restriction_level text not null check (restriction_level in ('restricted','suspended')),
  public_reason text not null check (char_length(btrim(public_reason)) between 10 and 500),
  internal_reason text not null default '' check (char_length(internal_reason) <= 1000),
  is_permanent boolean not null default false,
  is_emergency boolean not null default false,
  emergency_basis text,
  duration_days smallint,
  effective_at timestamptz not null default now(),
  expires_at timestamptz,
  created_by uuid not null references public.profiles(id) on delete restrict,
  lifted_at timestamptz,
  lifted_by uuid references public.profiles(id) on delete restrict,
  lift_reason text,
  created_at timestamptz not null default now(),
  constraint ar_permanent_requires_emergency check (
    (not is_permanent and duration_days between 1 and 90 and expires_at is not null)
    or
    (is_permanent and is_emergency and char_length(btrim(coalesce(emergency_basis,''))) between 20 and 500
      and duration_days is null and expires_at is null)
  ),
  constraint ar_emergency_basis check (
    (is_emergency and char_length(btrim(coalesce(emergency_basis,''))) between 20 and 500)
    or (not is_emergency and emergency_basis is null)
  ),
  constraint ar_lift_consistency check (
    (lifted_at is null and lifted_by is null and lift_reason is null)
    or (lifted_at is not null and lifted_by is not null and char_length(btrim(coalesce(lift_reason,''))) between 5 and 500)
  )
);
create unique index ar_one_active_restriction_per_user on public.account_restrictions(user_id) where lifted_at is null;
create index ar_user_history_idx on public.account_restrictions(user_id, created_at desc);
create index ar_active_expiry_idx on public.account_restrictions(expires_at) where lifted_at is null and expires_at is not null;

create table public.account_appeals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete restrict,
  appeal_type text not null check (appeal_type in ('verification','restriction')),
  verification_request_id uuid references public.network_account_verification_requests(id) on delete restrict,
  restriction_id uuid references public.account_restrictions(id) on delete restrict,
  subject text not null check (char_length(btrim(subject)) between 5 and 120),
  message text not null check (char_length(btrim(message)) between 20 and 3000),
  status text not null default 'pending' check (status in ('pending','in_review','approved','rejected','withdrawn')),
  assigned_reviewer_id uuid references public.profiles(id) on delete restrict,
  assigned_at timestamptz,
  decision_public_reason text,
  decided_by uuid references public.profiles(id) on delete restrict,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint aa_target_matches_type check (
    (appeal_type = 'verification' and verification_request_id is not null and restriction_id is null)
    or (appeal_type = 'restriction' and restriction_id is not null and verification_request_id is null)
  ),
  constraint aa_decision_consistency check (
    (status in ('approved','rejected') and decided_by is not null and decided_at is not null
      and char_length(btrim(coalesce(decision_public_reason,''))) between 10 and 500)
    or (status not in ('approved','rejected') and decided_by is null and decided_at is null and decision_public_reason is null)
  )
);
create index aa_user_history_idx on public.account_appeals(user_id, created_at desc);
create index aa_admin_queue_idx on public.account_appeals(status, created_at asc);
create index aa_assignee_idx on public.account_appeals(assigned_reviewer_id, status) where assigned_reviewer_id is not null;
create unique index aa_one_open_verification_appeal on public.account_appeals(verification_request_id)
  where appeal_type = 'verification' and status in ('pending','in_review');
create unique index aa_one_open_restriction_appeal on public.account_appeals(restriction_id)
  where appeal_type = 'restriction' and status in ('pending','in_review');

create table public.account_appeal_evidence (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.account_appeals(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete restrict,
  bucket text not null default 'account-appeals' check (bucket = 'account-appeals'),
  object_path text not null unique check (char_length(object_path) between 10 and 512),
  original_name text not null check (char_length(btrim(original_name)) between 1 and 120),
  mime_type text not null check (mime_type in ('image/png','image/jpeg','image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 5242880),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index aae_appeal_idx on public.account_appeal_evidence(appeal_id, created_at);

create table public.account_appeal_events (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.account_appeals(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete restrict,
  event_type text not null check (event_type in ('submitted','assigned','status_changed','evidence_added','note_added','withdrawn','restriction_reopened')),
  from_status text,
  to_status text,
  visibility text not null default 'public' check (visibility in ('public','internal')),
  message text not null check (char_length(btrim(message)) between 1 and 700),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_kind text not null check (actor_kind in ('user','admin','system')),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 4096),
  created_at timestamptz not null default now()
);
create index aae_events_user_idx on public.account_appeal_events(user_id, appeal_id, created_at desc);

create table public.account_appeal_internal_notes (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.account_appeals(id) on delete restrict,
  author_id uuid not null references public.profiles(id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 3 and 1500),
  created_at timestamptz not null default now()
);
create index aain_appeal_idx on public.account_appeal_internal_notes(appeal_id, created_at desc);

create table public.account_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete restrict,
  target_user_id uuid not null references public.profiles(id) on delete restrict,
  target_username_snapshot text not null check (char_length(target_username_snapshot) between 3 and 30),
  category text not null check (category in ('impersonation','spam','fraud','harassment','other')),
  details text not null check (char_length(btrim(details)) between 20 and 2000),
  status text not null default 'open' check (status in ('open','in_review','dismissed','action_taken')),
  assigned_reviewer_id uuid references public.profiles(id) on delete restrict,
  assigned_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete restrict,
  reviewed_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint account_report_not_self check (reporter_id <> target_user_id),
  constraint account_report_resolution check (
    (status in ('dismissed','action_taken') and reviewed_by is not null and reviewed_at is not null
      and char_length(btrim(coalesce(resolution_note,''))) between 10 and 500)
    or (status in ('open','in_review') and reviewed_by is null and reviewed_at is null and resolution_note is null)
  )
);
create index account_reports_queue_idx on public.account_reports(status, created_at asc);
create index account_reports_target_idx on public.account_reports(target_user_id, created_at desc);
create index account_reports_reporter_idx on public.account_reports(reporter_id, created_at desc);
create index account_reports_assignee_idx on public.account_reports(assigned_reviewer_id, status) where assigned_reviewer_id is not null;
create unique index account_reports_one_open_per_pair on public.account_reports(reporter_id, target_user_id)
  where status in ('open','in_review');

create table public.account_report_events (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.account_reports(id) on delete restrict,
  reporter_id uuid not null references public.profiles(id) on delete restrict,
  event_type text not null check (event_type in ('submitted','assigned','status_changed','note_added')),
  from_status text,
  to_status text,
  visibility text not null default 'public' check (visibility in ('public','internal')),
  message text not null check (char_length(btrim(message)) between 1 and 700),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_kind text not null check (actor_kind in ('user','admin','system')),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 4096),
  created_at timestamptz not null default now()
);
create index are_report_idx on public.account_report_events(reporter_id, report_id, created_at desc);

create table public.account_report_internal_notes (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.account_reports(id) on delete restrict,
  author_id uuid not null references public.profiles(id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 3 and 1500),
  created_at timestamptz not null default now()
);
create index arin_report_idx on public.account_report_internal_notes(report_id, created_at desc);

create trigger account_appeals_set_updated_at before update on public.account_appeals
  for each row execute function private.set_updated_at();
create trigger account_reports_set_updated_at before update on public.account_reports
  for each row execute function private.set_updated_at();
create trigger account_appeal_events_append_only before update or delete on public.account_appeal_events
  for each row execute function private.prevent_mutation();
create trigger account_report_events_append_only before update or delete on public.account_report_events
  for each row execute function private.prevent_mutation();
create trigger account_appeal_internal_notes_append_only before update or delete on public.account_appeal_internal_notes
  for each row execute function private.prevent_mutation();
create trigger account_report_internal_notes_append_only before update or delete on public.account_report_internal_notes
  for each row execute function private.prevent_mutation();

comment on table public.account_restrictions is 'Phase 10: human-issued account restrictions; no report-count automation; history is retained.';
comment on table public.account_appeals is 'Phase 10: user-submitted verification or restriction appeals with auditable human review.';
comment on table public.account_appeal_evidence is 'Phase 10: private image evidence; only registered files can be signed for a short duration.';
comment on table public.account_reports is 'Phase 10: user account reports for human review only; reports never automatically restrict accounts.';

-- ---------------------------------------------------------------------------
-- 2. Permissions and role assignments
-- ---------------------------------------------------------------------------
insert into public.admin_permissions(code, section, description) values
  ('trust_appeals.view','trust_center','View account appeals, account reports and restriction history'),
  ('trust_appeals.review','trust_center','Assign and decide account appeals; review evidence and add internal notes'),
  ('trust_reports.view','trust_center','View account reports and report history'),
  ('trust_reports.review','trust_center','Assign and resolve account reports'),
  ('trust_accounts.restrict','trust_center','Issue, suspend, restrict and reactivate user accounts')
on conflict (code) do nothing;

insert into public.admin_role_permissions(role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code in ('trust_appeals.view','trust_reports.view')
where r.code in ('moderator','support_admin')
on conflict do nothing;

insert into public.admin_role_permissions(role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code in ('trust_appeals.review','trust_reports.review','trust_accounts.restrict')
where r.code in ('moderator','super_admin')
on conflict do nothing;


-- The Admin UI reads explicit permission rows. Super Admin is also granted these codes in its role map,
-- while private.has_admin_permission() continues to enforce the same special-role rule at the database boundary.
insert into public.admin_role_permissions(role_id, permission_id)
select r.id,p.id from public.admin_roles r cross join public.admin_permissions p
where r.code='super_admin' and p.code in (
 'trust_appeals.view','trust_appeals.review','trust_reports.view','trust_reports.review','trust_accounts.restrict'
) on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 3. RLS: owners can read their own history; admins are permission-scoped.
-- Browsers never write directly to trust tables.
-- ---------------------------------------------------------------------------
alter table public.account_restrictions enable row level security;
alter table public.account_appeals enable row level security;
alter table public.account_appeal_evidence enable row level security;
alter table public.account_appeal_events enable row level security;
alter table public.account_appeal_internal_notes enable row level security;
alter table public.account_reports enable row level security;
alter table public.account_report_events enable row level security;
alter table public.account_report_internal_notes enable row level security;

create policy account_restrictions_read_owner on public.account_restrictions
  for select to authenticated using (user_id = (select auth.uid()));
create policy account_restrictions_read_admin on public.account_restrictions
  for select to authenticated using ((select private.has_any_admin_permission(array['trust_appeals.view','trust_accounts.restrict'])));

create policy account_appeals_read_owner on public.account_appeals
  for select to authenticated using (user_id = (select auth.uid()));
create policy account_appeals_read_admin on public.account_appeals
  for select to authenticated using ((select private.has_admin_permission('trust_appeals.view')));

create policy account_appeal_evidence_read_owner on public.account_appeal_evidence
  for select to authenticated using (user_id = (select auth.uid()));
create policy account_appeal_evidence_read_admin on public.account_appeal_evidence
  for select to authenticated using ((select private.has_admin_permission('trust_appeals.view')));

create policy account_appeal_events_read_owner on public.account_appeal_events
  for select to authenticated using (user_id = (select auth.uid()) and visibility = 'public');
create policy account_appeal_events_read_admin on public.account_appeal_events
  for select to authenticated using ((select private.has_admin_permission('trust_appeals.view')));

create policy account_appeal_internal_notes_read_admin on public.account_appeal_internal_notes
  for select to authenticated using ((select private.has_admin_permission('trust_appeals.review')));

create policy account_reports_read_owner on public.account_reports
  for select to authenticated using (reporter_id = (select auth.uid()));
create policy account_reports_read_admin on public.account_reports
  for select to authenticated using ((select private.has_admin_permission('trust_reports.view')));

create policy account_report_events_read_owner on public.account_report_events
  for select to authenticated using (reporter_id = (select auth.uid()) and visibility = 'public');
create policy account_report_events_read_admin on public.account_report_events
  for select to authenticated using ((select private.has_admin_permission('trust_reports.view')));

create policy account_report_internal_notes_read_admin on public.account_report_internal_notes
  for select to authenticated using ((select private.has_admin_permission('trust_reports.review')));

revoke all on public.account_restrictions, public.account_appeals, public.account_appeal_evidence,
  public.account_appeal_events, public.account_appeal_internal_notes, public.account_reports,
  public.account_report_events, public.account_report_internal_notes from public, anon, authenticated;
-- Only user-facing columns are selectable through the Data API. Assignment IDs, reviewer IDs,
-- emergency basis and internal reasons stay behind the permission-checked SECURITY DEFINER functions.
grant select (id,user_id,restriction_level,public_reason,is_permanent,effective_at,expires_at,lifted_at,lift_reason,created_at)
  on public.account_restrictions to authenticated;
grant select (id,user_id,appeal_type,verification_request_id,restriction_id,subject,message,status,decision_public_reason,decided_at,created_at,updated_at)
  on public.account_appeals to authenticated;
grant select (id,reporter_id,target_username_snapshot,category,details,status,resolution_note,created_at,updated_at)
  on public.account_reports to authenticated;
grant select on public.account_appeal_evidence, public.account_appeal_events, public.account_report_events to authenticated;
grant select on public.account_appeal_internal_notes, public.account_report_internal_notes to authenticated;

-- Private evidence bucket: the server writes using the service role; the application only issues 60-second signed reads
-- after proving that the path exists in the evidence table and that the caller owns it or has the relevant permission.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('account-appeals','account-appeals',false,5242880,array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 4. Internal append-only event helpers
-- ---------------------------------------------------------------------------
create or replace function private.trust_write_appeal_event(
  p_appeal_id uuid, p_user_id uuid, p_event text, p_from text, p_to text,
  p_visibility text, p_message text, p_actor uuid, p_actor_kind text, p_metadata jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  insert into public.account_appeal_events(appeal_id,user_id,event_type,from_status,to_status,visibility,message,actor_id,actor_kind,metadata)
  values (p_appeal_id,p_user_id,p_event,p_from,p_to,p_visibility,p_message,p_actor,p_actor_kind,coalesce(p_metadata,'{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function private.trust_write_appeal_event(uuid,uuid,text,text,text,text,text,uuid,text,jsonb) from public, anon, authenticated, service_role;

create or replace function private.trust_write_report_event(
  p_report_id uuid, p_reporter_id uuid, p_event text, p_from text, p_to text,
  p_visibility text, p_message text, p_actor uuid, p_actor_kind text, p_metadata jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  insert into public.account_report_events(report_id,reporter_id,event_type,from_status,to_status,visibility,message,actor_id,actor_kind,metadata)
  values (p_report_id,p_reporter_id,p_event,p_from,p_to,p_visibility,p_message,p_actor,p_actor_kind,coalesce(p_metadata,'{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function private.trust_write_report_event(uuid,uuid,text,text,text,text,text,uuid,text,jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. User workflows
-- ---------------------------------------------------------------------------
create or replace function public.trust_submit_appeal(
  p_appeal_type text, p_verification_request_id uuid, p_restriction_id uuid,
  p_subject text, p_message text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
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
    if found then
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
$$;

create or replace function public.trust_add_appeal_evidence(
  p_appeal_id uuid, p_object_path text, p_original_name text, p_mime_type text, p_size_bytes integer, p_sha256 text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if char_length(coalesce(p_object_path,'')) > 512 or p_object_path !~ ('^'||v_uid::text||'/'||p_appeal_id::text||'/[0-9a-f-]{36}\.(png|jpg|webp)$') then
    raise exception 'invalid_evidence_path' using errcode = 'check_violation';
  end if;
  if p_mime_type not in ('image/png','image/jpeg','image/webp') or p_size_bytes not between 1 and 5242880
    or coalesce(p_sha256,'') !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_original_name,''))) not between 1 and 120 then
    raise exception 'invalid_evidence_metadata' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.account_appeals a where a.id=p_appeal_id and a.user_id=v_uid and a.status in ('pending','in_review')) then
    raise exception 'appeal_not_open' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.account_appeal_evidence e where e.appeal_id=p_appeal_id) >= 3 then
    raise exception 'evidence_limit_reached' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.account_appeal_evidence e where e.appeal_id=p_appeal_id and e.sha256=p_sha256) then
    raise exception 'duplicate_evidence' using errcode = 'unique_violation';
  end if;
  insert into public.account_appeal_evidence(appeal_id,user_id,object_path,original_name,mime_type,size_bytes,sha256)
  values (p_appeal_id,v_uid,p_object_path,btrim(p_original_name),p_mime_type,p_size_bytes,p_sha256)
  returning id into v_id;
  perform private.trust_write_appeal_event(p_appeal_id,v_uid,'evidence_added',null,null,'public','Additional evidence was added to your appeal.',v_uid,'user',jsonb_build_object('evidence_id',v_id));
  return v_id;
end;
$$;

create or replace function public.trust_withdraw_appeal(p_appeal_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_a public.account_appeals%rowtype;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select * into v_a from public.account_appeals a where a.id=p_appeal_id and a.user_id=v_uid for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_a.status <> 'pending' then raise exception 'appeal_cannot_be_withdrawn' using errcode = 'check_violation'; end if;
  update public.account_appeals set status='withdrawn' where id=v_a.id;
  perform private.trust_write_appeal_event(v_a.id,v_uid,'withdrawn','pending','withdrawn','public','You withdrew this appeal before review.',v_uid,'user','{}'::jsonb);
end;
$$;

create or replace function public.trust_submit_account_report(
  p_target_username text, p_category text, p_details text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_target uuid; v_name text; v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if char_length(btrim(coalesce(p_target_username,''))) not between 3 and 30
    or p_target_username !~ '^[A-Za-z0-9_]{3,30}$'
    or p_category not in ('impersonation','spam','fraud','harassment','other')
    or char_length(btrim(coalesce(p_details,''))) not between 20 and 2000 then
    raise exception 'report_details_invalid' using errcode = 'check_violation';
  end if;
  select p.id,p.username into v_target,v_name from public.profiles p where lower(p.username)=lower(btrim(p_target_username));
  if v_target is null then raise exception 'report_target_not_found' using errcode = 'no_data_found'; end if;
  if v_target=v_uid then raise exception 'cannot_report_self' using errcode = 'check_violation'; end if;
  if (select count(*) from public.account_reports r where r.reporter_id=v_uid and r.created_at > now()-interval '24 hours') >= 3 then
    raise exception 'report_rate_limited' using errcode = 'check_violation';
  end if;
  insert into public.account_reports(reporter_id,target_user_id,target_username_snapshot,category,details)
  values (v_uid,v_target,v_name,p_category,btrim(p_details))
  returning id into v_id;
  perform private.trust_write_report_event(v_id,v_uid,'submitted',null,'open','public','Your report was received and will be reviewed by a person.',v_uid,'user','{}'::jsonb);
  return v_id;
exception when unique_violation then
  raise exception 'report_already_open' using errcode = 'unique_violation';
end;
$$;

create or replace function public.trust_refresh_my_restriction() returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_changed boolean := false;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  update public.account_restrictions r
    set lifted_at=now(),lifted_by=v_uid,lift_reason='Temporary restriction period ended.'
    where r.user_id=v_uid and r.lifted_at is null and r.expires_at is not null and r.expires_at <= now();
  v_changed := found;
  if v_changed and not exists (select 1 from public.account_restrictions r where r.user_id=v_uid and r.lifted_at is null) then
    update public.profiles set account_status='active' where id=v_uid;
  end if;
  return v_changed;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Admin read APIs
-- ---------------------------------------------------------------------------
create or replace function public.trust_admin_list_appeals(
  p_status text default null, p_type text default null, p_search text default null,
  p_assigned_to_me boolean default false, p_limit integer default 25, p_offset integer default 0
) returns table(appeal_id uuid, appeal_type text, status text, subject text, username text,
  account_status text, target_label text, created_at timestamptz, assigned_reviewer_id uuid, reviewer_name text)
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_appeals.view');
begin
  return query
  select a.id,a.appeal_type,a.status,a.subject,p.username,p.account_status::text,
    case when a.appeal_type='verification' then coalesce(una.account_username,una.account_url,'Network account')
         else coalesce(r.restriction_level,'Account restriction') end,
    a.created_at,a.assigned_reviewer_id,rv.username
  from public.account_appeals a
  join public.profiles p on p.id=a.user_id
  left join public.network_account_verification_requests vr on vr.id=a.verification_request_id
  left join public.user_network_accounts una on una.id=vr.user_network_account_id
  left join public.account_restrictions r on r.id=a.restriction_id
  left join public.profiles rv on rv.id=a.assigned_reviewer_id
  where (p_status is null or a.status=p_status)
    and (p_type is null or a.appeal_type=p_type)
    and (not p_assigned_to_me or a.assigned_reviewer_id=v_admin)
    and (p_search is null or p.username ilike '%'||left(p_search,60)||'%' or a.subject ilike '%'||left(p_search,60)||'%')
  order by case when a.status='pending' then 0 when a.status='in_review' then 1 else 2 end,a.created_at asc
  limit greatest(1,least(coalesce(p_limit,25),100)) offset greatest(0,coalesce(p_offset,0));
end;
$$;

create or replace function public.trust_admin_list_reports(
  p_status text default null, p_category text default null, p_search text default null,
  p_assigned_to_me boolean default false, p_limit integer default 25, p_offset integer default 0
) returns table(report_id uuid, status text, category text, reporter_name text, target_name text,
  details text, created_at timestamptz, assigned_reviewer_id uuid, reviewer_name text)
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_reports.view');
begin
  return query
  select r.id,r.status,r.category,reporter.username,r.target_username_snapshot,r.details,
    r.created_at,r.assigned_reviewer_id,rv.username
  from public.account_reports r
  join public.profiles reporter on reporter.id=r.reporter_id
  join public.profiles target on target.id=r.target_user_id
  left join public.profiles rv on rv.id=r.assigned_reviewer_id
  where (p_status is null or r.status=p_status)
    and (p_category is null or r.category=p_category)
    and (not p_assigned_to_me or r.assigned_reviewer_id=v_admin)
    and (p_search is null or reporter.username ilike '%'||left(p_search,60)||'%' or r.target_username_snapshot ilike '%'||left(p_search,60)||'%')
  order by case when r.status='open' then 0 when r.status='in_review' then 1 else 2 end,r.created_at asc
  limit greatest(1,least(coalesce(p_limit,25),100)) offset greatest(0,coalesce(p_offset,0));
end;
$$;

create or replace function public.trust_admin_list_restrictions(
  p_status text default null,p_search text default null,p_limit integer default 25,p_offset integer default 0
) returns table(restriction_id uuid,user_id uuid,username text,restriction_level text,public_reason text,
  internal_reason text,is_permanent boolean,is_emergency boolean,created_at timestamptz,expires_at timestamptz,lifted_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_admin_permission('trust_accounts.restrict');
  return query
  select r.id,r.user_id,p.username,r.restriction_level,r.public_reason,r.internal_reason,r.is_permanent,r.is_emergency,r.created_at,r.expires_at,r.lifted_at
  from public.account_restrictions r join public.profiles p on p.id=r.user_id
  where (p_status is null or (p_status='active' and r.lifted_at is null) or (p_status='lifted' and r.lifted_at is not null))
    and (p_search is null or p.username ilike '%'||left(p_search,60)||'%')
  order by r.created_at desc
  limit greatest(1,least(coalesce(p_limit,25),100)) offset greatest(0,coalesce(p_offset,0));
end;
$$;

create or replace function public.trust_admin_get_appeal(p_appeal_id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v jsonb;
begin
  perform private.require_admin_permission('trust_appeals.view');
  select jsonb_build_object(
    'appeal',to_jsonb(a),
    'user',jsonb_build_object('id',p.id,'username',p.username,'account_status',p.account_status,'country',p.country,'created_at',p.created_at),
    'verification',case when a.verification_request_id is null then null else (
      select jsonb_build_object('request_id',vr.id,'status',vr.status,'review_note',vr.review_note,'reviewed_at',vr.reviewed_at,
        'account_id',una.id,'account_username',una.account_username,'account_url',una.account_url,'network_name',n.name,'normalized_identifier',una.normalized_identifier)
      from public.network_account_verification_requests vr
      join public.user_network_accounts una on una.id=vr.user_network_account_id
      join public.networks n on n.id=una.network_id where vr.id=a.verification_request_id
    ) end,
    'restriction',case when a.restriction_id is null then null else (
      select jsonb_build_object('id',r.id,'restriction_level',r.restriction_level,'public_reason',r.public_reason,
        'is_permanent',r.is_permanent,'is_emergency',r.is_emergency,
        'emergency_basis',case when private.has_admin_permission('trust_accounts.restrict') then r.emergency_basis else null end,
        'internal_reason',case when private.has_admin_permission('trust_accounts.restrict') then r.internal_reason else null end,
        'created_at',r.created_at,'expires_at',r.expires_at,'lifted_at',r.lifted_at,'lift_reason',r.lift_reason)
      from public.account_restrictions r where r.id=a.restriction_id) end,
    'evidence',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at) from public.account_appeal_evidence e where e.appeal_id=a.id),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(to_jsonb(ev) order by ev.created_at) from public.account_appeal_events ev where ev.appeal_id=a.id),'[]'::jsonb),
    'notes',case when private.has_admin_permission('trust_appeals.review') then coalesce((select jsonb_agg(jsonb_build_object('id',nn.id,'body',nn.body,'created_at',nn.created_at,'author',ap.username) order by nn.created_at desc)
      from public.account_appeal_internal_notes nn join public.profiles ap on ap.id=nn.author_id where nn.appeal_id=a.id),'[]'::jsonb) else '[]'::jsonb end
  ) into v
  from public.account_appeals a join public.profiles p on p.id=a.user_id where a.id=p_appeal_id;
  return v;
end;
$$;

create or replace function public.trust_admin_get_report(p_report_id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v jsonb;
begin
  perform private.require_admin_permission('trust_reports.view');
  select jsonb_build_object(
    'report',to_jsonb(r),
    'reporter',jsonb_build_object('id',reporter.id,'username',reporter.username,'account_status',reporter.account_status,'created_at',reporter.created_at),
    'target',jsonb_build_object('id',target.id,'username',target.username,'account_status',target.account_status,'country',target.country,'created_at',target.created_at),
    'events',coalesce((select jsonb_agg(to_jsonb(ev) order by ev.created_at) from public.account_report_events ev where ev.report_id=r.id),'[]'::jsonb),
    'notes',case when private.has_admin_permission('trust_reports.review') then coalesce((select jsonb_agg(jsonb_build_object('id',nn.id,'body',nn.body,'created_at',nn.created_at,'author',ap.username) order by nn.created_at desc)
      from public.account_report_internal_notes nn join public.profiles ap on ap.id=nn.author_id where nn.report_id=r.id),'[]'::jsonb) else '[]'::jsonb end
  ) into v
  from public.account_reports r
  join public.profiles reporter on reporter.id=r.reporter_id
  join public.profiles target on target.id=r.target_user_id
  where r.id=p_report_id;
  return v;
end;
$$;

create or replace function public.trust_admin_reviewers() returns table(user_id uuid,username text,roles text[])
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_admin_permission('trust_appeals.review');
  return query
  select distinct p.id,p.username,coalesce(array_agg(distinct ar.code) filter (where ar.code is not null),'{}'::text[])
  from public.profiles p
  join public.admin_user_roles aur on aur.user_id=p.id
  join public.admin_roles ar on ar.id=aur.role_id
  join public.admin_role_permissions arp on arp.role_id=ar.id
  join public.admin_permissions ap on ap.id=arp.permission_id and ap.code='trust_appeals.review'
  where p.account_status='active'
  group by p.id,p.username order by p.username nulls last;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Human review workflows
-- ---------------------------------------------------------------------------
create or replace function public.trust_assign_appeal(p_appeal_id uuid,p_reviewer_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_appeals.review'); v_a public.account_appeals%rowtype; v_name text;
begin
  select * into v_a from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_a.user_id=v_admin then raise exception 'cannot_review_own_appeal' using errcode = '42501'; end if;
  if v_a.status not in ('pending','in_review') then raise exception 'appeal_not_open' using errcode = 'check_violation'; end if;
  if not exists (
    select 1 from public.profiles p
    join public.admin_user_roles aur on aur.user_id=p.id
    join public.admin_roles ar on ar.id=aur.role_id
    where p.id=p_reviewer_id and p.account_status='active'
      and (ar.code='super_admin' or exists (
        select 1 from public.admin_role_permissions arp
        join public.admin_permissions ap on ap.id=arp.permission_id
        where arp.role_id=ar.id and ap.code='trust_appeals.review'
      ))
  ) then raise exception 'reviewer_not_authorised' using errcode = '42501'; end if;
  select username into v_name from public.profiles where id=p_reviewer_id;
  update public.account_appeals set assigned_reviewer_id=p_reviewer_id,assigned_at=now(),status='in_review' where id=p_appeal_id;
  perform private.trust_write_appeal_event(p_appeal_id,v_a.user_id,'assigned',v_a.status,'in_review','public',
    'Your appeal has been assigned to a reviewer.',v_admin,'admin',jsonb_build_object('reviewer',coalesce(v_name,'reviewer')));
  perform private.log_admin_activity('trust_assign_appeal','account_appeals',p_appeal_id::text,
    jsonb_build_object('assigned_reviewer_id',v_a.assigned_reviewer_id),jsonb_build_object('assigned_reviewer_id',p_reviewer_id));
end;
$$;

create or replace function public.trust_decide_appeal(
  p_appeal_id uuid,p_decision text,p_public_reason text,p_internal_note text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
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
    update public.profiles set account_status='active' where id=v_a.user_id;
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
$$;

create or replace function public.trust_admin_add_appeal_note(p_appeal_id uuid,p_body text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_appeals.review'); v_user uuid; v_id uuid;
begin
  if char_length(btrim(coalesce(p_body,''))) not between 3 and 1500 then raise exception 'internal_note_invalid' using errcode = 'check_violation'; end if;
  select user_id into v_user from public.account_appeals where id=p_appeal_id;
  if v_user is null then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_user=v_admin then raise exception 'cannot_review_own_appeal' using errcode = '42501'; end if;
  insert into public.account_appeal_internal_notes(appeal_id,author_id,body) values (p_appeal_id,v_admin,btrim(p_body)) returning id into v_id;
  perform private.trust_write_appeal_event(p_appeal_id,v_user,'note_added',null,null,'internal','Internal review note added.',v_admin,'admin','{}'::jsonb);
  perform private.log_admin_activity('trust_add_appeal_note','account_appeals',p_appeal_id::text,null,jsonb_build_object('note_id',v_id));
  return v_id;
end;
$$;

create or replace function public.trust_assign_report(p_report_id uuid,p_reviewer_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_reports.review'); v_r public.account_reports%rowtype; v_name text;
begin
  select * into v_r from public.account_reports r where r.id=p_report_id for update;
  if not found then raise exception 'report_not_found' using errcode = 'no_data_found'; end if;
  if v_r.status not in ('open','in_review') then raise exception 'report_already_resolved' using errcode = 'check_violation'; end if;
  if v_r.target_user_id=v_admin or v_r.reporter_id=v_admin then raise exception 'cannot_review_related_report' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.profiles p join public.admin_user_roles aur on aur.user_id=p.id
      join public.admin_role_permissions arp on arp.role_id=aur.role_id
      join public.admin_permissions ap on ap.id=arp.permission_id
    where p.id=p_reviewer_id and p.account_status='active' and ap.code='trust_reports.review'
  ) then raise exception 'reviewer_not_authorised' using errcode = '42501'; end if;
  select username into v_name from public.profiles where id=p_reviewer_id;
  update public.account_reports set assigned_reviewer_id=p_reviewer_id,assigned_at=now(),status='in_review' where id=p_report_id;
  perform private.trust_write_report_event(p_report_id,v_r.reporter_id,'assigned',v_r.status,'in_review','public',
    'Your report has been assigned for review.',v_admin,'admin',jsonb_build_object('reviewer',coalesce(v_name,'reviewer')));
  perform private.log_admin_activity('trust_assign_report','account_reports',p_report_id::text,
    jsonb_build_object('assigned_reviewer_id',v_r.assigned_reviewer_id),jsonb_build_object('assigned_reviewer_id',p_reviewer_id));
end;
$$;

create or replace function public.trust_resolve_report(p_report_id uuid,p_decision text,p_resolution_note text,p_internal_note text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_reports.review'); v_r public.account_reports%rowtype;
begin
  select * into v_r from public.account_reports r where r.id=p_report_id for update;
  if not found then raise exception 'report_not_found' using errcode = 'no_data_found'; end if;
  if v_r.status not in ('open','in_review') then raise exception 'report_already_resolved' using errcode = 'check_violation'; end if;
  if v_r.target_user_id=v_admin or v_r.reporter_id=v_admin then raise exception 'cannot_review_related_report' using errcode = '42501'; end if;
  if v_r.assigned_reviewer_id is not null and v_r.assigned_reviewer_id<>v_admin then raise exception 'report_assigned_to_another_reviewer' using errcode = '42501'; end if;
  if p_decision is null or p_decision not in ('dismissed','action_taken') or char_length(btrim(coalesce(p_resolution_note,''))) not between 10 and 500 then
    raise exception 'report_decision_invalid' using errcode = 'check_violation';
  end if;
  if p_internal_note is not null and char_length(p_internal_note)>1500 then raise exception 'internal_note_too_long' using errcode = 'check_violation'; end if;
  update public.account_reports set status=p_decision,reviewed_by=v_admin,reviewed_at=now(),resolution_note=btrim(p_resolution_note) where id=p_report_id;
  perform private.trust_write_report_event(p_report_id,v_r.reporter_id,'status_changed',v_r.status,p_decision,'public',
    case when p_decision='dismissed' then 'Your report was reviewed and dismissed. '||btrim(p_resolution_note)
      else 'Your report was reviewed and follow-up action was recorded. '||btrim(p_resolution_note) end,v_admin,'admin','{}'::jsonb);
  if p_internal_note is not null and char_length(btrim(p_internal_note))>=3 then
    insert into public.account_report_internal_notes(report_id,author_id,body) values(p_report_id,v_admin,btrim(p_internal_note));
    perform private.trust_write_report_event(p_report_id,v_r.reporter_id,'note_added',null,null,'internal','Internal review note added.',v_admin,'admin','{}'::jsonb);
  end if;
  -- "action_taken" is an audit outcome only. It does NOT automatically restrict or suspend the target.
  perform private.create_notification(v_r.reporter_id,'security_event','Account report reviewed','Your account report has been reviewed. Open the Trust Center to see the outcome.','account_report',v_r.id);
  perform private.log_admin_activity('trust_resolve_report','account_reports',v_r.id::text,
    jsonb_build_object('status',v_r.status),jsonb_build_object('status',p_decision,'resolution_note',p_resolution_note,'target_user_id',v_r.target_user_id));
end;
$$;

create or replace function public.trust_admin_add_report_note(p_report_id uuid,p_body text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_reports.review'); v_reporter uuid; v_id uuid;
begin
  if char_length(btrim(coalesce(p_body,''))) not between 3 and 1500 then raise exception 'internal_note_invalid' using errcode = 'check_violation'; end if;
  select reporter_id into v_reporter from public.account_reports where id=p_report_id;
  if v_reporter is null then raise exception 'report_not_found' using errcode = 'no_data_found'; end if;
  if exists(select 1 from public.account_reports where id=p_report_id and target_user_id=v_admin) or v_reporter=v_admin then
    raise exception 'cannot_review_related_report' using errcode = '42501';
  end if;
  insert into public.account_report_internal_notes(report_id,author_id,body) values(p_report_id,v_admin,btrim(p_body)) returning id into v_id;
  perform private.trust_write_report_event(p_report_id,v_reporter,'note_added',null,null,'internal','Internal review note added.',v_admin,'admin','{}'::jsonb);
  perform private.log_admin_activity('trust_add_report_note','account_reports',p_report_id::text,null,jsonb_build_object('note_id',v_id));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Restriction, suspension and reactivation: permission-gated human actions.
-- Permanent restrictions require an explicit, recorded emergency/legal basis.
-- ---------------------------------------------------------------------------
create or replace function public.trust_restrict_account(
  p_user_id uuid,p_level text,p_public_reason text,p_internal_reason text,
  p_duration_days integer,p_is_permanent boolean,p_is_emergency boolean,p_emergency_basis text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_accounts.restrict'); v_old public.account_status; v_id uuid; v_expires timestamptz;
begin
  if p_user_id=v_admin then raise exception 'cannot_restrict_self' using errcode = '42501'; end if;
  if p_level is null or p_level not in ('restricted','suspended') or char_length(btrim(coalesce(p_public_reason,''))) not between 10 and 500
    or char_length(coalesce(p_internal_reason,''))>1000 then raise exception 'restriction_details_invalid' using errcode = 'check_violation'; end if;
  if p_is_permanent then
    if not private.has_admin_permission('users.manage') then raise exception 'permanent_restriction_super_admin_only' using errcode = '42501'; end if;
    if not p_is_emergency or char_length(btrim(coalesce(p_emergency_basis,''))) not between 20 and 500 or p_duration_days is not null then
      raise exception 'permanent_restriction_requires_emergency_basis' using errcode = 'check_violation';
    end if;
    v_expires:=null;
  else
    if p_duration_days is null or p_duration_days not between 1 and 90 then raise exception 'restriction_duration_invalid' using errcode = 'check_violation'; end if;
    if p_is_emergency and char_length(btrim(coalesce(p_emergency_basis,''))) not between 20 and 500 then raise exception 'emergency_basis_required' using errcode = 'check_violation'; end if;
    if not p_is_emergency and p_emergency_basis is not null then raise exception 'unexpected_emergency_basis' using errcode = 'check_violation'; end if;
    v_expires:=now()+make_interval(days=>p_duration_days);
  end if;
  select p.account_status into v_old from public.profiles p where p.id=p_user_id for update;
  if not found then raise exception 'user_not_found' using errcode = 'no_data_found'; end if;
  if v_old<>'active' then raise exception 'account_already_restricted' using errcode = 'check_violation'; end if;
  if exists(select 1 from public.admin_user_roles aur join public.admin_roles ar on ar.id=aur.role_id where aur.user_id=p_user_id and ar.code='super_admin') then
    raise exception 'super_admin_protected' using errcode = '42501';
  end if;
  insert into public.account_restrictions(user_id,restriction_level,public_reason,internal_reason,is_permanent,is_emergency,emergency_basis,duration_days,expires_at,created_by)
  values(p_user_id,p_level,btrim(p_public_reason),coalesce(p_internal_reason,''),p_is_permanent,p_is_emergency,nullif(btrim(coalesce(p_emergency_basis,'')),''),p_duration_days,v_expires,v_admin)
  returning id into v_id;
  update public.profiles set account_status=p_level::public.account_status where id=p_user_id;
  perform private.log_admin_activity('trust_restrict_account','profiles',p_user_id::text,
    jsonb_build_object('account_status',v_old),jsonb_build_object('account_status',p_level,'restriction_id',v_id,'permanent',p_is_permanent,'emergency',p_is_emergency,'expires_at',v_expires,'reason',p_public_reason));
  return v_id;
end;
$$;

create or replace function public.trust_lift_restriction(p_restriction_id uuid,p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('trust_accounts.restrict'); v_r public.account_restrictions%rowtype; v_old public.account_status;
begin
  select * into v_r from public.account_restrictions r where r.id=p_restriction_id for update;
  if not found then raise exception 'restriction_not_found' using errcode = 'no_data_found'; end if;
  if v_r.user_id=v_admin then raise exception 'cannot_reactivate_self' using errcode = '42501'; end if;
  if v_r.lifted_at is not null then raise exception 'restriction_already_lifted' using errcode = 'check_violation'; end if;
  if char_length(btrim(coalesce(p_reason,''))) not between 5 and 500 then raise exception 'lift_reason_required' using errcode = 'check_violation'; end if;
  select account_status into v_old from public.profiles where id=v_r.user_id for update;
  update public.account_restrictions set lifted_at=now(),lifted_by=v_admin,lift_reason=btrim(p_reason) where id=p_restriction_id;
  if not exists(select 1 from public.account_restrictions r where r.user_id=v_r.user_id and r.id<>p_restriction_id and r.lifted_at is null) then
    update public.profiles set account_status='active' where id=v_r.user_id;
  end if;
  perform private.log_admin_activity('trust_lift_restriction','account_restrictions',p_restriction_id::text,
    jsonb_build_object('account_status',v_old),jsonb_build_object('account_status',(select account_status from public.profiles where id=v_r.user_id),'reason',p_reason));
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Fixed privileges: no direct browser mutations; all writes pass through RPC.
-- ---------------------------------------------------------------------------
revoke all on function public.trust_submit_appeal(text,uuid,uuid,text,text) from public,anon;
revoke all on function public.trust_add_appeal_evidence(uuid,text,text,text,integer,text) from public,anon;
revoke all on function public.trust_withdraw_appeal(uuid) from public,anon;
revoke all on function public.trust_submit_account_report(text,text,text) from public,anon;
revoke all on function public.trust_refresh_my_restriction() from public,anon;
revoke all on function public.trust_admin_list_appeals(text,text,text,boolean,integer,integer) from public,anon;
revoke all on function public.trust_admin_list_reports(text,text,text,boolean,integer,integer) from public,anon;
revoke all on function public.trust_admin_list_restrictions(text,text,integer,integer) from public,anon;
revoke all on function public.trust_admin_get_appeal(uuid) from public,anon;
revoke all on function public.trust_admin_get_report(uuid) from public,anon;
revoke all on function public.trust_admin_reviewers() from public,anon;
revoke all on function public.trust_assign_appeal(uuid,uuid) from public,anon;
revoke all on function public.trust_decide_appeal(uuid,text,text,text) from public,anon;
revoke all on function public.trust_admin_add_appeal_note(uuid,text) from public,anon;
revoke all on function public.trust_assign_report(uuid,uuid) from public,anon;
revoke all on function public.trust_resolve_report(uuid,text,text,text) from public,anon;
revoke all on function public.trust_admin_add_report_note(uuid,text) from public,anon;
revoke all on function public.trust_restrict_account(uuid,text,text,text,integer,boolean,boolean,text) from public,anon;
revoke all on function public.trust_lift_restriction(uuid,text) from public,anon;

grant execute on function public.trust_submit_appeal(text,uuid,uuid,text,text) to authenticated;
grant execute on function public.trust_add_appeal_evidence(uuid,text,text,text,integer,text) to authenticated;
grant execute on function public.trust_withdraw_appeal(uuid) to authenticated;
grant execute on function public.trust_submit_account_report(text,text,text) to authenticated;
grant execute on function public.trust_refresh_my_restriction() to authenticated;
grant execute on function public.trust_admin_list_appeals(text,text,text,boolean,integer,integer) to authenticated;
grant execute on function public.trust_admin_list_reports(text,text,text,boolean,integer,integer) to authenticated;
grant execute on function public.trust_admin_list_restrictions(text,text,integer,integer) to authenticated;
grant execute on function public.trust_admin_get_appeal(uuid) to authenticated;
grant execute on function public.trust_admin_get_report(uuid) to authenticated;
grant execute on function public.trust_admin_reviewers() to authenticated;
grant execute on function public.trust_assign_appeal(uuid,uuid) to authenticated;
grant execute on function public.trust_decide_appeal(uuid,text,text,text) to authenticated;
grant execute on function public.trust_admin_add_appeal_note(uuid,text) to authenticated;
grant execute on function public.trust_assign_report(uuid,uuid) to authenticated;
grant execute on function public.trust_resolve_report(uuid,text,text,text) to authenticated;
grant execute on function public.trust_admin_add_report_note(uuid,text) to authenticated;
grant execute on function public.trust_restrict_account(uuid,text,text,text,integer,boolean,boolean,text) to authenticated;
grant execute on function public.trust_lift_restriction(uuid,text) to authenticated;
