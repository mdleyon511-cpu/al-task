-- =============================================================================
-- AL Task Phase 10 — Account Appeal & Trust Management
-- Additive, auditable human-review workflow. Report volume never changes account status.
-- Private evidence is stored in a private bucket and served only by the signed-evidence route.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Immutable account restriction history (including existing admin actions)
-- ---------------------------------------------------------------------------
create table public.account_restriction_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete restrict,
  previous_status public.account_status not null,
  new_status public.account_status not null,
  reason text not null,
  is_emergency boolean not null default false,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  constraint are_status_changed check (previous_status <> new_status),
  constraint are_reason_length check (char_length(btrim(reason)) between 8 and 1000)
);
create index are_user_history_idx on public.account_restriction_events(user_id, created_at desc);
create trigger are_append_only before update or delete on public.account_restriction_events
  for each row execute function private.prevent_mutation();
comment on table public.account_restriction_events is
  'Phase 10: append-only account status changes, including the actor, reason and emergency exception flag. Reports never trigger a status change.';

-- ---------------------------------------------------------------------------
-- 2. Appeals, evidence, public event timeline and private reviewer notes
-- ---------------------------------------------------------------------------
create table public.account_appeals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete restrict,
  appeal_type text not null,
  verification_request_id uuid references public.network_account_verification_requests(id) on delete restrict,
  restriction_event_id uuid references public.account_restriction_events(id) on delete restrict,
  reason text not null,
  status text not null default 'submitted',
  assigned_to uuid references public.profiles(id) on delete set null,
  decision_reason text,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  submitted_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint aa_type_valid check (appeal_type in ('network_verification','account_restriction')),
  constraint aa_status_valid check (status in ('submitted','in_review','waiting_for_user','approved','rejected','withdrawn')),
  constraint aa_source_valid check (
    (appeal_type = 'network_verification' and verification_request_id is not null and restriction_event_id is null)
    or
    (appeal_type = 'account_restriction' and verification_request_id is null)
  ),
  constraint aa_reason_length check (char_length(btrim(reason)) between 20 and 4000),
  constraint aa_decision_reason_length check (decision_reason is null or char_length(btrim(decision_reason)) between 8 and 1200),
  constraint aa_decision_consistency check (
    (status in ('approved','rejected')) = (decided_at is not null and decided_by is not null)
  )
);
create index aa_user_history_idx on public.account_appeals(user_id, submitted_at desc);
create index aa_queue_idx on public.account_appeals(status, submitted_at);
create index aa_reviewer_queue_idx on public.account_appeals(assigned_to, status, submitted_at);
create unique index aa_one_open_verification_appeal
  on public.account_appeals(verification_request_id)
  where appeal_type = 'network_verification' and status in ('submitted','in_review','waiting_for_user');
create unique index aa_one_open_restriction_appeal
  on public.account_appeals(user_id)
  where appeal_type = 'account_restriction' and status in ('submitted','in_review','waiting_for_user');
create trigger aa_set_updated_at before update on public.account_appeals
  for each row execute function private.set_updated_at();
comment on table public.account_appeals is
  'Phase 10: one active appeal per rejected verification request or restricted account; resolved appeals remain part of history.';

create table public.account_appeal_evidence (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.account_appeals(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete restrict,
  bucket text not null default 'account-appeal-evidence',
  storage_path text not null unique,
  original_name text not null,
  mime_type text not null,
  size_bytes integer not null,
  sha256 text not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint aae_bucket_fixed check (bucket = 'account-appeal-evidence'),
  constraint aae_name_length check (char_length(btrim(original_name)) between 1 and 120),
  constraint aae_mime_allowed check (mime_type in ('image/png','image/jpeg','image/webp')),
  constraint aae_size_allowed check (size_bytes between 1 and 5242880),
  constraint aae_sha256_format check (sha256 ~ '^[0-9a-f]{64}$')
);
create index aae_appeal_history_idx on public.account_appeal_evidence(appeal_id, created_at);
create trigger aae_append_only before update or delete on public.account_appeal_evidence
  for each row execute function private.prevent_mutation();

create table public.account_appeal_events (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.account_appeals(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_kind text not null,
  event_type text not null,
  visibility text not null default 'user',
  status_from text,
  status_to text,
  message text not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint aae_actor_kind_valid check (actor_kind in ('user','admin','system')),
  constraint aae_visibility_valid check (visibility in ('user','admin')),
  constraint aae_event_type_valid check (event_type in ('submitted','evidence_added','assigned','status_changed','decision','withdrawn','internal_note'))
);
create index aae_events_appeal_idx on public.account_appeal_events(appeal_id, created_at);
create trigger aae_events_append_only before update or delete on public.account_appeal_events
  for each row execute function private.prevent_mutation();

create table public.account_appeal_notes (
  id uuid primary key default gen_random_uuid(),
  appeal_id uuid not null references public.account_appeals(id) on delete restrict,
  author_id uuid not null references public.profiles(id) on delete restrict,
  body text not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint aan_body_length check (char_length(btrim(body)) between 3 and 2000)
);
create index aan_appeal_history_idx on public.account_appeal_notes(appeal_id, created_at);
create trigger aan_append_only before update or delete on public.account_appeal_notes
  for each row execute function private.prevent_mutation();

-- ---------------------------------------------------------------------------
-- 3. Permissions and private reviewer lookup
-- ---------------------------------------------------------------------------
insert into public.admin_permissions(code, section, description) values
  ('trust.view','account_appeals','View account appeals, restriction history and submitted evidence'),
  ('trust.review','account_appeals','Review appeals, record evidence findings and decide network verification appeals'),
  ('trust.assign','account_appeals','Assign an appeal to an authorised trust reviewer'),
  ('trust.restrict','account_appeals','Approve or reject account restriction appeals and reactivate accounts')
on conflict (code) do nothing;

insert into public.admin_role_permissions(role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code in ('trust.view','trust.review','trust.assign')
where r.code in ('moderator','support_admin')
on conflict do nothing;

insert into public.admin_role_permissions(role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code = 'trust.restrict'
where r.code = 'moderator'
on conflict do nothing;

-- The TypeScript permission loader reads role links directly, so link Phase 10 permissions to Super Admin too.
insert into public.admin_role_permissions(role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code in ('trust.view','trust.review','trust.assign','trust.restrict')
where r.code = 'super_admin'
on conflict do nothing;

create or replace function private.user_has_admin_permission(p_user_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_user_roles aur
    join public.admin_roles ar on ar.id = aur.role_id
    where aur.user_id = p_user_id
      and (
        ar.code = 'super_admin'
        or exists (
          select 1
          from public.admin_role_permissions arp
          join public.admin_permissions ap on ap.id = arp.permission_id
          where arp.role_id = ar.id and ap.code = p_permission
        )
      )
  );
$$;
revoke all on function private.user_has_admin_permission(uuid,text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. RLS. Browsers may SELECT their own records; every mutation is a narrow RPC.
-- ---------------------------------------------------------------------------
alter table public.account_restriction_events enable row level security;
alter table public.account_appeals enable row level security;
alter table public.account_appeal_evidence enable row level security;
alter table public.account_appeal_events enable row level security;
alter table public.account_appeal_notes enable row level security;

create policy are_select_owner_or_trust on public.account_restriction_events
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_admin_permission('trust.view')));

create policy aa_select_owner_or_trust on public.account_appeals
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_admin_permission('trust.view')));

create policy aae_select_owner_or_trust on public.account_appeal_evidence
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_admin_permission('trust.view')));

create policy aae_events_select_owner_or_trust on public.account_appeal_events
  for select to authenticated
  using (
    (user_id = (select auth.uid()) and visibility = 'user')
    or (select private.has_admin_permission('trust.view'))
  );

create policy aan_select_trust_only on public.account_appeal_notes
  for select to authenticated
  using ((select private.has_admin_permission('trust.view')));

