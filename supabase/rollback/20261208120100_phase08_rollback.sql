-- =============================================================================
-- Phase 08 ROLLBACK — notifications & announcements.
--
-- Removes ONLY Phase 08 objects and restores the Phase 02 / Phase 07 definitions it replaced.
-- DESTRUCTIVE: deletes announcement delivery history, groups, preferences and the Phase 08 audit events.
-- Notifications and announcements themselves are kept. Take a backup first.
-- NOT applied automatically by anything; run it by hand against the intended database only.
-- The enum values added in 20261208120000 stay (PostgreSQL cannot drop enum values); they are harmless.
-- =============================================================================
begin;

-- 1. scheduler + admin + user RPCs
drop function if exists public.service_process_announcements(integer, integer);
drop function if exists public.my_active_announcements(integer);
drop function if exists public.admin_group_members(uuid, integer, integer);
drop function if exists public.admin_group_list();
drop function if exists public.admin_group_remove_member(uuid, uuid);
drop function if exists public.admin_group_add_members(uuid, text[]);
drop function if exists public.admin_group_archive(uuid);
drop function if exists public.admin_group_save(uuid, text, text);
drop function if exists public.admin_announcement_get(uuid);
drop function if exists public.admin_announcement_list(text, text, text, integer, integer);
drop function if exists public.admin_announcement_audience_preview(boolean, boolean, boolean, uuid[]);
drop function if exists public.admin_announcement_retry_failed(uuid);
drop function if exists public.admin_announcement_archive(uuid);
drop function if exists public.admin_announcement_expire(uuid);
drop function if exists public.admin_announcement_process(uuid);
drop function if exists public.admin_announcement_publish(uuid);
drop function if exists public.admin_announcement_unschedule(uuid);
drop function if exists public.admin_announcement_schedule(uuid, timestamptz);
drop function if exists public.admin_announcement_save(uuid, text, text, boolean, boolean, boolean, boolean, uuid[], timestamptz, timestamptz, integer);
drop function if exists public.my_set_notification_preferences(jsonb);
drop function if exists public.my_notification_preferences();
drop function if exists public.my_notifications_mark_all_read(text);
drop function if exists public.my_notification_set_read(uuid, boolean);
drop function if exists public.my_notification_unread_count();
drop function if exists public.my_notifications_list(text, text, integer, integer);

-- 2. event triggers
drop trigger if exists auth_users_security_notify on auth.users;
drop trigger if exists campaigns_notify_status on public.campaigns;
drop trigger if exists task_submissions_notify on public.task_submissions;
drop function if exists private.notify_auth_security_event();
drop function if exists private.notify_campaign_status();
drop function if exists private.notify_task_submitted();

-- 3. restore the Phase 07 support trigger function and the Phase 02 notification writer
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

