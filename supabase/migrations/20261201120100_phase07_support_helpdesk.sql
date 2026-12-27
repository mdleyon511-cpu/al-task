-- =============================================================================
-- AL Task - Phase 07 - Support Ticket & Help Desk (part 2 of 3)
-- Additive. Extends the Phase 02 support_tickets / support_messages tables (no duplicate system).
-- All writes go through audited SECURITY DEFINER functions; browsers get no direct table access.
-- Status values were added by 20261201120000.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Ticket columns
-- -----------------------------------------------------------------------------
create sequence if not exists public.support_ticket_number_seq as bigint start 1000;

alter table public.support_tickets
  add column if not exists ticket_number       bigint not null default nextval('public.support_ticket_number_seq'),
  add column if not exists category            text   not null default 'other',
  add column if not exists description         text,
  add column if not exists priority            text   not null default 'normal',
  add column if not exists assigned_to         uuid references public.profiles (id) on delete set null,
  add column if not exists resolved_at         timestamptz,
  add column if not exists create_key          text,
  add column if not exists last_user_message_at timestamptz,
  add column if not exists last_admin_reply_at  timestamptz,
  add column if not exists reopened_count      integer not null default 0;

alter sequence public.support_ticket_number_seq owned by public.support_tickets.ticket_number;

-- The retired Phase 02 status: nothing can set it any more; existing rows become In Progress.
update public.support_tickets set status = 'in_progress' where status::text = 'answered';

alter table public.support_tickets
  add constraint st7_number_key unique (ticket_number),
  add constraint st7_category check (category in ('account_verification', 'task_related', 'campaign_related', 'wallet_account', 'technical', 'other')),
  add constraint st7_priority check (priority in ('low', 'normal', 'high', 'urgent')),
  add constraint st7_description_length check (description is null or char_length(btrim(description)) between 10 and 5000),
  add constraint st7_status check (status::text in ('open', 'in_progress', 'waiting_for_user', 'resolved', 'closed')),
  add constraint st7_create_key_format check (create_key is null or create_key ~ '^[A-Za-z0-9_-]{16,64}$');

create unique index st7_create_key_idx on public.support_tickets (user_id, create_key) where create_key is not null;
create index st7_category_idx on public.support_tickets (category, last_message_at desc);
create index st7_priority_idx on public.support_tickets (priority, last_message_at desc) where status <> 'closed';
create index st7_assignee_idx on public.support_tickets (assigned_to, status) where assigned_to is not null;
create index st7_updated_idx on public.support_tickets (updated_at desc);
create index st7_created_idx on public.support_tickets (created_at desc);
create index st7_unresolved_idx on public.support_tickets (updated_at) where status in ('open', 'in_progress', 'waiting_for_user');

alter table public.support_messages
  add column if not exists idempotency_key text;
alter table public.support_messages
  add constraint sm7_key_format check (idempotency_key is null or idempotency_key ~ '^[A-Za-z0-9_-]{16,64}$');
-- Deterministic conversation order, even for rows written in one transaction.
alter table public.support_messages alter column created_at set default clock_timestamp();
create unique index sm7_idem_idx on public.support_messages (ticket_id, sender_id, idempotency_key) where idempotency_key is not null;

-- -----------------------------------------------------------------------------
-- 2. New tables (RLS on, no direct browser access)
-- -----------------------------------------------------------------------------
create table public.support_internal_notes (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.support_tickets (id) on delete restrict,
  author_id   uuid not null references public.profiles (id) on delete restrict,
  body        text not null,
  created_at  timestamptz not null default now(),
  constraint sin_body_length check (char_length(btrim(body)) between 1 and 5000)
);
create index sin_ticket_idx on public.support_internal_notes (ticket_id, created_at);
create index sin_author_idx on public.support_internal_notes (author_id);
create trigger sin_append_only before update or delete on public.support_internal_notes
  for each row execute function private.prevent_mutation();

create table public.support_attachments (
  id            uuid primary key,
  ticket_id     uuid not null references public.support_tickets (id) on delete restrict,
  message_id    uuid references public.support_messages (id) on delete restrict,
  uploader_id   uuid not null references public.profiles (id) on delete restrict,
  bucket        text not null default 'support-attachments',
  object_path   text not null,
  original_name text not null,
  mime_type     text not null,
  size_bytes    integer not null,
  sha256        text not null,
  created_at    timestamptz not null default now(),
  constraint sa_bucket check (bucket = 'support-attachments'),
  constraint sa_path_unique unique (object_path),
  constraint sa_mime check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  constraint sa_size check (size_bytes between 1 and 5242880),
  constraint sa_sha check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint sa_name check (char_length(original_name) between 1 and 100)
);
create index sa_ticket_idx on public.support_attachments (ticket_id, created_at);
create index sa_message_idx on public.support_attachments (message_id) where message_id is not null;
create index sa_uploader_idx on public.support_attachments (uploader_id);
create unique index sa_dup_message_idx on public.support_attachments (message_id, sha256) where message_id is not null;
create unique index sa_dup_ticket_idx on public.support_attachments (ticket_id, sha256) where message_id is null;
create trigger sa_append_only before update or delete on public.support_attachments
  for each row execute function private.prevent_mutation();