revoke all on public.account_restriction_events, public.account_appeals,
  public.account_appeal_evidence, public.account_appeal_events, public.account_appeal_notes
  from public, anon, authenticated;
grant select on public.account_restriction_events, public.account_appeals,
  public.account_appeal_evidence, public.account_appeal_events, public.account_appeal_notes
  to authenticated;

-- Evidence uploads are server-side only; there are deliberately no browser INSERT/UPDATE/DELETE policies.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('account-appeal-evidence','account-appeal-evidence',false,5242880,array['image/png','image/jpeg','image/webp'])
on conflict (id) do update
set name = excluded.name, public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Rejected network accounts are normally final. The only exception is a human-approved
-- Phase 10 verification appeal, with fresh, trusted evidence and a permission-checked
-- transaction-local appeal id. A client-set GUC alone is never sufficient.
create or replace function private.guard_network_account_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $
declare
  v_appeal_id text := current_setting('app.phase10_appeal_decision', true);
  v_appeal_allowed boolean := false;
begin
  if (new.id, new.user_id, new.network_id, new.normalized_identifier,
      new.account_username, new.account_url, new.created_at)
     is distinct from
     (old.id, old.user_id, old.network_id, old.normalized_identifier,
      old.account_username, old.account_url, old.created_at) then
    raise exception 'Network account owner, network, identifier, username and URL are immutable'
      using errcode = 'restrict_violation';
  end if;
  if new.status is distinct from old.status then
    if old.status in ('rejected', 'unlinked') then
      if old.status = 'rejected' and new.status = 'verified'
         and v_appeal_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
drop function public.admin_set_account_status(uuid, public.account_status, text);
create function public.admin_set_account_status(
  p_user_id uuid,
  p_status public.account_status,
  p_reason text,
  p_is_emergency boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('users.manage');
  v_old public.account_status;
begin
  if p_user_id = v_admin then
    raise exception 'cannot_change_own_status' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason),'') = '' or char_length(btrim(p_reason)) > 1000 then
    raise exception 'reason_required' using errcode = 'check_violation';
  end if;
  if (p_status = 'suspended' and not p_is_emergency) or (p_is_emergency and p_status <> 'suspended') then
    raise exception 'emergency_restriction_required' using errcode = 'check_violation';
  end if;
  if p_is_emergency and char_length(btrim(p_reason)) < 20 then
    raise exception 'emergency_reason_required' using errcode = 'check_violation';
  end if;
  select p.account_status into v_old from public.profiles p where p.id = p_user_id for update;
  if not found then raise exception 'user_not_found' using errcode = 'no_data_found'; end if;
  if v_old = p_status then raise exception 'account_status_unchanged' using errcode = 'check_violation'; end if;

  update public.profiles p set account_status = p_status where p.id = p_user_id;
  insert into public.account_restriction_events(user_id,previous_status,new_status,reason,is_emergency,actor_id)
  values (p_user_id,v_old,p_status,btrim(p_reason),coalesce(p_is_emergency,false),v_admin);

  perform private.log_admin_activity(
    'set_account_status','profiles',p_user_id::text,
    jsonb_build_object('account_status',v_old),
    jsonb_build_object('account_status',p_status,'reason',p_reason,'is_emergency',coalesce(p_is_emergency,false))
  );
end;
$$;
revoke all on function public.admin_set_account_status(uuid,public.account_status,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.admin_set_account_status(uuid,public.account_status,text,boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. User-facing list and details. require_user() is intentional: restricted
-- accounts must still be able to request review and add evidence.
-- ---------------------------------------------------------------------------
create or replace function public.my_account_appeals_list(p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_status public.account_status;
  v_limit integer := least(greatest(coalesce(p_limit,20),1),50);
  v_offset integer := least(greatest(coalesce(p_offset,0),0),10000);
  v_verifications jsonb;
  v_appeals jsonb;
  v_restriction jsonb;
begin
  select p.account_status into v_status from public.profiles p where p.id = v_uid;
  if not found then raise exception 'profile_not_found' using errcode = 'no_data_found'; end if;

  select jsonb_agg(jsonb_build_object(
    'requestId',r.id,'accountId',a.id,'network',n.name,'networkSlug',n.slug,
    'accountIdentifier',coalesce(a.account_username,a.account_url),
    'status',r.status::text,'reason',r.review_note,'reviewedAt',r.reviewed_at,'submittedAt',r.created_at,
    'canAppeal',r.status::text = 'rejected' and not exists (
      select 1 from public.account_appeals aa
      where aa.verification_request_id=r.id and aa.appeal_type='network_verification'
        and aa.status in ('submitted','in_review','waiting_for_user')
    )
  ) order by r.created_at desc)
  into v_verifications
  from public.network_account_verification_requests r
  join public.user_network_accounts a on a.id = r.user_network_account_id
  join public.networks n on n.id = a.network_id
  where r.user_id = v_uid;

  select jsonb_agg(jsonb_build_object(
    'id',x.id,'type',x.appeal_type,'status',x.status,'reason',x.reason,
    'decisionReason',x.decision_reason,'submittedAt',x.submitted_at,'updatedAt',x.updated_at,
    'decidedAt',x.decided_at,
    'network',(select n.name from public.network_account_verification_requests vr
      join public.user_network_accounts ua on ua.id=vr.user_network_account_id
      join public.networks n on n.id=ua.network_id where vr.id=x.verification_request_id)
  ) order by x.submitted_at desc)
  into v_appeals
  from (
    select aa.* from public.account_appeals aa where aa.user_id=v_uid
    order by aa.submitted_at desc limit v_limit offset v_offset
  ) x;

  select jsonb_build_object(
    'id',e.id,'previousStatus',e.previous_status::text,'status',e.new_status::text,
    'reason',e.reason,'isEmergency',e.is_emergency,'createdAt',e.created_at
  )
  into v_restriction
  from public.account_restriction_events e
  where e.user_id=v_uid and e.new_status <> 'active'
  order by e.created_at desc limit 1;

  return jsonb_build_object(
    'accountStatus',v_status::text,
    'restriction',v_restriction,
    'verifications',coalesce(v_verifications,'[]'::jsonb),
    'appeals',coalesce(v_appeals,'[]'::jsonb),
    'canAppealRestriction',v_status in ('restricted','suspended')
      and not exists (select 1 from public.account_appeals aa where aa.user_id=v_uid
        and aa.appeal_type='account_restriction' and aa.status in ('submitted','in_review','waiting_for_user'))
  );
end;
$$;

create or replace function public.my_account_appeal_detail(p_appeal_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_appeal public.account_appeals;
begin
  select * into v_appeal from public.account_appeals a
  where a.id=p_appeal_id and a.user_id=v_uid;
  if not found then return null; end if;
  return jsonb_build_object(
    'appeal',jsonb_build_object(
      'id',v_appeal.id,'type',v_appeal.appeal_type,'status',v_appeal.status,
      'reason',v_appeal.reason,'decisionReason',v_appeal.decision_reason,
      'submittedAt',v_appeal.submitted_at,'updatedAt',v_appeal.updated_at,'decidedAt',v_appeal.decided_at,
      'network',(select n.name from public.network_account_verification_requests vr
        join public.user_network_accounts ua on ua.id=vr.user_network_account_id
        join public.networks n on n.id=ua.network_id where vr.id=v_appeal.verification_request_id)
    ),
    'events',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'type',e.event_type,'message',e.message,'from',e.status_from,'to',e.status_to,'createdAt',e.created_at
    ) order by e.created_at) from public.account_appeal_events e
      where e.appeal_id=v_appeal.id and e.visibility='user'),'[]'::jsonb),
    'evidence',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'path',e.storage_path,'name',e.original_name,'mimeType',e.mime_type,'size',e.size_bytes,'createdAt',e.created_at
    ) order by e.created_at) from public.account_appeal_evidence e
      where e.appeal_id=v_appeal.id and e.user_id=v_uid),'[]'::jsonb)
  );
