-- =============================================================================
-- AL Task - Phase 07 ROLLBACK (support tickets / help desk). NOT executed by any script: review it, test it on a scratch copy, run it yourself.
-- Never run against Production without a verified backup. The Phase02 support tables remain RLS-enabled and direct API access stays revoked; Phase07 RPCs are not restored by this rollback.
-- DATA CONSEQUENCES (read first):
--   * support_internal_notes, support_attachments and support_ticket_events are DROPPED with all rows (export them first if you need them).
--   * The new ticket columns are dropped: category, description, priority, assignment and ticket numbers are lost.
--   * Statuses are mapped back to the Phase 02 values: in_progress / waiting_for_user -> 'answered'; resolved -> 'closed'.
--   * The enum values added by 20261201120000 stay (PostgreSQL cannot drop enum values); they are unused afterwards.
--   * Attachment objects in the private bucket are NOT deleted by SQL. Remove them with the Storage UI/API if required.
--   * The eight support.* permission rows added by Phase 07 are removed (support.view / support.reply stay).
-- =============================================================================
begin;

-- 1. functions first (they reference the new tables)
drop function if exists public.support_create_ticket(uuid, text, public.app_role, text, text, text, jsonb);
drop function if exists public.support_reply(uuid, text, text, jsonb);
drop function if exists public.support_close_ticket(uuid);
drop function if exists public.support_my_tickets(text, text, text, text, integer, integer);
drop function if exists public.support_my_ticket(uuid);
drop function if exists public.support_attachment_access(uuid, uuid);
drop function if exists public.admin_support_list(text, text, text, text, text, text, integer, integer);
drop function if exists public.admin_support_ticket(uuid);
drop function if exists public.admin_support_reply(uuid, text, text, jsonb);
drop function if exists public.admin_support_add_note(uuid, text);
drop function if exists public.admin_support_set_status(uuid, text, text);
drop function if exists public.admin_support_reopen(uuid, text);
drop function if exists public.admin_support_set_priority(uuid, text);
drop function if exists public.admin_support_assign(uuid, uuid);
drop function if exists public.admin_support_assignees();
drop function if exists private.support_log_event(uuid, text, text, text, text, text, uuid, jsonb);
drop function if exists private.support_add_attachments(uuid, uuid, uuid, jsonb);
drop function if exists private.support_lock_own(uuid);
drop function if exists private.support_lock_any(uuid);
drop function if exists private.support_user_can(uuid, text);
drop function if exists private.support_like(text);

-- 2. new tables
drop table if exists public.support_ticket_events;
drop table if exists public.support_attachments;
drop table if exists public.support_internal_notes;

-- 3. statuses back to Phase 02 values (the guard trigger is replaced below, so disable it for this data step)
alter table public.support_tickets disable trigger user;
update public.support_tickets set status = 'answered' where status::text in ('in_progress', 'waiting_for_user');
update public.support_tickets set status = 'closed', closed_at = coalesce(closed_at, resolved_at, now()) where status::text = 'resolved';
alter table public.support_tickets enable trigger user;
alter table public.support_tickets drop constraint if exists st7_status;

-- 4. ticket and message columns
alter table public.support_tickets
  drop constraint if exists st7_number_key, drop constraint if exists st7_category, drop constraint if exists st7_priority,
  drop constraint if exists st7_description_length, drop constraint if exists st7_create_key_format;
drop index if exists public.st7_create_key_idx, public.st7_category_idx, public.st7_priority_idx, public.st7_assignee_idx, public.st7_updated_idx, public.st7_created_idx, public.st7_unresolved_idx;
alter table public.support_tickets
  drop column if exists ticket_number, drop column if exists category, drop column if exists description, drop column if exists priority,
  drop column if exists assigned_to, drop column if exists resolved_at, drop column if exists create_key,
  drop column if exists last_user_message_at, drop column if exists last_admin_reply_at, drop column if exists reopened_count;
drop sequence if exists public.support_ticket_number_seq;
drop index if exists public.sm7_idem_idx;
alter table public.support_messages drop constraint if exists sm7_key_format;
alter table public.support_messages drop column if exists idempotency_key;
alter table public.support_messages alter column created_at set default now();

-- 5. Phase 02 trigger functions (verbatim from 20261105120700)
create or replace function private.guard_support_ticket()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.ticket_code, new.user_id, new.panel_role, new.subject, new.created_at)
     is distinct from (old.id, old.ticket_code, old.user_id, old.panel_role, old.subject, old.created_at) then
    raise exception 'The original support ticket cannot be modified' using errcode = 'restrict_violation';
  end if;
  if old.status = 'closed' and new.status <> 'closed' then
    raise exception 'A closed ticket cannot be reopened' using errcode = 'restrict_violation';
  end if;
  if new.status = 'closed' and old.status <> 'closed' then
    new.closed_at := now();
    new.closed_by := (select auth.uid());
  end if;
  return new;
end;
$$;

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
  if v_status = 'closed' then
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
         status = case when new.sender_type = 'admin' then 'answered'::public.ticket_status else 'open'::public.ticket_status end
   where t.id = new.ticket_id;
  if new.sender_type = 'admin' then
    perform private.create_notification(v_owner, 'support_reply', 'New reply to your support ticket',
      'Support has replied to ticket ' || v_code || '.', 'support_ticket', new.ticket_id);
  end if;
  return new;
end;
$$;

-- 6. A3-compatible fail-closed support boundary.
-- Do not restore legacy browser INSERT/UPDATE access during rollback.
alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
revoke all on table public.support_tickets, public.support_messages from public, anon, authenticated, service_role;
drop policy if exists st_select_own on public.support_tickets;
drop policy if exists st_select_admin on public.support_tickets;
drop policy if exists st_insert_own on public.support_tickets;
drop policy if exists st_close_own on public.support_tickets;
drop policy if exists st_update_admin on public.support_tickets;
drop policy if exists sm_select_own on public.support_messages;
drop policy if exists sm_select_admin on public.support_messages;
drop policy if exists sm_insert_user on public.support_messages;
drop policy if exists sm_insert_admin on public.support_messages;

-- -----------------------------------------------------------------------------
-- 9. Notifications, announcements, guides, rules, settings, achievements

-- 7. permissions added by Phase 07
delete from public.admin_role_permissions where permission_id in (select id from public.admin_permissions where code in ('support.manage_status', 'support.assign', 'support.priority', 'support.notes', 'support.audit', 'support.reopen'));
delete from public.admin_permissions where code in ('support.manage_status', 'support.assign', 'support.priority', 'support.notes', 'support.audit', 'support.reopen');

-- 8. storage policies of the support bucket (the bucket and its objects are left for you to remove deliberately)
do $$ begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists al_support_read_own on storage.objects;
    drop policy if exists al_support_read_admin on storage.objects;
  end if;
end $$;

commit;