create table public.support_ticket_events (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.support_tickets (id) on delete restrict,
  event_type  text not null,
  actor_id    uuid references public.profiles (id) on delete set null,
  actor_kind  text not null,
  visibility  text not null,
  old_value   text,
  new_value   text,
  message_id  uuid references public.support_messages (id) on delete restrict,
  metadata    jsonb,
  created_at  timestamptz not null default clock_timestamp(),
  constraint ste_type check (event_type in ('created', 'user_reply', 'public_reply', 'internal_note', 'status_changed',
    'priority_changed', 'assigned', 'closed', 'reopened', 'attachment_added')),
  constraint ste_actor_kind check (actor_kind in ('owner', 'admin', 'system')),
  constraint ste_visibility check (visibility in ('public', 'admin'))
);
create index ste_ticket_idx on public.support_ticket_events (ticket_id, created_at);
create index ste_actor_idx on public.support_ticket_events (actor_id) where actor_id is not null;
create index ste_message_idx on public.support_ticket_events (message_id) where message_id is not null;
create trigger ste_append_only before update or delete on public.support_ticket_events
  for each row execute function private.prevent_mutation();
-- Actor ids of events must survive: the FK is "set null" only so a profile purge cannot be blocked, but
-- append-only still forbids every UPDATE; profiles are never deleted in this product (on delete restrict upstream).

alter table public.support_internal_notes enable row level security;
alter table public.support_attachments    enable row level security;
alter table public.support_ticket_events  enable row level security;
-- Deliberately NO policies and NO grants for anon/authenticated: only the SECURITY DEFINER functions below read or write.
revoke all on public.support_internal_notes, public.support_attachments, public.support_ticket_events from public, anon, authenticated, service_role;
grant select on public.support_internal_notes, public.support_attachments, public.support_ticket_events to service_role;

-- Policies exist as defence in depth (they are inert while no API role holds a table grant).
create policy sin_select_admin on public.support_internal_notes for select to authenticated
  using ((select private.has_admin_permission('support.notes')));
create policy sa_select_own on public.support_attachments for select to authenticated
  using (exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = (select auth.uid())));
create policy sa_select_admin on public.support_attachments for select to authenticated
  using ((select private.has_admin_permission('support.view')));
create policy ste_select_admin on public.support_ticket_events for select to authenticated
  using ((select private.has_admin_permission('support.audit')));

-- Phase 02 allowed browsers to write these tables directly. That is replaced by the functions below.
drop policy if exists st_insert_own on public.support_tickets;
drop policy if exists st_close_own on public.support_tickets;
drop policy if exists st_update_admin on public.support_tickets;
drop policy if exists sm_insert_user on public.support_messages;
drop policy if exists sm_insert_admin on public.support_messages;
revoke all on public.support_tickets, public.support_messages from public, anon, authenticated;
-- service_role keeps whatever read access it had (Phase 02 reporting).
revoke all on sequence public.support_ticket_number_seq from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Permissions (support.view / support.reply already exist)
-- -----------------------------------------------------------------------------
insert into public.admin_permissions (code, section, description) values
  ('support.manage_status', 'support_tickets', 'Change a ticket status (In Progress, Waiting for User, Resolved)'),
  ('support.assign',        'support_tickets', 'Assign tickets to admins'),
  ('support.priority',      'support_tickets', 'Change ticket priority'),
  ('support.notes',         'support_tickets', 'Read and write internal notes'),
  ('support.audit',         'support_tickets', 'View the full ticket audit history'),
  ('support.reopen',        'support_tickets', 'Reopen resolved or closed tickets')
on conflict (code) do nothing;

insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id from public.admin_roles r join public.admin_permissions p on p.code like 'support.%'
where r.code in ('super_admin', 'support_admin')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- 4. Transition matrix (single source of truth, mirrored by src/lib/support/core/transitions.ts)
-- -----------------------------------------------------------------------------
create or replace function private.support_transition_allowed(p_op text, p_from public.ticket_status, p_to public.ticket_status)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_op
    when 'owner_close'   then p_to::text = 'closed' and p_from::text in ('open', 'in_progress', 'waiting_for_user', 'resolved')
    when 'user_reply'    then p_from::text = 'waiting_for_user' and p_to::text = 'in_progress'
    when 'admin_reply'   then p_from::text = 'open' and p_to::text = 'in_progress'
    when 'admin_status'  then (p_from::text || '>' || p_to::text) in ('open>in_progress', 'open>waiting_for_user', 'open>resolved',
                              'in_progress>waiting_for_user', 'in_progress>resolved', 'waiting_for_user>in_progress', 'waiting_for_user>resolved')
    when 'admin_reopen'  then p_from::text in ('resolved', 'closed') and p_to::text = 'in_progress'
    else false
  end;
$$;

-- Guard: original content is immutable; a status can only change through a documented operation.
create or replace function private.guard_support_ticket()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_op text := nullif(current_setting('al.support_op', true), '');
begin
  if (new.id, new.ticket_code, new.ticket_number, new.user_id, new.panel_role, new.subject, new.description, new.category, new.created_at, new.create_key)
     is distinct from (old.id, old.ticket_code, old.ticket_number, old.user_id, old.panel_role, old.subject, old.description, old.category, old.created_at, old.create_key) then
    raise exception 'The original support ticket cannot be modified' using errcode = 'restrict_violation';
  end if;
  if new.status is distinct from old.status then
    if v_op is null or not private.support_transition_allowed(v_op, old.status, new.status) then
      raise exception 'invalid_ticket_transition' using errcode = 'restrict_violation';
    end if;
    if new.status::text = 'closed' then
      new.closed_at := now();
      new.closed_by := (select auth.uid());
    elsif old.status::text = 'closed' then
      new.closed_at := null;
      new.closed_by := null;
    end if;
    if new.status::text = 'resolved' then
      new.resolved_at := now();
    elsif old.status::text = 'resolved' then
      new.resolved_at := null;
    end if;
  end if;
  return new;
end;
$$;