end;
$$;

create or replace function public.my_account_appeal_submit(
  p_appeal_type text,
  p_verification_request_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_status public.account_status;
  v_restriction_event uuid;
  v_appeal_id uuid;
  v_request public.network_account_verification_requests;
begin
  if char_length(btrim(coalesce(p_reason,''))) < 20 or char_length(btrim(p_reason)) > 4000 then
    raise exception 'appeal_reason_invalid' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.account_appeals a
      where a.user_id=v_uid and a.submitted_at > clock_timestamp()-interval '24 hours') >= 3 then
    raise exception 'appeal_rate_limited' using errcode = 'too_many_connections';
  end if;

  if p_appeal_type='network_verification' then
    if p_verification_request_id is null then raise exception 'appeal_source_not_eligible' using errcode = 'check_violation'; end if;
    select * into v_request from public.network_account_verification_requests r
      where r.id=p_verification_request_id and r.user_id=v_uid for update;
    if not found or v_request.status::text <> 'rejected' then
      raise exception 'appeal_source_not_eligible' using errcode = 'check_violation';
    end if;
    insert into public.account_appeals(user_id,appeal_type,verification_request_id,reason)
    values(v_uid,'network_verification',p_verification_request_id,btrim(p_reason))
    returning id into v_appeal_id;
  elsif p_appeal_type='account_restriction' then
    select p.account_status into v_status from public.profiles p where p.id=v_uid for update;
    if not found or v_status not in ('restricted','suspended') then
      raise exception 'account_not_restricted' using errcode = 'check_violation';
    end if;
    select e.id into v_restriction_event from public.account_restriction_events e
      where e.user_id=v_uid and e.new_status <> 'active'
      order by e.created_at desc limit 1;
    insert into public.account_appeals(user_id,appeal_type,restriction_event_id,reason)
    values(v_uid,'account_restriction',v_restriction_event,btrim(p_reason))
    returning id into v_appeal_id;
  else
    raise exception 'appeal_type_invalid' using errcode = 'check_violation';
  end if;

  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_to,message)
  values(v_appeal_id,v_uid,v_uid,'user','submitted','user','submitted','Your appeal was submitted and is waiting for a human review.');
  return v_appeal_id;
exception when unique_violation then
  raise exception 'appeal_already_open' using errcode = 'unique_violation';
end;
$$;

create or replace function public.my_account_appeal_evidence_add(
  p_appeal_id uuid,
  p_storage_path text,
  p_original_name text,
  p_mime_type text,
  p_size_bytes integer,
  p_sha256 text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_appeal public.account_appeals;
  v_id uuid;
begin
  select * into v_appeal from public.account_appeals a
  where a.id=p_appeal_id and a.user_id=v_uid for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then
    raise exception 'appeal_closed' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.account_appeal_evidence e where e.appeal_id=p_appeal_id) >= 5 then
    raise exception 'evidence_limit_reached' using errcode = 'check_violation';
  end if;
  if p_storage_path !~ ('^'||v_uid::text||'/'||p_appeal_id::text||'/[0-9a-f-]{36}\.(png|jpg|webp)$')
     or position('..' in p_storage_path)>0 then
    raise exception 'evidence_path_invalid' using errcode = 'check_violation';
  end if;
  insert into public.account_appeal_evidence(appeal_id,user_id,storage_path,original_name,mime_type,size_bytes,sha256)
  values(p_appeal_id,v_uid,p_storage_path,left(regexp_replace(btrim(p_original_name),'[^A-Za-z0-9._ -]','_','g'),120),p_mime_type,p_size_bytes,p_sha256)
  returning id into v_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,message)
  values(p_appeal_id,v_uid,v_uid,'user','evidence_added','user','Additional evidence was added to this appeal.');
  return v_id;
end;
$$;

create or replace function public.my_account_appeal_withdraw(p_appeal_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_appeal public.account_appeals;
begin
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id and a.user_id=v_uid for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then raise exception 'appeal_closed' using errcode = 'check_violation'; end if;
  update public.account_appeals set status='withdrawn' where id=p_appeal_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_from,status_to,message)
  values(p_appeal_id,v_uid,v_uid,'user','withdrawn','user',v_appeal.status,'withdrawn','You withdrew this appeal.');
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Admin queue, evidence review, assignment, private notes and decisions.
-- ---------------------------------------------------------------------------
create or replace function public.admin_account_appeals_list(
  p_status text default null,
  p_type text default null,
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
  if p_status is not null and p_status not in ('submitted','in_review','waiting_for_user','approved','rejected','withdrawn') then
    raise exception 'appeal_filter_invalid' using errcode = 'check_violation';
  end if;
  if p_type is not null and p_type not in ('network_verification','account_restriction') then
    raise exception 'appeal_filter_invalid' using errcode = 'check_violation';
  end if;
  select count(*) into v_total
  from public.account_appeals a join public.profiles p on p.id=a.user_id
  where (p_status is null or a.status=p_status)
    and (p_type is null or a.appeal_type=p_type)
    and (coalesce(btrim(p_search),'')='' or p.username ilike '%'||left(btrim(p_search),60)||'%' or a.id::text ilike '%'||left(btrim(p_search),60)||'%');

  select coalesce(jsonb_agg(to_jsonb(x) order by x.submitted_at desc),'[]'::jsonb) into v_items
  from (
    select a.id,a.appeal_type,a.status,a.reason,a.submitted_at,a.updated_at,
      p.username,p.account_status::text as account_status,
      reviewer.username as reviewer,
      (select count(*) from public.account_appeal_evidence e where e.appeal_id=a.id) as evidence_count,
      (select n.name from public.network_account_verification_requests vr
        join public.user_network_accounts ua on ua.id=vr.user_network_account_id
        join public.networks n on n.id=ua.network_id where vr.id=a.verification_request_id) as network
    from public.account_appeals a
    join public.profiles p on p.id=a.user_id
    left join public.profiles reviewer on reviewer.id=a.assigned_to
    where (p_status is null or a.status=p_status)
      and (p_type is null or a.appeal_type=p_type)
      and (coalesce(btrim(p_search),'')='' or p.username ilike '%'||left(btrim(p_search),60)||'%' or a.id::text ilike '%'||left(btrim(p_search),60)||'%')
    order by a.submitted_at desc
    limit v_limit offset v_offset
  ) x;
  return jsonb_build_object('items',v_items,'total',v_total,'hasNext',v_offset+v_limit<v_total);
end;
$$;

create or replace function public.admin_account_appeal_get(p_appeal_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_admin_permission('trust.view');
  v_appeal public.account_appeals;
begin
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'appeal',to_jsonb(v_appeal) || jsonb_build_object(
      'username',(select p.username from public.profiles p where p.id=v_appeal.user_id),
      'accountStatus',(select p.account_status::text from public.profiles p where p.id=v_appeal.user_id),
      'userCreatedAt',(select p.created_at from public.profiles p where p.id=v_appeal.user_id),
      'network',(select n.name from public.network_account_verification_requests vr
        join public.user_network_accounts ua on ua.id=vr.user_network_account_id
        join public.networks n on n.id=ua.network_id where vr.id=v_appeal.verification_request_id),
      'accountIdentifier',(select coalesce(ua.account_username,ua.account_url) from public.network_account_verification_requests vr
        join public.user_network_accounts ua on ua.id=vr.user_network_account_id where vr.id=v_appeal.verification_request_id),
      'verificationReviewReason',(select vr.review_note from public.network_account_verification_requests vr where vr.id=v_appeal.verification_request_id)
    ),
    'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at) from public.account_appeal_events e where e.appeal_id=v_appeal.id),'[]'::jsonb),
    'notes',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'body',n.body,'author',(select p.username from public.profiles p where p.id=n.author_id),'createdAt',n.created_at) order by n.created_at) from public.account_appeal_notes n where n.appeal_id=v_appeal.id),'[]'::jsonb),
    'evidence',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'path',e.storage_path,'name',e.original_name,'mimeType',e.mime_type,'size',e.size_bytes,'createdAt',e.created_at) order by e.created_at) from public.account_appeal_evidence e where e.appeal_id=v_appeal.id),'[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_account_appeal_reviewers()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_admin_permission('trust.assign');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',p.id,'username',coalesce(p.username,'Admin')) order by p.username)
    from public.profiles p
    where private.user_has_admin_permission(p.id,'trust.review')
  ),'[]'::jsonb);