create or replace function private.create_notification(
  p_user_id uuid,
  p_type public.notification_type,
  p_title text,
  p_message text,
  p_related_entity_type text default null,
  p_related_entity_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.notifications (user_id, notification_type, title, message, related_entity_type, related_entity_id)
  values (p_user_id, p_type, p_title, p_message, p_related_entity_type, p_related_entity_id)
  returning id into v_id;
  return v_id;
end;
$$;

comment on function private.create_notification(uuid, public.notification_type, text, text, text, uuid) is
  'SECURITY DEFINER notification writer. Execute revoked from all API roles; called by other privileged functions and triggers.';

-- 4. announcements: drop Phase 08 policies/triggers/objects, restore Phase 02 policies and grants
drop policy if exists a_select on public.announcements;
drop trigger if exists a_guard on public.announcements;
drop table if exists public.announcement_events;
drop table if exists public.announcement_deliveries;
drop table if exists public.announcement_target_groups;
drop table if exists public.notification_user_group_members;
drop table if exists public.notification_user_groups;
drop function if exists private.announcement_process_batch(uuid, integer);
drop function if exists private.announcement_counts(uuid);
drop function if exists private.announcement_begin_publish(uuid, uuid, text);
drop function if exists private.announcement_validate(public.announcements);
drop function if exists private.announcement_clean_text(text);
drop function if exists private.announcement_audience_ids(public.announcements, uuid, integer);
drop function if exists private.announcement_log(uuid, uuid, text, text, text, jsonb);
drop function if exists private.announcement_visible_to(uuid, uuid);
drop function if exists private.announcements_guard();
drop function if exists private.announcement_transition_ok(text, text);

drop index if exists public.a_status_idx;
drop index if exists public.a_due_idx;
alter table public.announcements
  drop constraint if exists a_status_valid,
  drop constraint if exists a_scheduled_has_time,
  drop constraint if exists a_expiry_after_schedule,
  drop constraint if exists a_text_length,
  drop column if exists status,
  drop column if exists scheduled_for,
  drop column if exists target_all,
  drop column if exists target_workers,
  drop column if exists target_advertisers,
  drop column if exists published_by,
  drop column if exists updated_by,
  drop column if exists snapshot_started_at,
  drop column if exists snapshot_cursor,
  drop column if exists snapshot_done,
  drop column if exists expired_at,
  drop column if exists revision,
  drop column if exists legacy;

grant select, insert, update, delete on public.announcements to authenticated;
create policy a_select on public.announcements
  for select to authenticated
  using (
    (
      is_published and published_at <= now() and (expires_at is null or expires_at > now())
      and (audience = 'all' or exists (
        select 1 from public.user_roles ur
         where ur.user_id = (select auth.uid()) and ur.role::text = audience::text))
    )
    or (select private.has_any_admin_permission(array['announcements.view', 'announcements.manage']))
  );
create policy a_insert on public.announcements
  for insert to authenticated with check ((select private.has_admin_permission('announcements.manage')));
create policy a_update on public.announcements
  for update to authenticated
  using ((select private.has_admin_permission('announcements.manage')))
  with check ((select private.has_admin_permission('announcements.manage')));
create policy a_delete on public.announcements
  for delete to authenticated using ((select private.has_admin_permission('announcements.manage')));

-- 5. permissions added by Phase 08
delete from public.admin_role_permissions where permission_id in (select id from public.admin_permissions where code in
  ('announcements.create','announcements.edit','announcements.publish','announcements.schedule','announcements.expire','announcements.groups','announcements.delivery','announcements.retry','announcements.audit'));
delete from public.admin_permissions where code in
  ('announcements.create','announcements.edit','announcements.publish','announcements.schedule','announcements.expire','announcements.groups','announcements.delivery','announcements.retry','announcements.audit');

-- 6. notifications: restore Phase 02 shape
drop trigger if exists n_guard_update on public.notifications;
drop function if exists private.notifications_guard_update();
drop index if exists public.n_idempotency_key;
drop index if exists public.n_user_cat_created_idx;
drop index if exists public.n_user_cat_unread_idx;
alter table public.notifications
  drop constraint if exists n_destination_safe,
  drop constraint if exists n_metadata_object,
  drop constraint if exists n_text_length,
  drop constraint if exists n_key_length,
  drop column if exists category,
  drop column if exists idempotency_key,
  drop column if exists destination,
  drop column if exists metadata,
  drop column if exists expires_at;
drop function if exists private.deliver_notification(uuid, text, text, text, text, uuid, text, jsonb, text, text, boolean);
drop function if exists private.notification_destination(text, text, uuid);
drop function if exists private.notification_enabled(uuid, text);
drop function if exists private.notification_category_for(text, text, uuid);
drop function if exists private.require_user();
drop table if exists public.notification_preferences;
drop table if exists public.notification_categories;

grant select, insert on public.notifications to authenticated;
grant update (is_read, read_at) on public.notifications to authenticated;
create policy n_insert_admin on public.notifications
  for insert to authenticated with check ((select private.has_admin_permission('notifications.manage')));

commit;