-- Messages: reject on closed/resolved tickets (the functions check first; this is defence in depth). Status changes now
-- belong to the functions, so the Phase 02 trigger that forced answered/open is replaced.
create or replace function private.support_message_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.ticket_status;
begin
  select t.status into v_status from public.support_tickets t where t.id = new.ticket_id for update;
  if v_status is null then
    raise exception 'ticket_not_found' using errcode = 'no_data_found';
  end if;
  if v_status::text in ('closed', 'resolved') then
    raise exception 'ticket_closed' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create or replace function private.support_message_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_code  text;
begin
  select t.user_id, t.ticket_code into v_owner, v_code from public.support_tickets t where t.id = new.ticket_id;
  update public.support_tickets t
     set last_message_at = new.created_at,
         last_user_message_at = case when new.sender_type = 'user' then new.created_at else t.last_user_message_at end,
         last_admin_reply_at  = case when new.sender_type = 'admin' then new.created_at else t.last_admin_reply_at end
   where t.id = new.ticket_id;
  if new.sender_type = 'admin' then
    perform private.create_notification(v_owner, 'support_reply', 'New reply to your support ticket',
      'Support has replied to ticket ' || v_code || '.', 'support_ticket', new.ticket_id);
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Private helpers
-- -----------------------------------------------------------------------------
create or replace function private.support_log_event(
  p_ticket uuid, p_type text, p_actor_kind text, p_visibility text,
  p_old text default null, p_new text default null, p_message uuid default null, p_meta jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.support_ticket_events (ticket_id, event_type, actor_id, actor_kind, visibility, old_value, new_value, message_id, metadata)
  values (p_ticket, p_type, case when p_actor_kind = 'system' then null else (select auth.uid()) end, p_actor_kind, p_visibility, p_old, p_new, p_message, p_meta);
end;
$$;

create or replace function private.support_user_can(p_user uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and exists (
    select 1
      from public.admin_user_roles aur
      join public.admin_roles ar on ar.id = aur.role_id
      join public.profiles p on p.id = aur.user_id and p.account_status = 'active'
     where aur.user_id = p_user
       and (ar.code = 'super_admin' or exists (
         select 1
           from public.admin_role_permissions arp
           join public.admin_permissions ap on ap.id = arp.permission_id
          where arp.role_id = ar.id
            and ap.code = p_permission)));
$$;

-- Validates and stores attachment metadata. The object path is derived HERE from authenticated ids, never accepted from callers.
create or replace function private.support_add_attachments(p_ticket uuid, p_message uuid, p_owner uuid, p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_n integer := 0;
  v_ext text;
  v_name text;
begin
  if p_items is null or jsonb_typeof(p_items) = 'null' then
    return 0;
  end if;
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_attachments' using errcode = 'check_violation';
  end if;
  if jsonb_array_length(p_items) > 3 then
    raise exception 'too_many_attachments' using errcode = 'check_violation';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_ext := case v_item ->> 'mime' when 'image/png' then 'png' when 'image/jpeg' then 'jpg' when 'image/webp' then 'webp' else null end;
    if v_ext is null or (v_item ->> 'id') is null or (v_item ->> 'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or (v_item ->> 'size') is null or (v_item ->> 'size') !~ '^[0-9]{1,8}$'
       or (v_item ->> 'size')::bigint not between 1 and 5242880
       or coalesce(v_item ->> 'sha256', '') !~ '^[0-9a-f]{64}$' then
      raise exception 'invalid_attachment' using errcode = 'check_violation';
    end if;
    v_name := left(btrim(regexp_replace(regexp_replace(coalesce(v_item ->> 'name', ''), '[^A-Za-z0-9._ -]', '_', 'g'), '\.{2,}', '.', 'g')), 100);
    if v_name = '' or v_name is null then v_name := 'attachment.' || v_ext; end if;
    insert into public.support_attachments (id, ticket_id, message_id, uploader_id, object_path, original_name, mime_type, size_bytes, sha256)
    values ((v_item ->> 'id')::uuid, p_ticket, p_message, (select auth.uid()),
            p_owner::text || '/' || p_ticket::text || '/' || (v_item ->> 'id') || '.' || v_ext,
            v_name, v_item ->> 'mime', (v_item ->> 'size')::integer, v_item ->> 'sha256');
    perform private.support_log_event(p_ticket, 'attachment_added',
      case when (select auth.uid()) = p_owner then 'owner' else 'admin' end, 'public', null, v_name, p_message);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- The caller must own the ticket (or be an admin with support.view) - one error for both "absent" and "not yours".
create or replace function private.support_lock_own(p_ticket uuid)
returns public.support_tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket and user_id = (select auth.uid()) for update;
  if not found then
    raise exception 'ticket_not_found' using errcode = 'no_data_found';
  end if;
  return t;
end;
$$;

create or replace function private.support_lock_any(p_ticket uuid)
returns public.support_tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket for update;
  if not found then
    raise exception 'ticket_not_found' using errcode = 'no_data_found';
  end if;
  return t;
end;
$$;

create or replace function private.support_like(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$ select '%' || replace(replace(replace(left(btrim(coalesce(p_text, '')), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'; $$;

-- -----------------------------------------------------------------------------
-- 6. Owner functions (Worker and Advertiser)
-- -----------------------------------------------------------------------------
create or replace function public.support_create_ticket(
  p_ticket_id uuid, p_create_key text, p_panel_role public.app_role, p_category text,
  p_subject text, p_description text, p_attachments jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_id uuid;
  v_number bigint;
  v_dup boolean := false;
begin
  if p_ticket_id is null or coalesce(p_create_key, '') !~ '^[A-Za-z0-9_-]{16,64}$' then
    raise exception 'invalid_request' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.user_roles ur where ur.user_id = v_uid and ur.role = p_panel_role) then
    raise exception 'invalid_panel_role' using errcode = '42501';
  end if;
  if p_category is null or p_category not in ('account_verification', 'task_related', 'campaign_related', 'wallet_account', 'technical', 'other') then
    raise exception 'invalid_category' using errcode = 'check_violation';
  end if;
  if char_length(btrim(coalesce(p_subject, ''))) not between 3 and 200 then
    raise exception 'invalid_subject' using errcode = 'check_violation';
  end if;
  if char_length(btrim(coalesce(p_description, ''))) not between 10 and 5000 then
    raise exception 'invalid_description' using errcode = 'check_violation';
  end if;
  -- Serialise this user's creations so the limit and the idempotency key cannot race.
  perform pg_advisory_xact_lock(hashtextextended('support_create:' || v_uid::text, 0));
  select t.id, t.ticket_number into v_id, v_number from public.support_tickets t where t.user_id = v_uid and t.create_key = p_create_key;
  if v_id is not null then
    return jsonb_build_object('ticket_id', v_id, 'ticket_number', v_number, 'duplicate', true);
  end if;
  if (select count(*) from public.support_tickets t where t.user_id = v_uid and t.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  insert into public.support_tickets (id, user_id, panel_role, subject, category, description, create_key)
  values (p_ticket_id, v_uid, p_panel_role, btrim(p_subject), p_category, btrim(p_description), p_create_key)
  returning ticket_number into v_number;
  perform private.support_log_event(p_ticket_id, 'created', 'owner', 'public', null, 'open', null,
    jsonb_build_object('category', p_category, 'panel_role', p_panel_role));
  perform private.support_add_attachments(p_ticket_id, null, v_uid, p_attachments);
  return jsonb_build_object('ticket_id', p_ticket_id, 'ticket_number', v_number, 'duplicate', v_dup);
end;
$$;

create or replace function public.support_reply(p_ticket_id uuid, p_idem_key text, p_body text, p_attachments jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  t public.support_tickets;
  v_msg uuid;
begin
  if coalesce(p_idem_key, '') !~ '^[A-Za-z0-9_-]{16,64}$' then
    raise exception 'invalid_request' using errcode = 'check_violation';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then
    raise exception 'invalid_message' using errcode = 'check_violation';
  end if;
  t := private.support_lock_own(p_ticket_id);
  select m.id into v_msg from public.support_messages m where m.ticket_id = t.id and m.sender_id = v_uid and m.idempotency_key = p_idem_key;
  if v_msg is not null then
    return jsonb_build_object('message_id', v_msg, 'duplicate', true, 'status', t.status);
  end if;
  if t.status::text in ('closed', 'resolved') then
    raise exception 'ticket_not_replyable' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.support_messages m where m.sender_id = v_uid and m.sender_type = 'user' and m.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  insert into public.support_messages (ticket_id, sender_id, sender_type, body, idempotency_key)
  values (t.id, v_uid, 'user', btrim(p_body), p_idem_key) returning id into v_msg;
  perform private.support_log_event(t.id, 'user_reply', 'owner', 'public', null, null, v_msg);
  perform private.support_add_attachments(t.id, v_msg, t.user_id, p_attachments);
  if t.status::text = 'waiting_for_user' then
    perform set_config('al.support_op', 'user_reply', true);
    update public.support_tickets set status = 'in_progress' where id = t.id;
    perform set_config('al.support_op', '', true);
    perform private.support_log_event(t.id, 'status_changed', 'system', 'public', 'waiting_for_user', 'in_progress', null,
      jsonb_build_object('reason', 'user_reply'));
  end if;
  return jsonb_build_object('message_id', v_msg, 'duplicate', false,
    'status', (select s.status from public.support_tickets s where s.id = t.id));
end;
$$;

create or replace function public.support_close_ticket(p_ticket_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  t public.support_tickets;
begin
  t := private.support_lock_own(p_ticket_id);
  if t.status::text = 'closed' then
    return jsonb_build_object('status', 'closed', 'duplicate', true);
  end if;
  perform set_config('al.support_op', 'owner_close', true);
  update public.support_tickets set status = 'closed' where id = t.id;
  perform set_config('al.support_op', '', true);
  perform private.support_log_event(t.id, 'closed', 'owner', 'public', t.status::text, 'closed');
  return jsonb_build_object('status', 'closed', 'duplicate', false);
end;
$$;

create or replace function public.support_my_tickets(
  p_view text default 'open', p_category text default null, p_status text default null,
  p_search text default null, p_limit integer default 10, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 50);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 10000);
  v_like text := case when nullif(btrim(coalesce(p_search, '')), '') is null then null else private.support_like(p_search) end;
  v_total bigint;
  v_rows jsonb;
begin
  if p_view is not null and p_view not in ('open', 'waiting', 'resolved', 'closed', 'all') then
    raise exception 'invalid_filter' using errcode = 'check_violation';
  end if;
  if p_category is not null and p_category not in ('account_verification', 'task_related', 'campaign_related', 'wallet_account', 'technical', 'other') then
    raise exception 'invalid_filter' using errcode = 'check_violation';
  end if;
  if p_status is not null and p_status not in ('open', 'in_progress', 'waiting_for_user', 'resolved', 'closed') then
    raise exception 'invalid_filter' using errcode = 'check_violation';
  end if;
  with f as (
    select t.* from public.support_tickets t
     where t.user_id = v_uid
       and case coalesce(p_view, 'open')
             when 'open' then t.status::text in ('open', 'in_progress')
             when 'waiting' then t.status::text = 'waiting_for_user'
             when 'resolved' then t.status::text = 'resolved'
             when 'closed' then t.status::text = 'closed'
             else true end
       and (p_category is null or t.category = p_category)
       and (p_status is null or t.status::text = p_status)
       and (v_like is null or t.subject ilike v_like escape '\' or ('T-' || t.ticket_number::text) ilike v_like escape '\' or t.ticket_number::text ilike v_like escape '\')
  )
  select (select count(*) from f),
         coalesce((select jsonb_agg(r order by r.last_message_at desc) from (
            select f.id, f.ticket_number, f.category, f.subject, f.status::text as status, f.panel_role::text as panel_role,
                   f.created_at, f.updated_at, f.last_message_at
              from f order by f.last_message_at desc, f.id limit v_limit offset v_offset) r), '[]'::jsonb)
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows, 'limit', v_limit, 'offset', v_offset);
end;
$$;

create or replace function public.support_my_ticket(p_ticket_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket_id and user_id = v_uid;
  if not found then
    raise exception 'ticket_not_found' using errcode = 'no_data_found';
  end if;
  return jsonb_build_object(
    'ticket', jsonb_build_object('id', t.id, 'ticket_number', t.ticket_number, 'category', t.category, 'subject', t.subject,
      'description', t.description, 'status', t.status::text, 'panel_role', t.panel_role::text, 'created_at', t.created_at,
      'updated_at', t.updated_at, 'resolved_at', t.resolved_at, 'closed_at', t.closed_at,
      'can_reply', t.status::text in ('open', 'in_progress', 'waiting_for_user'),
      'can_close', t.status::text <> 'closed'),
    'attachments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.original_name, 'mime', a.mime_type, 'size', a.size_bytes, 'created_at', a.created_at) order by a.created_at)
        from public.support_attachments a where a.ticket_id = t.id and a.message_id is null), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'sender', m.sender_type::text, 'mine', m.sender_id = v_uid,
        'body', m.body, 'created_at', m.created_at,
        'attachments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.original_name, 'mime', a.mime_type, 'size', a.size_bytes) order by a.created_at)
            from public.support_attachments a where a.message_id = m.id), '[]'::jsonb)) order by m.created_at, m.id)
        from (select * from public.support_messages x where x.ticket_id = t.id order by x.created_at, x.id limit 500) m), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('type', e.event_type, 'by', case e.actor_kind when 'owner' then 'you' when 'admin' then 'support' else 'system' end,
        'old', e.old_value, 'new', e.new_value, 'created_at', e.created_at) order by e.created_at, e.id)
        from (select * from public.support_ticket_events y where y.ticket_id = t.id and y.visibility = 'public' and y.event_type <> 'attachment_added' order by y.created_at, y.id limit 500) e), '[]'::jsonb));
end;
$$;

-- Attachment access check for the download route: the caller's session proves ownership / permission and the
-- ticket<->attachment match. The route then issues the short-lived signed URL.
create or replace function public.support_attachment_access(p_ticket_id uuid, p_attachment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  a public.support_attachments;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select x.* into a from public.support_attachments x join public.support_tickets t on t.id = x.ticket_id
   where x.id = p_attachment_id and x.ticket_id = p_ticket_id
     and (t.user_id = v_uid or private.has_admin_permission('support.view'));
  if not found then
    raise exception 'attachment_not_found' using errcode = 'no_data_found';
  end if;
  return jsonb_build_object('bucket', a.bucket, 'path', a.object_path, 'name', a.original_name, 'mime', a.mime_type);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Admin functions
-- -----------------------------------------------------------------------------
create or replace function public.admin_support_list(
  p_view text default 'unresolved', p_category text default null, p_status text default null, p_priority text default null,
  p_assignee text default null, p_search text default null, p_limit integer default 25, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.view');
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 10000);
  v_like text := case when nullif(btrim(coalesce(p_search, '')), '') is null then null else private.support_like(p_search) end;
  v_assignee uuid;
  v_total bigint;
  v_rows jsonb;
begin
  if p_view is not null and p_view not in ('all', 'unresolved', 'open', 'in_progress', 'waiting', 'urgent', 'unassigned', 'stale', 'mine') then
    raise exception 'invalid_filter' using errcode = 'check_violation';
  end if;
  if p_category is not null and p_category not in ('account_verification', 'task_related', 'campaign_related', 'wallet_account', 'technical', 'other') then
    raise exception 'invalid_filter' using errcode = 'check_violation';
  end if;
  if p_status is not null and p_status not in ('open', 'in_progress', 'waiting_for_user', 'resolved', 'closed') then
    raise exception 'invalid_filter' using errcode = 'check_violation';
  end if;
  if p_priority is not null and p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'invalid_filter' using errcode = 'check_violation';
  end if;
  if p_assignee is not null and p_assignee not in ('unassigned', 'me') and p_assignee !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'invalid_filter' using errcode = 'check_violation';
  end if;
  if p_assignee ~ '^[0-9a-f]{8}-' then v_assignee := p_assignee::uuid; end if;
  with f as (
    select t.* from public.support_tickets t
     where case coalesce(p_view, 'unresolved')
             when 'all' then true
             when 'unresolved' then t.status::text in ('open', 'in_progress', 'waiting_for_user')
             when 'open' then t.status::text = 'open'
             when 'in_progress' then t.status::text = 'in_progress'
             when 'waiting' then t.status::text = 'waiting_for_user'
             when 'urgent' then t.priority = 'urgent' and t.status::text in ('open', 'in_progress', 'waiting_for_user')
             when 'unassigned' then t.assigned_to is null and t.status::text in ('open', 'in_progress', 'waiting_for_user')
             when 'stale' then t.status::text in ('open', 'in_progress', 'waiting_for_user') and t.updated_at < now() - interval '72 hours'
             when 'mine' then t.assigned_to = v_admin and t.status::text in ('open', 'in_progress', 'waiting_for_user')
           end
       and (p_category is null or t.category = p_category)
       and (p_status is null or t.status::text = p_status)
       and (p_priority is null or t.priority = p_priority)
       and (p_assignee is null or (p_assignee = 'unassigned' and t.assigned_to is null) or (p_assignee = 'me' and t.assigned_to = v_admin)
            or (v_assignee is not null and t.assigned_to = v_assignee))
       and (v_like is null or t.subject ilike v_like escape '\' or t.ticket_number::text ilike v_like escape '\' or t.ticket_code ilike v_like escape '\'
            or t.user_id::text ilike v_like escape '\'
            or exists (select 1 from public.profiles p where p.id = t.user_id and p.username ilike v_like escape '\'))
  )
  select (select count(*) from f),
         coalesce((select jsonb_agg(r order by r.rn) from (
            select row_number() over (order by (case f.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end), f.last_message_at desc, f.id) as rn,
                   f.id, f.ticket_number, f.category, f.subject, f.status::text as status, f.priority, f.panel_role::text as panel_role,
                   f.user_id, (select p.username from public.profiles p where p.id = f.user_id) as customer,
                   f.assigned_to, (select p.username from public.profiles p where p.id = f.assigned_to) as assignee,
                   f.created_at, f.updated_at, f.last_message_at, f.last_admin_reply_at, f.last_user_message_at,
                   (f.status::text in ('open', 'in_progress', 'waiting_for_user') and f.updated_at < now() - interval '72 hours') as stale
              from f order by (case f.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end), f.last_message_at desc, f.id
              limit v_limit offset v_offset) r), '[]'::jsonb)
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows, 'limit', v_limit, 'offset', v_offset);
end;
$$;

create or replace function public.admin_support_ticket(p_ticket_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.view');
  v_notes boolean := private.has_admin_permission('support.notes');
  v_audit boolean := private.has_admin_permission('support.audit');
  t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket_id;
  if not found then
    raise exception 'ticket_not_found' using errcode = 'no_data_found';
  end if;
  return jsonb_build_object(
    'ticket', jsonb_build_object('id', t.id, 'ticket_number', t.ticket_number, 'ticket_code', t.ticket_code, 'category', t.category, 'subject', t.subject,
      'description', t.description, 'status', t.status::text, 'priority', t.priority, 'panel_role', t.panel_role::text,
      'customer_id', t.user_id, 'customer', (select p.username from public.profiles p where p.id = t.user_id),
      'assigned_to', t.assigned_to, 'assignee', (select p.username from public.profiles p where p.id = t.assigned_to),
      'created_at', t.created_at, 'updated_at', t.updated_at, 'resolved_at', t.resolved_at, 'closed_at', t.closed_at,
      'reopened_count', t.reopened_count, 'last_admin_reply_at', t.last_admin_reply_at, 'last_user_message_at', t.last_user_message_at),
    'attachments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.original_name, 'mime', a.mime_type, 'size', a.size_bytes) order by a.created_at)
        from public.support_attachments a where a.ticket_id = t.id and a.message_id is null), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'sender', m.sender_type::text,
        'author', (select p.username from public.profiles p where p.id = m.sender_id), 'body', m.body, 'created_at', m.created_at,
        'attachments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.original_name, 'mime', a.mime_type, 'size', a.size_bytes) order by a.created_at)
            from public.support_attachments a where a.message_id = m.id), '[]'::jsonb)) order by m.created_at, m.id)
        from (select * from public.support_messages x where x.ticket_id = t.id order by x.created_at, x.id limit 500) m), '[]'::jsonb),
    'notes', case when v_notes then coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'author', (select p.username from public.profiles p where p.id = n.author_id),
        'body', n.body, 'created_at', n.created_at) order by n.created_at, n.id)
        from (select * from public.support_internal_notes z where z.ticket_id = t.id order by z.created_at, z.id limit 500) n), '[]'::jsonb) else null end,
    'events', coalesce((select jsonb_agg(jsonb_build_object('type', e.event_type, 'by', e.actor_kind,
        'actor', (select p.username from public.profiles p where p.id = e.actor_id), 'visibility', e.visibility,
        'old', e.old_value, 'new', e.new_value, 'created_at', e.created_at) order by e.created_at, e.id)
        from (select * from public.support_ticket_events y where y.ticket_id = t.id and (v_audit or y.visibility = 'public') order by y.created_at, y.id limit 500) e), '[]'::jsonb),
    'permissions', jsonb_build_object('reply', private.has_admin_permission('support.reply'), 'status', private.has_admin_permission('support.manage_status'),
      'assign', private.has_admin_permission('support.assign'), 'priority', private.has_admin_permission('support.priority'),
      'notes', v_notes, 'audit', v_audit, 'reopen', private.has_admin_permission('support.reopen')));