end;
$$;

create or replace function public.admin_account_appeal_assign(p_appeal_id uuid,p_reviewer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.assign');
  v_appeal public.account_appeals;
  v_old uuid;
begin
  if not private.user_has_admin_permission(p_reviewer_id,'trust.review') then
    raise exception 'reviewer_not_authorised' using errcode = '42501';
  end if;
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then raise exception 'appeal_closed' using errcode = 'check_violation'; end if;
  v_old := v_appeal.assigned_to;
  update public.account_appeals set assigned_to=p_reviewer_id,
    status=case when status='submitted' then 'in_review' else status end
  where id=p_appeal_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_from,status_to,message)
  values(p_appeal_id,v_appeal.user_id,v_admin,'admin','assigned','admin',v_appeal.status,
    case when v_appeal.status='submitted' then 'in_review' else v_appeal.status end,'Appeal reviewer assignment changed.');
  perform private.log_admin_activity('account_appeal_assign','account_appeals',p_appeal_id::text,
    jsonb_build_object('assigned_to',v_old),jsonb_build_object('assigned_to',p_reviewer_id));
end;
$$;

create or replace function public.admin_account_appeal_note_add(p_appeal_id uuid,p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.review');
  v_user uuid;
  v_note_id uuid;
begin
  if char_length(btrim(coalesce(p_note,''))) < 3 or char_length(btrim(p_note)) > 2000 then
    raise exception 'appeal_note_invalid' using errcode = 'check_violation';
  end if;
  select a.user_id into v_user from public.account_appeals a where a.id=p_appeal_id;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.account_appeals a where a.id=p_appeal_id and a.assigned_to is not null and a.assigned_to<>v_admin) then
    raise exception 'appeal_assigned_to_another_reviewer' using errcode = '42501';
  end if;
  insert into public.account_appeal_notes(appeal_id,author_id,body)
  values(p_appeal_id,v_admin,btrim(p_note)) returning id into v_note_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,message)
  values(p_appeal_id,v_user,v_admin,'admin','internal_note','admin','An internal reviewer note was added.');
  perform private.log_admin_activity('account_appeal_internal_note','account_appeals',p_appeal_id::text,null,jsonb_build_object('note_id',v_note_id));
  return v_note_id;
end;
$$;

create or replace function public.admin_account_appeal_set_status(
  p_appeal_id uuid,
  p_status text,
  p_public_message text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.review');
  v_appeal public.account_appeals;
begin
  if p_status not in ('in_review','waiting_for_user') then raise exception 'appeal_status_invalid' using errcode = 'check_violation'; end if;
  if p_status='waiting_for_user' and char_length(btrim(coalesce(p_public_message,''))) < 10 then
    raise exception 'public_message_required' using errcode = 'check_violation';
  end if;
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then raise exception 'appeal_closed' using errcode = 'check_violation'; end if;
  if v_appeal.assigned_to is not null and v_appeal.assigned_to<>v_admin then raise exception 'appeal_assigned_to_another_reviewer' using errcode = '42501'; end if;
  update public.account_appeals set status=p_status where id=p_appeal_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_from,status_to,message)
  values(p_appeal_id,v_appeal.user_id,v_admin,'admin','status_changed','user',v_appeal.status,p_status,
    case when p_status='waiting_for_user' then btrim(p_public_message) else coalesce(nullif(btrim(p_public_message),''),'Your appeal is now being reviewed by our team.') end);
  perform private.log_admin_activity('account_appeal_status','account_appeals',p_appeal_id::text,
    jsonb_build_object('status',v_appeal.status),jsonb_build_object('status',p_status));
end;
$$;

create or replace function public.admin_account_appeal_record_verification_evidence(
  p_appeal_id uuid,
  p_profile_photo_present boolean,
  p_profile_is_public boolean,
  p_public_post_count integer,
  p_observed_identifier text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('verification.review');
  v_appeal public.account_appeals;
  v_account_id uuid;
  v_evidence_id uuid;
begin
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.appeal_type <> 'network_verification' or v_appeal.status not in ('submitted','in_review','waiting_for_user') then
    raise exception 'appeal_source_not_eligible' using errcode = 'check_violation';
  end if;
  if v_appeal.assigned_to is not null and v_appeal.assigned_to<>v_admin then raise exception 'appeal_assigned_to_another_reviewer' using errcode = '42501'; end if;
  select r.user_network_account_id into v_account_id from public.network_account_verification_requests r
    where r.id=v_appeal.verification_request_id and r.user_id=v_appeal.user_id and r.status::text='rejected';
  if not found then raise exception 'appeal_source_not_eligible' using errcode = 'check_violation'; end if;
  v_evidence_id := public.record_network_account_evidence(
    v_account_id,p_profile_photo_present,p_profile_is_public,p_public_post_count,p_observed_identifier,null
  );
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,message)
  values(p_appeal_id,v_appeal.user_id,v_admin,'admin','status_changed','admin','Reviewer recorded network verification evidence facts.');
  perform private.log_admin_activity('account_appeal_verification_evidence','account_appeals',p_appeal_id::text,null,
    jsonb_build_object('evidence_id',v_evidence_id));
  return v_evidence_id;
end;
$$;

create or replace function public.admin_account_appeal_decide(
  p_appeal_id uuid,
  p_decision text,
  p_decision_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.review');
  v_appeal public.account_appeals;
  v_old_status public.account_status;
  v_request public.network_account_verification_requests;
  v_account_id uuid;
begin
  if p_decision not in ('approved','rejected') then raise exception 'appeal_decision_invalid' using errcode = 'check_violation'; end if;
  if char_length(btrim(coalesce(p_decision_reason,''))) < 8 or char_length(btrim(p_decision_reason)) > 1200 then
    raise exception 'decision_reason_required' using errcode = 'check_violation';
  end if;
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then raise exception 'appeal_closed' using errcode = 'check_violation'; end if;
  if v_appeal.user_id=v_admin then raise exception 'cannot_review_own_request' using errcode = '42501'; end if;
  if v_appeal.assigned_to is not null and v_appeal.assigned_to<>v_admin then raise exception 'appeal_assigned_to_another_reviewer' using errcode = '42501'; end if;

  if v_appeal.appeal_type='network_verification' then
    select * into v_request from public.network_account_verification_requests r
      where r.id=v_appeal.verification_request_id and r.user_id=v_appeal.user_id for update;
    if not found or v_request.status::text <> 'rejected' then raise exception 'appeal_source_not_eligible' using errcode = 'check_violation'; end if;
    v_account_id := v_request.user_network_account_id;
    if p_decision='approved' then
      perform private.require_admin_permission('verification.review');
      if not exists (
        select 1 from public.network_account_evidence e
        where e.user_network_account_id=v_account_id and e.meets_requirements
          and e.source='manual' and e.created_at >= v_appeal.submitted_at
      ) then raise exception 'appeal_verification_evidence_required' using errcode = 'check_violation'; end if;
      perform set_config('app.phase10_appeal_decision',p_appeal_id::text,true);
      update public.network_account_verification_requests
        set status='verified', verified_by_method='manual', reviewed_by=v_admin,
            reviewed_at=clock_timestamp(), review_note=btrim(p_decision_reason)
        where id=v_request.id;
      update public.user_network_accounts
        set status='verified', verified_at=clock_timestamp()
        where id=v_account_id and user_id=v_appeal.user_id and status='rejected';
    end if;
    perform private.create_notification(v_appeal.user_id,'account_verification_result',
      case when p_decision='approved' then 'Verification appeal approved' else 'Verification appeal reviewed' end,
      case when p_decision='approved' then 'Your network account verification appeal was approved.' else 'Your network account verification appeal was not approved. Review the decision details in Account Appeals.' end,
      'account_appeal',p_appeal_id);
  else
    perform private.require_admin_permission('trust.restrict');
    select p.account_status into v_old_status from public.profiles p where p.id=v_appeal.user_id for update;
    if not found or v_old_status not in ('restricted','suspended') then
      raise exception 'appeal_source_not_eligible' using errcode = 'check_violation';
    end if;
    if p_decision='approved' then
      update public.profiles set account_status='active' where id=v_appeal.user_id;
      insert into public.account_restriction_events(user_id,previous_status,new_status,reason,is_emergency,actor_id)
      values(v_appeal.user_id,v_old_status,'active','Restriction appeal approved: '||btrim(p_decision_reason),false,v_admin);
    end if;
    if p_decision='rejected' then
      perform private.create_notification(v_appeal.user_id,'account_restriction',
        'Account appeal reviewed','Your account restriction appeal was not approved. Review the decision details in Account Appeals.',
        'account_appeal',p_appeal_id);
    end if;
  end if;

  update public.account_appeals
    set status=p_decision,decision_reason=btrim(p_decision_reason),decided_by=v_admin,decided_at=clock_timestamp()
    where id=p_appeal_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_from,status_to,message)
  values(p_appeal_id,v_appeal.user_id,v_admin,'admin','decision','user',v_appeal.status,p_decision,
    case when p_decision='approved' then 'Your appeal was approved. '||btrim(p_decision_reason)
         else 'Your appeal was not approved. '||btrim(p_decision_reason) end);
  perform private.log_admin_activity('account_appeal_decision','account_appeals',p_appeal_id::text,
    jsonb_build_object('status',v_appeal.status),jsonb_build_object('status',p_decision,'decision_reason',p_decision_reason,'appeal_type',v_appeal.appeal_type));
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Least-privilege EXECUTE grants. Every function derives actor from auth.uid().
-- ---------------------------------------------------------------------------
do $grants$
declare f text;
begin
  foreach f in array array[
    'my_account_appeals_list(integer,integer)',
    'my_account_appeal_detail(uuid)',
    'my_account_appeal_submit(text,uuid,text)',
    'my_account_appeal_evidence_add(uuid,text,text,text,integer,text)',
    'my_account_appeal_withdraw(uuid)',
    'admin_account_appeals_list(text,text,text,integer,integer)',
    'admin_account_appeal_get(uuid)',
    'admin_account_appeal_reviewers()',
    'admin_account_appeal_assign(uuid,uuid)',
    'admin_account_appeal_note_add(uuid,text)',
    'admin_account_appeal_set_status(uuid,text,text)',
    'admin_account_appeal_record_verification_evidence(uuid,boolean,boolean,integer,text)',
    'admin_account_appeal_decide(uuid,text,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role',f);
    execute format('grant execute on function public.%s to authenticated',f);
  end loop;
end
$grants$;

comment on function public.my_account_appeals_list(integer,integer) is 'RPC (authenticated): own verification results, restriction notice, and paginated appeal history.';
comment on function public.my_account_appeal_detail(uuid) is 'RPC (authenticated): own appeal, user-visible timeline and own private evidence metadata; no internal reviewer notes.';
comment on function public.my_account_appeal_submit(text,uuid,text) is 'RPC (authenticated): submit one eligible verification or account-restriction appeal; limited to three submissions per rolling 24 hours.';
comment on function public.my_account_appeal_evidence_add(uuid,text,text,text,integer,text) is 'RPC (authenticated): register one additional evidence image uploaded server-side into the private bucket.';
comment on function public.admin_account_appeals_list(text,text,text,integer,integer) is 'RPC (admin: trust.view): searchable, paginated human-review queue; report counts are never used to change status.';
comment on function public.admin_account_appeal_decide(uuid,text,text) is 'RPC (admin: trust.review; trust.restrict for account status): resolve one appeal with a user-visible reason and immutable audit events.';
comment on table public.account_appeal_notes is 'Phase 10: append-only internal reviewer notes; never exposed by user RPCs.';

         and private.has_admin_permission('trust.review')
         and exists (
           select 1
           from public.account_appeals aa
           join public.network_account_verification_requests vr on vr.id = aa.verification_request_id
           where aa.id::text = v_appeal_id
             and aa.user_id = old.user_id
             and aa.appeal_type = 'network_verification'
             and aa.status in ('submitted','in_review','waiting_for_user')
             and vr.user_network_account_id = old.id
         ) then
        v_appeal_allowed := true;
      end if;
      if not v_appeal_allowed then
        raise exception 'Network account status % is final', old.status using errcode = 'restrict_violation';
      end if;
    end if;
    if old.status = 'verified' and new.status <> 'unlinked' then
      raise exception 'A verified network account can only be unlinked' using errcode = 'restrict_violation';
    end if;
    if new.status = 'verified' and not exists (
         select 1 from public.network_account_evidence e
          where e.user_network_account_id = new.id and e.meets_requirements) then
      raise exception 'verification_evidence_required' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$;
revoke all on function private.guard_network_account_update() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Record all admin status changes through the same audited mutation boundary.
-- ---------------------------------------------------------------------------
drop function public.admin_set_account_status(uuid, public.account_status, text);
create function public.admin_set_account_status(
  p_user_id uuid,
  p_status public.account_status,
  p_reason text,
  p_is_emergency boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('users.manage');
  v_old public.account_status;
begin
  if p_user_id = v_admin then
    raise exception 'cannot_change_own_status' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason),'') = '' or char_length(btrim(p_reason)) > 1000 then
    raise exception 'reason_required' using errcode = 'check_violation';
  end if;
  if (p_status = 'suspended' and not p_is_emergency) or (p_is_emergency and p_status <> 'suspended') then
    raise exception 'emergency_restriction_required' using errcode = 'check_violation';
  end if;
  if p_is_emergency and char_length(btrim(p_reason)) < 20 then
    raise exception 'emergency_reason_required' using errcode = 'check_violation';
  end if;
  select p.account_status into v_old from public.profiles p where p.id = p_user_id for update;
  if not found then raise exception 'user_not_found' using errcode = 'no_data_found'; end if;
  if v_old = p_status then raise exception 'account_status_unchanged' using errcode = 'check_violation'; end if;

  update public.profiles p set account_status = p_status where p.id = p_user_id;
  insert into public.account_restriction_events(user_id,previous_status,new_status,reason,is_emergency,actor_id)
  values (p_user_id,v_old,p_status,btrim(p_reason),coalesce(p_is_emergency,false),v_admin);

  perform private.log_admin_activity(
    'set_account_status','profiles',p_user_id::text,
    jsonb_build_object('account_status',v_old),
    jsonb_build_object('account_status',p_status,'reason',p_reason,'is_emergency',coalesce(p_is_emergency,false))
  );