end;
$$;

create or replace function public.admin_support_reply(p_ticket_id uuid, p_idem_key text, p_body text, p_attachments jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.reply');
  t public.support_tickets;
  v_msg uuid;
begin
  if coalesce(p_idem_key, '') !~ '^[A-Za-z0-9_-]{16,64}$' then
    raise exception 'invalid_request' using errcode = 'check_violation';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then
    raise exception 'invalid_message' using errcode = 'check_violation';
  end if;
  t := private.support_lock_any(p_ticket_id);
  select m.id into v_msg from public.support_messages m where m.ticket_id = t.id and m.sender_id = v_admin and m.idempotency_key = p_idem_key;
  if v_msg is not null then
    return jsonb_build_object('message_id', v_msg, 'duplicate', true, 'status', t.status);
  end if;
  if t.status::text in ('closed', 'resolved') then
    raise exception 'ticket_not_replyable' using errcode = 'check_violation';
  end if;
  insert into public.support_messages (ticket_id, sender_id, sender_type, body, idempotency_key)
  values (t.id, v_admin, 'admin', btrim(p_body), p_idem_key) returning id into v_msg;
  perform private.support_log_event(t.id, 'public_reply', 'admin', 'public', null, null, v_msg);
  perform private.support_add_attachments(t.id, v_msg, t.user_id, p_attachments);
  if t.status::text = 'open' then
    perform set_config('al.support_op', 'admin_reply', true);
    update public.support_tickets set status = 'in_progress' where id = t.id;
    perform set_config('al.support_op', '', true);
    perform private.support_log_event(t.id, 'status_changed', 'system', 'public', 'open', 'in_progress', null, jsonb_build_object('reason', 'admin_reply'));
  end if;
  perform private.log_admin_activity('support_reply', 'support_tickets', t.id::text, null, null, jsonb_build_object('message_id', v_msg));
  return jsonb_build_object('message_id', v_msg, 'duplicate', false,
    'status', (select s.status from public.support_tickets s where s.id = t.id));
end;
$$;

create or replace function public.admin_support_add_note(p_ticket_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.notes');
  t public.support_tickets;
  v_id uuid;
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then
    raise exception 'invalid_message' using errcode = 'check_violation';
  end if;
  t := private.support_lock_any(p_ticket_id);
  insert into public.support_internal_notes (ticket_id, author_id, body) values (t.id, v_admin, btrim(p_body)) returning id into v_id;
  perform private.support_log_event(t.id, 'internal_note', 'admin', 'admin');
  perform private.log_admin_activity('support_internal_note', 'support_tickets', t.id::text, null, null, jsonb_build_object('note_id', v_id));
  return jsonb_build_object('note_id', v_id);
end;
$$;

create or replace function public.admin_support_set_status(p_ticket_id uuid, p_status text, p_expected text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.manage_status');
  t public.support_tickets;
begin
  if p_status is null or p_status not in ('in_progress', 'waiting_for_user', 'resolved') then
    raise exception 'invalid_status' using errcode = 'check_violation';
  end if;
  t := private.support_lock_any(p_ticket_id);
  if p_expected is not null and p_expected <> t.status::text then
    raise exception 'ticket_state_changed' using errcode = '40001';
  end if;
  if t.status::text = p_status then
    raise exception 'status_unchanged' using errcode = 'check_violation';
  end if;
  if not private.support_transition_allowed('admin_status', t.status, p_status::public.ticket_status) then
    raise exception 'invalid_ticket_transition' using errcode = 'restrict_violation';
  end if;
  perform set_config('al.support_op', 'admin_status', true);
  update public.support_tickets set status = p_status::public.ticket_status where id = t.id;
  perform set_config('al.support_op', '', true);
  perform private.support_log_event(t.id, 'status_changed', 'admin', 'public', t.status::text, p_status);
  perform private.log_admin_activity('support_status_change', 'support_tickets', t.id::text,
    jsonb_build_object('status', t.status), jsonb_build_object('status', p_status));
  return jsonb_build_object('status', p_status);
end;
$$;

create or replace function public.admin_support_reopen(p_ticket_id uuid, p_expected text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.reopen');
  t public.support_tickets;
begin
  t := private.support_lock_any(p_ticket_id);
  if p_expected is not null and p_expected <> t.status::text then
    raise exception 'ticket_state_changed' using errcode = '40001';
  end if;
  if not private.support_transition_allowed('admin_reopen', t.status, 'in_progress') then
    raise exception 'invalid_ticket_transition' using errcode = 'restrict_violation';
  end if;
  perform set_config('al.support_op', 'admin_reopen', true);
  update public.support_tickets set status = 'in_progress', reopened_count = reopened_count + 1 where id = t.id;
  perform set_config('al.support_op', '', true);
  perform private.support_log_event(t.id, 'reopened', 'admin', 'public', t.status::text, 'in_progress');
  perform private.log_admin_activity('support_reopen', 'support_tickets', t.id::text,
    jsonb_build_object('status', t.status), jsonb_build_object('status', 'in_progress'));
  return jsonb_build_object('status', 'in_progress');
end;
$$;

create or replace function public.admin_support_set_priority(p_ticket_id uuid, p_priority text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.priority');
  t public.support_tickets;
begin
  if p_priority is null or p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'invalid_priority' using errcode = 'check_violation';
  end if;
  t := private.support_lock_any(p_ticket_id);
  if t.priority = p_priority then
    raise exception 'priority_unchanged' using errcode = 'check_violation';
  end if;
  update public.support_tickets set priority = p_priority where id = t.id;
  perform private.support_log_event(t.id, 'priority_changed', 'admin', 'admin', t.priority, p_priority);
  perform private.log_admin_activity('support_priority_change', 'support_tickets', t.id::text,
    jsonb_build_object('priority', t.priority), jsonb_build_object('priority', p_priority));
  return jsonb_build_object('priority', p_priority);
end;
$$;

create or replace function public.admin_support_assign(p_ticket_id uuid, p_assignee uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.assign');
  t public.support_tickets;
begin
  t := private.support_lock_any(p_ticket_id);
  if p_assignee is not null and not (
       exists (select 1 from public.admin_user_roles aur where aur.user_id = p_assignee)
       and private.support_user_can(p_assignee, 'support.view')
       and private.is_account_active(p_assignee)) then
    raise exception 'invalid_assignee' using errcode = 'check_violation';
  end if;
  if t.assigned_to is not distinct from p_assignee then
    raise exception 'assignment_unchanged' using errcode = 'check_violation';
  end if;
  update public.support_tickets set assigned_to = p_assignee where id = t.id;
  perform private.support_log_event(t.id, 'assigned', 'admin', 'admin', t.assigned_to::text, p_assignee::text);
  perform private.log_admin_activity('support_assign', 'support_tickets', t.id::text,
    jsonb_build_object('assigned_to', t.assigned_to), jsonb_build_object('assigned_to', p_assignee));
  return jsonb_build_object('assigned_to', p_assignee);
end;
$$;

create or replace function public.admin_support_assignees()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('support.assign');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.user_id, 'name', coalesce(a.username, left(a.user_id::text, 8))) order by a.username nulls last, a.user_id)
    from (select distinct aur.user_id, p.username from public.admin_user_roles aur join public.profiles p on p.id = aur.user_id
           where p.account_status = 'active' and private.support_user_can(aur.user_id, 'support.view')) a), '[]'::jsonb);
end;
$$;


-- Purpose comments (every SECURITY DEFINER function in public is documented).
comment on function public.support_create_ticket(uuid, text, public.app_role, text, text, text, jsonb) is 'Owner: creates a ticket (idempotent, rate limited, session identity).';
comment on function public.support_reply(uuid, text, text, jsonb) is 'Owner: appends a public reply (idempotent).';
comment on function public.support_close_ticket(uuid) is 'Owner: closes their own ticket (cannot reopen).';
comment on function public.support_my_tickets(text, text, text, text, integer, integer) is 'Owner: paged list of own tickets with filters.';
comment on function public.support_my_ticket(uuid) is 'Owner: one own ticket with public conversation and safe history.';
comment on function public.support_attachment_access(uuid, uuid) is 'Download route check: owner or support.view; ticket-attachment match.';
comment on function public.admin_support_list(text, text, text, text, text, text, integer, integer) is 'Admin: paged, filtered ticket list (support.view).';
comment on function public.admin_support_ticket(uuid) is 'Admin: ticket detail; notes need support.notes, full audit needs support.audit.';
comment on function public.admin_support_reply(uuid, text, text, jsonb) is 'Admin: public reply (support.reply); never closes.';
comment on function public.admin_support_add_note(uuid, text) is 'Admin: append-only internal note (support.notes).';
comment on function public.admin_support_set_status(uuid, text, text) is 'Admin: In Progress / Waiting for User / Resolved (support.manage_status).';
comment on function public.admin_support_reopen(uuid, text) is 'Admin: reopen Resolved/Closed into In Progress (support.reopen).';
comment on function public.admin_support_set_priority(uuid, text) is 'Admin: change priority (support.priority).';
comment on function public.admin_support_assign(uuid, uuid) is 'Admin: assign to a valid admin or unassign (support.assign).';
comment on function public.admin_support_assignees() is 'Admin: assignable admins (support.assign).';

-- -----------------------------------------------------------------------------
-- 8. Privileges: nothing in `private` is callable by API roles; public functions are authenticated-only.
-- -----------------------------------------------------------------------------
revoke all on function
  private.support_transition_allowed(text, public.ticket_status, public.ticket_status),
  private.support_log_event(uuid, text, text, text, text, text, uuid, jsonb),
  private.support_user_can(uuid, text),
  private.support_add_attachments(uuid, uuid, uuid, jsonb),
  private.support_lock_own(uuid), private.support_lock_any(uuid), private.support_like(text)
  from public, anon, authenticated;

revoke all on function
  public.support_create_ticket(uuid, text, public.app_role, text, text, text, jsonb),
  public.support_reply(uuid, text, text, jsonb),
  public.support_close_ticket(uuid),
  public.support_my_tickets(text, text, text, text, integer, integer),
  public.support_my_ticket(uuid),
  public.support_attachment_access(uuid, uuid),
  public.admin_support_list(text, text, text, text, text, text, integer, integer),
  public.admin_support_ticket(uuid),
  public.admin_support_reply(uuid, text, text, jsonb),
  public.admin_support_add_note(uuid, text),
  public.admin_support_set_status(uuid, text, text),
  public.admin_support_reopen(uuid, text),
  public.admin_support_set_priority(uuid, text),
  public.admin_support_assign(uuid, uuid),
  public.admin_support_assignees()
  from public, anon, authenticated;

grant execute on function
  public.support_create_ticket(uuid, text, public.app_role, text, text, text, jsonb),
  public.support_reply(uuid, text, text, jsonb),
  public.support_close_ticket(uuid),
  public.support_my_tickets(text, text, text, text, integer, integer),
  public.support_my_ticket(uuid),
  public.support_attachment_access(uuid, uuid),
  public.admin_support_list(text, text, text, text, text, text, integer, integer),
  public.admin_support_ticket(uuid),
  public.admin_support_reply(uuid, text, text, jsonb),
  public.admin_support_add_note(uuid, text),
  public.admin_support_set_status(uuid, text, text),
  public.admin_support_reopen(uuid, text),
  public.admin_support_set_priority(uuid, text),
  public.admin_support_assign(uuid, uuid),
  public.admin_support_assignees()
  to authenticated;