end;
$$;
revoke all on function public.admin_set_account_status(uuid,public.account_status,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.admin_set_account_status(uuid,public.account_status,text,boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. User-facing list and details. require_user() is intentional: restricted
-- accounts must still be able to request review and add evidence.
-- ---------------------------------------------------------------------------
create or replace function public.my_account_appeals_list(p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_status public.account_status;
  v_limit integer := least(greatest(coalesce(p_limit,20),1),50);
  v_offset integer := least(greatest(coalesce(p_offset,0),0),10000);
  v_verifications jsonb;
  v_appeals jsonb;
  v_restriction jsonb;
begin
  select p.account_status into v_status from public.profiles p where p.id = v_uid;
  if not found then raise exception 'profile_not_found' using errcode = 'no_data_found'; end if;

  select jsonb_agg(jsonb_build_object(
    'requestId',r.id,'accountId',a.id,'network',n.name,'networkSlug',n.slug,
    'accountIdentifier',coalesce(a.account_username,a.account_url),
    'status',r.status::text,'reason',r.review_note,'reviewedAt',r.reviewed_at,'submittedAt',r.created_at,
    'canAppeal',r.status::text = 'rejected'
  ) order by r.created_at desc)
  into v_verifications
  from public.network_account_verification_requests r
  join public.user_network_accounts a on a.id = r.user_network_account_id
  join public.networks n on n.id = a.network_id
  where r.user_id = v_uid;

  select jsonb_agg(jsonb_build_object(
    'id',x.id,'type',x.appeal_type,'status',x.status,'reason',x.reason,
    'decisionReason',x.decision_reason,'submittedAt',x.submitted_at,'updatedAt',x.updated_at,
    'decidedAt',x.decided_at,
    'network',(select n.name from public.network_account_verification_requests vr
      join public.user_network_accounts ua on ua.id=vr.user_network_account_id
      join public.networks n on n.id=ua.network_id where vr.id=x.verification_request_id)
  ) order by x.submitted_at desc)
  into v_appeals
  from (
    select aa.* from public.account_appeals aa where aa.user_id=v_uid
    order by aa.submitted_at desc limit v_limit offset v_offset
  ) x;

  select jsonb_build_object(
    'id',e.id,'previousStatus',e.previous_status::text,'status',e.new_status::text,
    'reason',e.reason,'isEmergency',e.is_emergency,'createdAt',e.created_at
  )
  into v_restriction
  from public.account_restriction_events e
  where e.user_id=v_uid and e.new_status <> 'active'
  order by e.created_at desc limit 1;

  return jsonb_build_object(
    'accountStatus',v_status::text,
    'restriction',v_restriction,
    'verifications',coalesce(v_verifications,'[]'::jsonb),
    'appeals',coalesce(v_appeals,'[]'::jsonb),
    'canAppealRestriction',v_status in ('restricted','suspended')
      and not exists (select 1 from public.account_appeals aa where aa.user_id=v_uid
        and aa.appeal_type='account_restriction' and aa.status in ('submitted','in_review','waiting_for_user'))
  );
end;
$$;

create or replace function public.my_account_appeal_detail(p_appeal_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_appeal public.account_appeals;
begin
  select * into v_appeal from public.account_appeals a
  where a.id=p_appeal_id and a.user_id=v_uid;
  if not found then return null; end if;
  return jsonb_build_object(
    'appeal',jsonb_build_object(
      'id',v_appeal.id,'type',v_appeal.appeal_type,'status',v_appeal.status,
      'reason',v_appeal.reason,'decisionReason',v_appeal.decision_reason,
      'submittedAt',v_appeal.submitted_at,'updatedAt',v_appeal.updated_at,'decidedAt',v_appeal.decided_at,
      'network',(select n.name from public.network_account_verification_requests vr
        join public.user_network_accounts ua on ua.id=vr.user_network_account_id
        join public.networks n on n.id=ua.network_id where vr.id=v_appeal.verification_request_id)
    ),
    'events',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'type',e.event_type,'message',e.message,'from',e.status_from,'to',e.status_to,'createdAt',e.created_at
    ) order by e.created_at) from public.account_appeal_events e
      where e.appeal_id=v_appeal.id and e.visibility='user'),'[]'::jsonb),
    'evidence',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'path',e.storage_path,'name',e.original_name,'mimeType',e.mime_type,'size',e.size_bytes,'createdAt',e.created_at
    ) order by e.created_at) from public.account_appeal_evidence e
      where e.appeal_id=v_appeal.id and e.user_id=v_uid),'[]'::jsonb)
  );
end;
$$;

create or replace function public.my_account_appeal_submit(
  p_appeal_type text,
  p_verification_request_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_status public.account_status;
  v_restriction_event uuid;
  v_appeal_id uuid;
  v_request public.network_account_verification_requests;
begin
  if char_length(btrim(coalesce(p_reason,''))) < 20 or char_length(btrim(p_reason)) > 4000 then
    raise exception 'appeal_reason_invalid' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.account_appeals a
      where a.user_id=v_uid and a.submitted_at > clock_timestamp()-interval '24 hours') >= 3 then
    raise exception 'appeal_rate_limited' using errcode = 'too_many_connections';
  end if;

  if p_appeal_type='network_verification' then
    if p_verification_request_id is null then raise exception 'appeal_source_not_eligible' using errcode = 'check_violation'; end if;
    select * into v_request from public.network_account_verification_requests r
      where r.id=p_verification_request_id and r.user_id=v_uid for update;
    if not found or v_request.status::text <> 'rejected' then
      raise exception 'appeal_source_not_eligible' using errcode = 'check_violation';
    end if;
    insert into public.account_appeals(user_id,appeal_type,verification_request_id,reason)
    values(v_uid,'network_verification',p_verification_request_id,btrim(p_reason))
    returning id into v_appeal_id;
  elsif p_appeal_type='account_restriction' then
    select p.account_status into v_status from public.profiles p where p.id=v_uid for update;
    if not found or v_status not in ('restricted','suspended') then
      raise exception 'account_not_restricted' using errcode = 'check_violation';
    end if;
    select e.id into v_restriction_event from public.account_restriction_events e
      where e.user_id=v_uid and e.new_status <> 'active'
      order by e.created_at desc limit 1;
    insert into public.account_appeals(user_id,appeal_type,restriction_event_id,reason)
    values(v_uid,'account_restriction',v_restriction_event,btrim(p_reason))
    returning id into v_appeal_id;
  else
    raise exception 'appeal_type_invalid' using errcode = 'check_violation';
  end if;

  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_to,message)
  values(v_appeal_id,v_uid,v_uid,'user','submitted','user','submitted','Your appeal was submitted and is waiting for a human review.');
  return v_appeal_id;
exception when unique_violation then
  raise exception 'appeal_already_open' using errcode = 'unique_violation';
end;
$$;

create or replace function public.my_account_appeal_evidence_add(
  p_appeal_id uuid,
  p_storage_path text,
  p_original_name text,
  p_mime_type text,
  p_size_bytes integer,
  p_sha256 text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_appeal public.account_appeals;
  v_id uuid;
begin
  select * into v_appeal from public.account_appeals a
  where a.id=p_appeal_id and a.user_id=v_uid for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then
    raise exception 'appeal_closed' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.account_appeal_evidence e where e.appeal_id=p_appeal_id) >= 5 then
    raise exception 'evidence_limit_reached' using errcode = 'check_violation';
  end if;
  if p_storage_path !~ ('^'||v_uid::text||'/'||p_appeal_id::text||'/[0-9a-f-]{36}\.(png|jpg|webp)$')
     or position('..' in p_storage_path)>0 then
    raise exception 'evidence_path_invalid' using errcode = 'check_violation';
  end if;
  insert into public.account_appeal_evidence(appeal_id,user_id,storage_path,original_name,mime_type,size_bytes,sha256)
  values(p_appeal_id,v_uid,p_storage_path,left(regexp_replace(btrim(p_original_name),'[^A-Za-z0-9._ -]','_','g'),120),p_mime_type,p_size_bytes,p_sha256)
  returning id into v_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,message)
  values(p_appeal_id,v_uid,v_uid,'user','evidence_added','user','Additional evidence was added to this appeal.');
  return v_id;
end;
$$;

create or replace function public.my_account_appeal_withdraw(p_appeal_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_appeal public.account_appeals;
begin
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id and a.user_id=v_uid for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then raise exception 'appeal_closed' using errcode = 'check_violation'; end if;
  update public.account_appeals set status='withdrawn' where id=p_appeal_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_from,status_to,message)
  values(p_appeal_id,v_uid,v_uid,'user','withdrawn','user',v_appeal.status,'withdrawn','You withdrew this appeal.');
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Admin queue, evidence review, assignment, private notes and decisions.
-- ---------------------------------------------------------------------------
create or replace function public.admin_account_appeals_list(
  p_status text default null,
  p_type text default null,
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
  if p_status is not null and p_status not in ('submitted','in_review','waiting_for_user','approved','rejected','withdrawn') then
    raise exception 'appeal_filter_invalid' using errcode = 'check_violation';
  end if;
  if p_type is not null and p_type not in ('network_verification','account_restriction') then
    raise exception 'appeal_filter_invalid' using errcode = 'check_violation';
  end if;
  select count(*) into v_total
  from public.account_appeals a join public.profiles p on p.id=a.user_id
  where (p_status is null or a.status=p_status)
    and (p_type is null or a.appeal_type=p_type)
    and (coalesce(btrim(p_search),'')='' or p.username ilike '%'||left(btrim(p_search),60)||'%' or a.id::text ilike '%'||left(btrim(p_search),60)||'%');

  select coalesce(jsonb_agg(to_jsonb(x) order by x.submitted_at desc),'[]'::jsonb) into v_items
  from (
    select a.id,a.appeal_type,a.status,a.reason,a.submitted_at,a.updated_at,
      p.username,p.account_status::text as account_status,
      reviewer.username as reviewer,
      (select count(*) from public.account_appeal_evidence e where e.appeal_id=a.id) as evidence_count,
      (select n.name from public.network_account_verification_requests vr
        join public.user_network_accounts ua on ua.id=vr.user_network_account_id
        join public.networks n on n.id=ua.network_id where vr.id=a.verification_request_id) as network
    from public.account_appeals a
    join public.profiles p on p.id=a.user_id
    left join public.profiles reviewer on reviewer.id=a.assigned_to
    where (p_status is null or a.status=p_status)
      and (p_type is null or a.appeal_type=p_type)
      and (coalesce(btrim(p_search),'')='' or p.username ilike '%'||left(btrim(p_search),60)||'%' or a.id::text ilike '%'||left(btrim(p_search),60)||'%')
    order by a.submitted_at desc
    limit v_limit offset v_offset
  ) x;
  return jsonb_build_object('items',v_items,'total',v_total,'hasNext',v_offset+v_limit<v_total);
end;
$$;

create or replace function public.admin_account_appeal_get(p_appeal_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_admin_permission('trust.view');
  v_appeal public.account_appeals;
begin
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'appeal',to_jsonb(v_appeal) || jsonb_build_object(
      'username',(select p.username from public.profiles p where p.id=v_appeal.user_id),
      'accountStatus',(select p.account_status::text from public.profiles p where p.id=v_appeal.user_id),
      'userCreatedAt',(select p.created_at from public.profiles p where p.id=v_appeal.user_id),
      'network',(select n.name from public.network_account_verification_requests vr
        join public.user_network_accounts ua on ua.id=vr.user_network_account_id
        join public.networks n on n.id=ua.network_id where vr.id=v_appeal.verification_request_id),
      'accountIdentifier',(select coalesce(ua.account_username,ua.account_url) from public.network_account_verification_requests vr
        join public.user_network_accounts ua on ua.id=vr.user_network_account_id where vr.id=v_appeal.verification_request_id),
      'verificationReviewReason',(select vr.review_note from public.network_account_verification_requests vr where vr.id=v_appeal.verification_request_id)
    ),
    'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at) from public.account_appeal_events e where e.appeal_id=v_appeal.id),'[]'::jsonb),
    'notes',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'body',n.body,'author',(select p.username from public.profiles p where p.id=n.author_id),'createdAt',n.created_at) order by n.created_at) from public.account_appeal_notes n where n.appeal_id=v_appeal.id),'[]'::jsonb),
    'evidence',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'path',e.storage_path,'name',e.original_name,'mimeType',e.mime_type,'size',e.size_bytes,'createdAt',e.created_at) order by e.created_at) from public.account_appeal_evidence e where e.appeal_id=v_appeal.id),'[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_account_appeal_reviewers()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_admin_permission('trust.assign');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id',p.id,'username',coalesce(p.username,'Admin')) order by p.username)
    from public.profiles p
    where private.user_has_admin_permission(p.id,'trust.review')
  ),'[]'::jsonb);
end;
$$;

create or replace function public.admin_account_appeal_assign(p_appeal_id uuid,p_reviewer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.assign');
  v_appeal public.account_appeals;
  v_old uuid;
begin
  if not private.user_has_admin_permission(p_reviewer_id,'trust.review') then
    raise exception 'reviewer_not_authorised' using errcode = '42501';
  end if;
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then raise exception 'appeal_closed' using errcode = 'check_violation'; end if;
  v_old := v_appeal.assigned_to;
  update public.account_appeals set assigned_to=p_reviewer_id,
    status=case when status='submitted' then 'in_review' else status end
  where id=p_appeal_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_from,status_to,message)
  values(p_appeal_id,v_appeal.user_id,v_admin,'admin','assigned','admin',v_appeal.status,
    case when v_appeal.status='submitted' then 'in_review' else v_appeal.status end,'Appeal reviewer assignment changed.');
  perform private.log_admin_activity('account_appeal_assign','account_appeals',p_appeal_id::text,
    jsonb_build_object('assigned_to',v_old),jsonb_build_object('assigned_to',p_reviewer_id));
end;
$$;

create or replace function public.admin_account_appeal_note_add(p_appeal_id uuid,p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.review');
  v_user uuid;
  v_note_id uuid;
begin
  if char_length(btrim(coalesce(p_note,''))) < 3 or char_length(btrim(p_note)) > 2000 then
    raise exception 'appeal_note_invalid' using errcode = 'check_violation';
  end if;
  select a.user_id into v_user from public.account_appeals a where a.id=p_appeal_id;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  insert into public.account_appeal_notes(appeal_id,author_id,body)
  values(p_appeal_id,v_admin,btrim(p_note)) returning id into v_note_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,message)
  values(p_appeal_id,v_user,v_admin,'admin','internal_note','admin','An internal reviewer note was added.');
  perform private.log_admin_activity('account_appeal_internal_note','account_appeals',p_appeal_id::text,null,jsonb_build_object('note_id',v_note_id));
  return v_note_id;
end;
$$;

create or replace function public.admin_account_appeal_set_status(
  p_appeal_id uuid,
  p_status text,
  p_public_message text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.review');
  v_appeal public.account_appeals;
begin
  if p_status not in ('in_review','waiting_for_user') then raise exception 'appeal_status_invalid' using errcode = 'check_violation'; end if;
  if p_status='waiting_for_user' and char_length(btrim(coalesce(p_public_message,''))) < 10 then
    raise exception 'public_message_required' using errcode = 'check_violation';
  end if;
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then raise exception 'appeal_closed' using errcode = 'check_violation'; end if;
  update public.account_appeals set status=p_status where id=p_appeal_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_from,status_to,message)
  values(p_appeal_id,v_appeal.user_id,v_admin,'admin','status_changed','user',v_appeal.status,p_status,
    case when p_status='waiting_for_user' then btrim(p_public_message) else coalesce(nullif(btrim(p_public_message),''),'Your appeal is now being reviewed by our team.') end);
  perform private.log_admin_activity('account_appeal_status','account_appeals',p_appeal_id::text,
    jsonb_build_object('status',v_appeal.status),jsonb_build_object('status',p_status));
end;
$$;

create or replace function public.admin_account_appeal_record_verification_evidence(
  p_appeal_id uuid,
  p_profile_photo_present boolean,
  p_profile_is_public boolean,
  p_public_post_count integer,
  p_observed_identifier text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('verification.review');
  v_appeal public.account_appeals;
  v_account_id uuid;
  v_evidence_id uuid;
begin
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.appeal_type <> 'network_verification' or v_appeal.status not in ('submitted','in_review','waiting_for_user') then
    raise exception 'appeal_source_not_eligible' using errcode = 'check_violation';
  end if;
  select r.user_network_account_id into v_account_id from public.network_account_verification_requests r
    where r.id=v_appeal.verification_request_id and r.user_id=v_appeal.user_id and r.status::text='rejected';
  if not found then raise exception 'appeal_source_not_eligible' using errcode = 'check_violation'; end if;
  v_evidence_id := public.record_network_account_evidence(
    v_account_id,p_profile_photo_present,p_profile_is_public,p_public_post_count,p_observed_identifier,null
  );
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,message)
  values(p_appeal_id,v_appeal.user_id,v_admin,'admin','status_changed','admin','Reviewer recorded network verification evidence facts.');
  perform private.log_admin_activity('account_appeal_verification_evidence','account_appeals',p_appeal_id::text,null,
    jsonb_build_object('evidence_id',v_evidence_id));
  return v_evidence_id;
end;
$$;

create or replace function public.admin_account_appeal_decide(
  p_appeal_id uuid,
  p_decision text,
  p_decision_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('trust.review');
  v_appeal public.account_appeals;
  v_old_status public.account_status;
  v_request public.network_account_verification_requests;
  v_account_id uuid;
begin
  if p_decision not in ('approved','rejected') then raise exception 'appeal_decision_invalid' using errcode = 'check_violation'; end if;
  if char_length(btrim(coalesce(p_decision_reason,''))) < 8 or char_length(btrim(p_decision_reason)) > 1200 then
    raise exception 'decision_reason_required' using errcode = 'check_violation';
  end if;
  select * into v_appeal from public.account_appeals a where a.id=p_appeal_id for update;
  if not found then raise exception 'appeal_not_found' using errcode = 'no_data_found'; end if;
  if v_appeal.status not in ('submitted','in_review','waiting_for_user') then raise exception 'appeal_closed' using errcode = 'check_violation'; end if;
  if v_appeal.user_id=v_admin then raise exception 'cannot_review_own_request' using errcode = '42501'; end if;

  if v_appeal.appeal_type='network_verification' then
    select * into v_request from public.network_account_verification_requests r
      where r.id=v_appeal.verification_request_id and r.user_id=v_appeal.user_id for update;
    if not found or v_request.status::text <> 'rejected' then raise exception 'appeal_source_not_eligible' using errcode = 'check_violation'; end if;
    v_account_id := v_request.user_network_account_id;
    if p_decision='approved' then
      perform private.require_admin_permission('verification.review');
      if not exists (
        select 1 from public.network_account_evidence e
        where e.user_network_account_id=v_account_id and e.meets_requirements
          and e.source='manual' and e.created_at >= v_appeal.submitted_at
      ) then raise exception 'appeal_verification_evidence_required' using errcode = 'check_violation'; end if;
      update public.network_account_verification_requests
        set status='verified', verified_by_method='manual', reviewed_by=v_admin,
            reviewed_at=clock_timestamp(), review_note=btrim(p_decision_reason)
        where id=v_request.id;
      update public.user_network_accounts
        set status='verified', verified_at=clock_timestamp()
        where id=v_account_id and user_id=v_appeal.user_id and status='rejected';
    end if;
    perform private.create_notification(v_appeal.user_id,'account_verification_result',
      case when p_decision='approved' then 'Verification appeal approved' else 'Verification appeal reviewed' end,
      case when p_decision='approved' then 'Your network account verification appeal was approved.' else 'Your network account verification appeal was not approved. Review the decision details in Account Appeals.' end,
      'account_appeal',p_appeal_id);
  else
    perform private.require_admin_permission('trust.restrict');
    select p.account_status into v_old_status from public.profiles p where p.id=v_appeal.user_id for update;
    if not found or v_old_status not in ('restricted','suspended') then
      raise exception 'appeal_source_not_eligible' using errcode = 'check_violation';
    end if;
    if p_decision='approved' then
      update public.profiles set account_status='active' where id=v_appeal.user_id;
      insert into public.account_restriction_events(user_id,previous_status,new_status,reason,is_emergency,actor_id)
      values(v_appeal.user_id,v_old_status,'active','Restriction appeal approved: '||btrim(p_decision_reason),false,v_admin);
    end if;
    if p_decision='rejected' then
      perform private.create_notification(v_appeal.user_id,'account_restriction',
        'Account appeal reviewed','Your account restriction appeal was not approved. Review the decision details in Account Appeals.',
        'account_appeal',p_appeal_id);
    end if;
  end if;

  update public.account_appeals
    set status=p_decision,decision_reason=btrim(p_decision_reason),decided_by=v_admin,decided_at=clock_timestamp()
    where id=p_appeal_id;
  insert into public.account_appeal_events(appeal_id,user_id,actor_id,actor_kind,event_type,visibility,status_from,status_to,message)
  values(p_appeal_id,v_appeal.user_id,v_admin,'admin','decision','user',v_appeal.status,p_decision,
    case when p_decision='approved' then 'Your appeal was approved. '||btrim(p_decision_reason)
         else 'Your appeal was not approved. '||btrim(p_decision_reason) end);
  perform private.log_admin_activity('account_appeal_decision','account_appeals',p_appeal_id::text,
    jsonb_build_object('status',v_appeal.status),jsonb_build_object('status',p_decision,'decision_reason',p_decision_reason,'appeal_type',v_appeal.appeal_type));
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Least-privilege EXECUTE grants. Every function derives actor from auth.uid().
-- ---------------------------------------------------------------------------
do $grants$
declare f text;
begin
  foreach f in array array[
    'my_account_appeals_list(integer,integer)',
    'my_account_appeal_detail(uuid)',
    'my_account_appeal_submit(text,uuid,text)',
    'my_account_appeal_evidence_add(uuid,text,text,text,integer,text)',
    'my_account_appeal_withdraw(uuid)',
    'admin_account_appeals_list(text,text,text,integer,integer)',
    'admin_account_appeal_get(uuid)',
    'admin_account_appeal_reviewers()',
    'admin_account_appeal_assign(uuid,uuid)',
    'admin_account_appeal_note_add(uuid,text)',
    'admin_account_appeal_set_status(uuid,text,text)',
    'admin_account_appeal_record_verification_evidence(uuid,boolean,boolean,integer,text)',
    'admin_account_appeal_decide(uuid,text,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role',f);
    execute format('grant execute on function public.%s to authenticated',f);
  end loop;
end
$grants$;

comment on function public.my_account_appeals_list(integer,integer) is 'RPC (authenticated): own verification results, restriction notice, and paginated appeal history.';
comment on function public.my_account_appeal_detail(uuid) is 'RPC (authenticated): own appeal, user-visible timeline and own private evidence metadata; no internal reviewer notes.';
comment on function public.my_account_appeal_submit(text,uuid,text) is 'RPC (authenticated): submit one eligible verification or account-restriction appeal; limited to three submissions per rolling 24 hours.';
comment on function public.my_account_appeal_evidence_add(uuid,text,text,text,integer,text) is 'RPC (authenticated): register one additional evidence image uploaded server-side into the private bucket.';
comment on function public.admin_account_appeals_list(text,text,text,integer,integer) is 'RPC (admin: trust.view): searchable, paginated human-review queue; report counts are never used to change status.';
comment on function public.admin_account_appeal_decide(uuid,text,text) is 'RPC (admin: trust.review; trust.restrict for account status): resolve one appeal with a user-visible reason and immutable audit events.';
comment on table public.account_appeal_notes is 'Phase 10: append-only internal reviewer notes; never exposed by user RPCs.';
