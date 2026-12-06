-- =============================================================================
-- AL Task Phase 08 - step 2 of 3: Notification & Announcement system
-- Extends the Phase 02 tables (notifications, announcements) instead of creating a parallel system.
--   * one trusted delivery function (preferences + idempotency + category + safe destination)
--   * private.create_notification(...) keeps its signature, so every existing event source (verification, task review,
--     deposits, withdrawals, Pro campaigns, support) now gets preferences, idempotency and a destination automatically
--   * new event triggers: task submitted (advertiser), campaign status, password / e-mail change
--   * announcements: draft -> scheduled -> publishing -> published -> expired (+ archived), audience snapshot, groups,
--     bounded batch delivery, delivery tracking, append-only audit
-- Browsers never write these tables directly: everything goes through SECURITY DEFINER functions (search_path = '').
-- Never executed against Production by anyone but the owner.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Categories (loaded from the database by the preferences page)
-- -----------------------------------------------------------------------------
create table public.notification_categories (
  code             text primary key,
  label            text not null,
  description      text not null,
  default_enabled  boolean not null default true,
  sort_order       integer not null default 100,
  constraint nc_code_format check (code ~ '^[a-z_]{3,40}$')
);
insert into public.notification_categories (code, label, description, default_enabled, sort_order) values
  ('account_verification', 'Account verification', 'Results and status changes of your network account verification.', true, 10),
  ('task_updates',         'Task updates',         'Task approvals and rejections for your work, and new submissions on your campaigns.', true, 20),
  ('campaign_updates',     'Campaign updates',     'Status changes of your campaigns (completed, cancelled, removed).', true, 30),
  ('pro_campaign_updates', 'Pro campaign updates', 'Review decisions and status changes of your Pro campaigns.', true, 40),
  ('support_updates',      'Support updates',      'Replies from AL Task support to your tickets.', true, 50),
  ('account_security',     'Account security',     'Password or e-mail changes and account restrictions. Turning this off means you may miss warnings about your account.', true, 60),
  ('wallet_updates',       'Wallet updates',       'Deposit and withdrawal decisions.', true, 70),
  ('announcements',        'Announcements',        'Messages from the AL Task team to all users or to selected groups.', true, 80);
alter table public.notification_categories enable row level security;
create policy nc_select on public.notification_categories for select to authenticated using (true);
revoke all on public.notification_categories from public, anon, authenticated;
grant select on public.notification_categories to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. notifications: category, idempotency key, safe destination, metadata
-- -----------------------------------------------------------------------------
alter table public.notifications
  add column category         text references public.notification_categories (code),
  add column idempotency_key  text,
  add column destination      text,
  add column metadata         jsonb not null default '{}'::jsonb,
  add column expires_at       timestamptz;

create or replace function private.notification_category_for(p_type text, p_entity_type text, p_entity_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return case p_type
    when 'account_verification_result' then 'account_verification'
    when 'task_approved'    then 'task_updates'
    when 'task_rejected'    then 'task_updates'
    when 'task_submitted'   then 'task_updates'
    when 'campaign_status'  then case
        when p_entity_type = 'pro_campaign_request' then 'pro_campaign_updates'
        when p_entity_type = 'campaign' and exists (select 1 from public.campaigns c where c.id = p_entity_id and c.campaign_type = 'pro') then 'pro_campaign_updates'
        else 'campaign_updates' end
    when 'support_reply'    then 'support_updates'
    when 'account_restriction' then 'account_security'
    when 'security_event'   then 'account_security'
    when 'withdrawal_status' then 'wallet_updates'
    when 'add_funds_status' then 'wallet_updates'
    when 'announcement'     then 'announcements'
    else 'account_security' end;
end;
$$;

update public.notifications n
   set category = private.notification_category_for(n.notification_type::text, n.related_entity_type, n.related_entity_id)
 where n.category is null;
alter table public.notifications alter column category set not null;

alter table public.notifications
  add constraint n_destination_safe check (
    destination is null or (
      char_length(destination) <= 300
      and destination ~ '^/(worker|advertiser|account)(/[A-Za-z0-9._~-]+)*(\?[A-Za-z0-9=&_.~%-]*)?$'
      and destination !~ '(^|/)\.\.?(/|\?|$)')),
  add constraint n_metadata_object check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 2048),
  add constraint n_text_length check (char_length(title) <= 200 and char_length(message) <= 2000),
  add constraint n_key_length check (idempotency_key is null or char_length(idempotency_key) between 1 and 200);

create unique index n_idempotency_key on public.notifications (user_id, idempotency_key) where idempotency_key is not null;
create index n_user_cat_created_idx on public.notifications (user_id, category, created_at desc);
create index n_user_cat_unread_idx on public.notifications (user_id, category) where not is_read;

-- Defence in depth: only the read state can change, unless a Phase 08 SECURITY DEFINER function sets the internal flag.
create or replace function private.notifications_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('al.notif_internal', true), '') = '1' then
    return new;
  end if;
  if (new.id, new.user_id, new.notification_type, new.category, new.title, new.message, new.destination, new.metadata,
      new.related_entity_type, new.related_entity_id, new.idempotency_key, new.created_at, new.expires_at)
     is distinct from
     (old.id, old.user_id, old.notification_type, old.category, old.title, old.message, old.destination, old.metadata,
      old.related_entity_type, old.related_entity_id, old.idempotency_key, old.created_at, old.expires_at) then
    raise exception 'notification_immutable' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger n_guard_update before update on public.notifications for each row execute function private.notifications_guard_update();

-- Users and admins can no longer insert notifications directly (they only come from trusted functions).
drop policy if exists n_insert_admin on public.notifications;
revoke insert on public.notifications from authenticated;

-- -----------------------------------------------------------------------------
-- 3. Preferences
-- -----------------------------------------------------------------------------
create table public.notification_preferences (
  user_id        uuid not null references public.profiles (id) on delete cascade,
  category_code  text not null references public.notification_categories (code),
  enabled        boolean not null,
  updated_at     timestamptz not null default now(),
  primary key (user_id, category_code)
);
alter table public.notification_preferences enable row level security;
create policy np_select_own on public.notification_preferences for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.notification_preferences from public, anon, authenticated;
grant select on public.notification_preferences to authenticated, service_role;

create or replace function private.notification_enabled(p_user uuid, p_category text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.enabled from public.notification_preferences p where p.user_id = p_user and p.category_code = p_category),
    (select c.default_enabled from public.notification_categories c where c.code = p_category),
    true);
$$;

-- -----------------------------------------------------------------------------
-- 4. The trusted delivery function + safe destination mapping
-- -----------------------------------------------------------------------------
create or replace function private.notification_destination(p_type text, p_entity_type text, p_entity_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_role text;
begin
  if p_entity_type = 'support_ticket' and p_entity_id is not null then
    select t.panel_role::text into v_role from public.support_tickets t where t.id = p_entity_id;
    return case when v_role in ('worker', 'advertiser') then '/' || v_role || '/support/' || p_entity_id::text else '/account/notifications' end;
  end if;
  return case
    when p_entity_type = 'user_network_account' then '/worker/accounts'
    when p_entity_type = 'task_submission'      then '/worker/my-tasks'
    when p_entity_type = 'campaign' and p_entity_id is not null then '/advertiser/campaigns/' || p_entity_id::text
    when p_entity_type = 'pro_campaign_request' then '/advertiser/pro'
    when p_entity_type = 'deposit_request'      then '/advertiser/add-funds'
    when p_entity_type = 'withdrawal_request'   then '/worker/withdraw'
    when p_entity_type = 'profile'              then '/account'
    when p_entity_type = 'announcement'         then '/account/notifications'
    else null end;
end;
$$;

create or replace function private.deliver_notification(
  p_user uuid, p_type text, p_title text, p_message text,
  p_entity_type text default null, p_entity_id uuid default null,
  p_key text default null, p_metadata jsonb default '{}'::jsonb,
  p_destination text default null, p_category text default null, p_force boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cat  text := coalesce(p_category, private.notification_category_for(p_type, p_entity_type, p_entity_id));
  v_dest text := coalesce(p_destination, private.notification_destination(p_type, p_entity_type, p_entity_id));
  v_id   uuid;
begin
  if p_user is null then return null; end if;
  if not exists (select 1 from public.notification_categories c where c.code = v_cat) then
    raise exception 'invalid_notification_category' using errcode = 'check_violation';
  end if;
  if not p_force and not private.notification_enabled(p_user, v_cat) then
    return null;                                  -- the user switched this category off
  end if;
  insert into public.notifications (user_id, notification_type, category, title, message, related_entity_type, related_entity_id,
                                    destination, metadata, idempotency_key)
  values (p_user, p_type::public.notification_type, v_cat, left(btrim(p_title), 200), left(btrim(p_message), 2000), p_entity_type, p_entity_id,
          v_dest, coalesce(p_metadata, '{}'::jsonb), p_key)
  on conflict (user_id, idempotency_key) where idempotency_key is not null do nothing
  returning id into v_id;
  return v_id;                                    -- null = duplicate event (already delivered) or switched off
end;
$$;

-- Legacy writer used by every Phase 02-07 event source. Same signature; now preference-aware, idempotent and never able to
-- break the business transaction that calls it (a failure is logged as a WARNING and the notification is skipped).
create or replace function private.create_notification(
  p_user_id uuid, p_type public.notification_type, p_title text, p_message text,
  p_related_entity_type text default null, p_related_entity_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_msg text := p_message;
  v_key text;
begin
  -- A verification rejection may carry a free-text reviewer note in older functions: never show it to the user.
  if p_type = 'account_verification_result' and v_msg like 'Our team could not verify your network account.%' then
    v_msg := 'Our team could not verify your network account. You can submit a replacement account.';
  end if;
  v_key := p_type::text || ':' || coalesce(p_related_entity_type, '') || ':' || coalesce(p_related_entity_id::text, '') || ':' || md5(p_title);
  if p_type = 'account_restriction' then
    v_key := v_key || ':' || txid_current()::text;       -- restrict / lift / restrict again are separate events
  end if;
  begin
    return private.deliver_notification(p_user_id, p_type::text, p_title, v_msg, p_related_entity_type, p_related_entity_id, v_key);
  exception when others then
    raise warning 'notification skipped (%)', sqlstate;
    return null;
  end;
end;
$$;
comment on function private.create_notification(uuid, public.notification_type, text, text, text, uuid) is
  'SECURITY DEFINER notification writer (Phase 08: preference-aware, idempotent, category + destination). Execute revoked from all API roles.';
revoke all on function private.create_notification(uuid, public.notification_type, text, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.deliver_notification(uuid, text, text, text, text, uuid, text, jsonb, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.notification_destination(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.notification_category_for(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.notification_enabled(uuid, text) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. New event sources
-- -----------------------------------------------------------------------------
-- 5a. Phase 07 support reply: key = the message id (every public admin reply notifies once; internal notes live in another table).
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
    begin
      perform private.deliver_notification(v_owner, 'support_reply', 'New reply to your support ticket',
        'Support has replied to ticket ' || v_code || '.', 'support_ticket', new.ticket_id, 'support_reply:' || new.id::text);
    exception when others then
      raise warning 'notification skipped (%)', sqlstate;
    end;
  end if;
  return new;
end;
$$;

-- 5b. Task submitted -> the campaign owner. Unread submissions of one campaign are coalesced into one notification (count in metadata).
create or replace function private.notify_task_submitted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_adv uuid; v_code text; v_id uuid; v_n integer;
begin
  select c.advertiser_id, c.campaign_code into v_adv, v_code from public.campaigns c where c.id = new.campaign_id;
  if v_adv is null or not private.notification_enabled(v_adv, 'task_updates') then return new; end if;
  begin
    perform pg_advisory_xact_lock(hashtextextended('task_submitted:' || v_adv::text || new.campaign_id::text, 0));
    perform set_config('al.notif_internal', '1', true);
    update public.notifications n
       set metadata = jsonb_set(n.metadata, '{count}', to_jsonb(coalesce((n.metadata ->> 'count')::integer, 1) + 1)),
           message = (coalesce((n.metadata ->> 'count')::integer, 1) + 1)::text || ' new submissions on campaign ' || v_code || '.',
           created_at = now()
     where n.user_id = v_adv and n.notification_type = 'task_submitted' and n.related_entity_id = new.campaign_id and not n.is_read
    returning n.id into v_id;
    perform set_config('al.notif_internal', '', true);
    if v_id is null then
      perform private.deliver_notification(v_adv, 'task_submitted', 'New task submission',
        'A worker submitted a task on campaign ' || v_code || '.', 'campaign', new.campaign_id,
        'task_submitted:' || new.id::text, jsonb_build_object('count', 1, 'campaign_code', v_code));
    end if;
  exception when others then
    perform set_config('al.notif_internal', '', true);
    raise warning 'notification skipped (%)', sqlstate;
  end;
  return new;
end;
$$;
create trigger task_submissions_notify after insert on public.task_submissions for each row execute function private.notify_task_submitted();

-- 5c. Campaign status changed (not for the owner's own action, only for real changes).
create or replace function private.notify_campaign_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_title text; v_msg text;
begin
  if new.status is not distinct from old.status then return new; end if;
  if (select auth.uid()) is not distinct from new.advertiser_id then return new; end if;   -- the owner just did it
  v_title := case new.status when 'completed' then 'Campaign completed'
                             when 'cancelled' then 'Campaign cancelled'
                             when 'removed_multiple_reports' then 'Campaign removed'
                             else 'Campaign status changed' end;
  v_msg := case new.status when 'completed' then 'Your campaign ' || new.campaign_code || ' reached its quantity and is completed.'
                           when 'cancelled' then 'Your campaign ' || new.campaign_code || ' was cancelled by AL Task. Contact support for details.'
                           when 'removed_multiple_reports' then 'Your campaign ' || new.campaign_code || ' was removed after multiple task issue reports.'
                           else 'The status of campaign ' || new.campaign_code || ' changed.' end;
  begin
    perform private.deliver_notification(new.advertiser_id, 'campaign_status', v_title, v_msg, 'campaign', new.id,
      'campaign_status:' || new.id::text || ':' || new.status::text, jsonb_build_object('status', new.status::text, 'campaign_code', new.campaign_code),
      null, case when new.campaign_type = 'pro' then 'pro_campaign_updates' else 'campaign_updates' end);
  exception when others then
    raise warning 'notification skipped (%)', sqlstate;
  end;
  return new;
end;
$$;
create trigger campaigns_notify_status after update of status on public.campaigns for each row execute function private.notify_campaign_status();

-- 5d. Account security: password / e-mail change detected on auth.users (never stores or shows the values).
create or replace function private.notify_auth_security_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles p where p.id = new.id) then return new; end if;
  begin
    if new.encrypted_password is distinct from old.encrypted_password and old.encrypted_password is not null then
      perform private.deliver_notification(new.id, 'security_event', 'Your password was changed',
        'The password of your AL Task account was changed. If this was not you, reset your password and contact support.',
        'profile', new.id, 'security:password:' || txid_current()::text);
    end if;
    if new.email is distinct from old.email and old.email is not null then
      perform private.deliver_notification(new.id, 'security_event', 'Your e-mail address was changed',
        'The e-mail address of your AL Task account was changed. If this was not you, contact support immediately.',
        'profile', new.id, 'security:email:' || txid_current()::text);
    end if;
  exception when others then
    raise warning 'notification skipped (%)', sqlstate;
  end;
  return new;
end;
$$;
create trigger auth_users_security_notify
  after update of encrypted_password, email on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password or old.email is distinct from new.email)
  execute function private.notify_auth_security_event();
revoke all on function private.notify_task_submitted(), private.notify_campaign_status(), private.notify_auth_security_event(), private.notifications_guard_update() from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. User-facing RPCs (identity = auth.uid(); nothing else is trusted)
-- -----------------------------------------------------------------------------
create or replace function private.require_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare v uuid := (select auth.uid());
begin
  if v is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  return v;
end;
$$;
revoke all on function private.require_user() from public, anon, authenticated, service_role;

create or replace function public.my_notifications_list(p_filter text default 'all', p_category text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_user();
  v_items jsonb; v_total integer; v_unread integer;
begin
  if p_filter is null or p_filter not in ('all', 'unread') then raise exception 'invalid_filter' using errcode = 'check_violation'; end if;
  if p_category is not null and not exists (select 1 from public.notification_categories c where c.code = p_category) then raise exception 'invalid_category' using errcode = 'check_violation'; end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 100000 then raise exception 'invalid_page' using errcode = 'check_violation'; end if;
  select count(*) into v_total from public.notifications n
   where n.user_id = v_uid and (n.expires_at is null or n.expires_at > now()) and (p_filter = 'all' or not n.is_read) and (p_category is null or n.category = p_category);
  select count(*) into v_unread from public.notifications n where n.user_id = v_uid and not n.is_read and (n.expires_at is null or n.expires_at > now());
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id), '[]'::jsonb) into v_items from (
    select n.id, n.category, c.label as category_label, n.notification_type::text as type, n.title, n.message, n.destination, n.is_read, n.read_at, n.created_at
      from public.notifications n join public.notification_categories c on c.code = n.category
     where n.user_id = v_uid and (n.expires_at is null or n.expires_at > now()) and (p_filter = 'all' or not n.is_read) and (p_category is null or n.category = p_category)
     order by n.created_at desc, n.id limit p_limit offset p_offset) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'unread', v_unread, 'limit', p_limit, 'offset', p_offset, 'hasNext', p_offset + p_limit < v_total);
end;
$$;

create or replace function public.my_notification_unread_count()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user();
begin
  return (select count(*)::integer from public.notifications n where n.user_id = v_uid and not n.is_read and (n.expires_at is null or n.expires_at > now()));
end;
$$;

create or replace function public.my_notification_set_read(p_id uuid, p_read boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user(); v_n integer;
begin
  if p_id is null or p_read is null then raise exception 'invalid_input' using errcode = 'check_violation'; end if;
  update public.notifications n
     set is_read = p_read, read_at = case when p_read then coalesce(n.read_at, now()) else null end
   where n.id = p_id and n.user_id = v_uid;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'notification_not_found' using errcode = 'no_data_found'; end if;
  return jsonb_build_object('id', p_id, 'is_read', p_read, 'unread', public.my_notification_unread_count());
end;
$$;

create or replace function public.my_notifications_mark_all_read(p_category text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user(); v_n integer;
begin
  if p_category is not null and not exists (select 1 from public.notification_categories c where c.code = p_category) then raise exception 'invalid_category' using errcode = 'check_violation'; end if;
  with batch as (
    select n.id from public.notifications n where n.user_id = v_uid and not n.is_read and (p_category is null or n.category = p_category)
     order by n.created_at desc limit 5000 for update skip locked)
  update public.notifications n set is_read = true, read_at = now() from batch where n.id = batch.id;
  get diagnostics v_n = row_count;
  return jsonb_build_object('updated', v_n, 'unread', public.my_notification_unread_count());
end;
$$;

create or replace function public.my_notification_preferences()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('category', c.code, 'label', c.label, 'description', c.description,
            'enabled', coalesce(p.enabled, c.default_enabled)) order by c.sort_order)
          from public.notification_categories c left join public.notification_preferences p on p.category_code = c.code and p.user_id = v_uid), '[]'::jsonb);
end;
$$;

create or replace function public.my_set_notification_preferences(p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user(); e jsonb;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) not between 1 and 20 then raise exception 'invalid_input' using errcode = 'check_violation'; end if;
  for e in select * from jsonb_array_elements(p_changes) loop
    if jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'enabled') <> 'boolean' or jsonb_typeof(e -> 'category') <> 'string'
       or not exists (select 1 from public.notification_categories c where c.code = e ->> 'category') then
      raise exception 'invalid_input' using errcode = 'check_violation';
    end if;
  end loop;
  insert into public.notification_preferences (user_id, category_code, enabled)
  select v_uid, x ->> 'category', (x ->> 'enabled')::boolean from jsonb_array_elements(p_changes) x
  on conflict (user_id, category_code) do update set enabled = excluded.enabled, updated_at = now();
  return public.my_notification_preferences();
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Admin permissions (granular, in the existing catalog)
-- -----------------------------------------------------------------------------
insert into public.admin_permissions (code, section, description) values
  ('announcements.create',   'announcements', 'Create announcement drafts'),
  ('announcements.edit',     'announcements', 'Edit announcement drafts and scheduled announcements'),
  ('announcements.publish',  'announcements', 'Publish announcements and process their delivery'),
  ('announcements.schedule', 'announcements', 'Schedule and unschedule announcements'),
  ('announcements.expire',   'announcements', 'Expire and archive announcements'),
  ('announcements.groups',   'announcements', 'Manage notification user groups and their members'),
  ('announcements.delivery', 'announcements', 'See per-recipient delivery details'),
  ('announcements.retry',    'announcements', 'Retry failed announcement deliveries'),
  ('announcements.audit',    'announcements', 'View the announcement audit history')
on conflict (code) do nothing;
-- Only roles that already hold announcements.manage receive them (super_admin always passes has_admin_permission anyway).
insert into public.admin_role_permissions (role_id, permission_id)
select distinct arp.role_id, p.id
from public.admin_role_permissions arp
join public.admin_permissions m on m.id = arp.permission_id and m.code = 'announcements.manage'
join public.admin_permissions p on p.code in ('announcements.create','announcements.edit','announcements.publish','announcements.schedule','announcements.expire','announcements.groups','announcements.delivery','announcements.retry','announcements.audit')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- 8. Announcements: lifecycle columns, groups, targets, deliveries, audit
-- -----------------------------------------------------------------------------
alter table public.announcements
  add column status              text not null default 'draft',
  add column scheduled_for       timestamptz,
  add column target_all          boolean not null default false,
  add column target_workers      boolean not null default false,
  add column target_advertisers  boolean not null default false,
  add column published_by        uuid references public.profiles (id) on delete set null,
  add column updated_by          uuid references public.profiles (id) on delete set null,
  add column snapshot_started_at timestamptz,
  add column snapshot_cursor     uuid,
  add column snapshot_done       boolean not null default false,
  add column expired_at          timestamptz,
  add column revision            integer not null default 1,
  add column legacy              boolean not null default false;
-- Rows that existed before Phase 08: keep them, mark them legacy (they have no delivery history and are not shown to users).
update public.announcements set legacy = true, status = case when is_published then 'published' else 'draft' end,
       target_all = (audience = 'all'), target_workers = (audience = 'worker'), target_advertisers = (audience = 'advertiser'),
       snapshot_done = is_published;
alter table public.announcements
  add constraint a_status_valid check (status in ('draft', 'scheduled', 'publishing', 'published', 'expired', 'archived')),
  add constraint a_scheduled_has_time check (status <> 'scheduled' or scheduled_for is not null),
  add constraint a_expiry_after_schedule check (expires_at is null or scheduled_for is null or expires_at > scheduled_for),
  add constraint a_text_length check (char_length(title) <= 120 and char_length(body) <= 2000);
create index a_status_idx on public.announcements (status, scheduled_for);
create index a_due_idx on public.announcements (scheduled_for) where status = 'scheduled';

create table public.notification_user_groups (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  description  text not null default '',
  is_archived  boolean not null default false,
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint nug_name_len check (char_length(btrim(name)) between 2 and 60),
  constraint nug_desc_len check (char_length(description) <= 300)
);
create unique index nug_name_key on public.notification_user_groups (lower(btrim(name)));
create trigger nug_set_updated_at before update on public.notification_user_groups for each row execute function private.set_updated_at();

create table public.notification_user_group_members (
  group_id  uuid not null references public.notification_user_groups (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  added_by  uuid references public.profiles (id) on delete set null,
  added_at  timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index nugm_user_idx on public.notification_user_group_members (user_id);

create table public.announcement_target_groups (
  announcement_id  uuid not null references public.announcements (id) on delete cascade,
  group_id         uuid not null references public.notification_user_groups (id) on delete restrict,
  primary key (announcement_id, group_id)
);
create index atg_group_idx on public.announcement_target_groups (group_id);

create table public.announcement_deliveries (
  announcement_id  uuid not null references public.announcements (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  state            text not null default 'pending',
  attempts         integer not null default 0,
  last_error_code  text,
  notification_id  uuid references public.notifications (id) on delete set null,
  created_at       timestamptz not null default now(),
  delivered_at     timestamptz,
  updated_at       timestamptz not null default now(),
  primary key (announcement_id, user_id),
  constraint ad_state_valid check (state in ('pending', 'delivered', 'skipped_preference', 'skipped_expired', 'failed')),
  constraint ad_attempts_range check (attempts between 0 and 10)
);
create index ad_state_idx on public.announcement_deliveries (announcement_id, state);
create index ad_user_idx on public.announcement_deliveries (user_id, announcement_id) where state = 'delivered';

create table public.announcement_events (
  id               uuid primary key default gen_random_uuid(),
  announcement_id  uuid not null references public.announcements (id) on delete cascade,
  actor_id         uuid references public.profiles (id) on delete set null,
  event_type       text not null,
  from_status      text,
  to_status        text,
  details          jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now(),
  constraint ae_details_object check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 4096)
);
create index ae_announcement_idx on public.announcement_events (announcement_id, created_at);
create trigger ae_append_only before update or delete on public.announcement_events for each row execute function private.prevent_mutation();

-- Allowed status moves + content lock once an announcement has left draft/scheduled.
create or replace function private.announcement_transition_ok(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_from = p_to or (p_from || '>' || p_to) in ('draft>scheduled', 'draft>publishing', 'draft>archived', 'scheduled>draft', 'scheduled>publishing',
    'scheduled>expired', 'scheduled>archived', 'publishing>published', 'publishing>expired', 'published>publishing', 'published>expired', 'expired>archived', 'published>archived');
$$;
create or replace function private.announcements_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not private.announcement_transition_ok(old.status, new.status) then
    raise exception 'invalid_announcement_transition' using errcode = 'restrict_violation';
  end if;
  if old.status not in ('draft', 'scheduled') and
     (new.title, new.body, new.target_all, new.target_workers, new.target_advertisers, new.is_important, new.scheduled_for, new.created_by, new.created_at)
     is distinct from
     (old.title, old.body, old.target_all, old.target_workers, old.target_advertisers, old.is_important, old.scheduled_for, old.created_by, old.created_at) then
    raise exception 'announcement_content_locked' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;
create trigger a_guard before update on public.announcements for each row execute function private.announcements_guard();

-- Direct browser writes are gone; admins use the audited functions below.
drop policy if exists a_insert on public.announcements;
drop policy if exists a_update on public.announcements;
drop policy if exists a_delete on public.announcements;
revoke insert, update, delete on public.announcements from authenticated;

create or replace function private.announcement_visible_to(p_id uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.announcements a join public.announcement_deliveries d on d.announcement_id = a.id
     where a.id = p_id and d.user_id = p_user and d.state = 'delivered'
       and a.status in ('publishing', 'published') and (a.expires_at is null or a.expires_at > now()));
$$;
grant execute on function private.announcement_visible_to(uuid, uuid) to authenticated;
drop policy if exists a_select on public.announcements;
create policy a_select on public.announcements for select to authenticated
  using ((select private.has_any_admin_permission(array['announcements.view', 'announcements.manage'])) or private.announcement_visible_to(id, (select auth.uid())));

alter table public.notification_user_groups enable row level security;
alter table public.notification_user_group_members enable row level security;
alter table public.announcement_target_groups enable row level security;
alter table public.announcement_deliveries enable row level security;
alter table public.announcement_events enable row level security;
create policy nug_select on public.notification_user_groups for select to authenticated using ((select private.has_admin_permission('announcements.groups')));
create policy nugm_select on public.notification_user_group_members for select to authenticated using ((select private.has_admin_permission('announcements.groups')));
create policy atg_select on public.announcement_target_groups for select to authenticated using ((select private.has_any_admin_permission(array['announcements.view', 'announcements.manage'])));
create policy ad_select on public.announcement_deliveries for select to authenticated using ((select private.has_admin_permission('announcements.delivery')));
create policy ae_select on public.announcement_events for select to authenticated using ((select private.has_admin_permission('announcements.audit')));
revoke all on public.notification_user_groups, public.notification_user_group_members, public.announcement_target_groups, public.announcement_deliveries, public.announcement_events from public, anon, authenticated, service_role;
grant select on public.notification_user_groups, public.notification_user_group_members, public.announcement_target_groups, public.announcement_deliveries, public.announcement_events to authenticated, service_role;

create or replace function private.announcement_log(p_id uuid, p_actor uuid, p_type text, p_from text, p_to text, p_details jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.announcement_events (announcement_id, actor_id, event_type, from_status, to_status, details)
  values (p_id, p_actor, p_type, p_from, p_to, coalesce(p_details, '{}'::jsonb));
$$;
revoke all on function private.announcement_log(uuid, uuid, text, text, text, jsonb) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 9. Audience, validation, publish internals
-- -----------------------------------------------------------------------------
-- Eligible = active or restricted accounts (suspended accounts are excluded). Worker / Advertiser come from user_roles
-- (the authoritative access model); a user matching several selections is one row (deduplicated by the primary key).
create or replace function private.announcement_audience_ids(p_a public.announcements, p_after uuid, p_limit integer)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id from public.profiles p
   where (p_after is null or p.id > p_after)
     and p.account_status in ('active', 'restricted')
     and (p_a.snapshot_started_at is null or p.created_at <= p_a.snapshot_started_at)
     and (p_a.target_all
          or (p_a.target_workers and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'worker'))
          or (p_a.target_advertisers and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'advertiser'))
          or exists (select 1 from public.announcement_target_groups tg
                       join public.notification_user_groups g on g.id = tg.group_id and not g.is_archived
                       join public.notification_user_group_members m on m.group_id = tg.group_id
                      where tg.announcement_id = p_a.id and m.user_id = p.id
                        and (p_a.snapshot_started_at is null or m.added_at <= p_a.snapshot_started_at)))
   order by p.id limit p_limit;
$$;
revoke all on function private.announcement_audience_ids(public.announcements, uuid, integer) from public, anon, authenticated, service_role;

create or replace function private.announcement_clean_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$ select btrim(regexp_replace(coalesce(p_text, ''), '[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]', '', 'g')); $$;

-- Validates a draft/scheduled announcement before it can be scheduled or published. Raises a stable error token.
create or replace function private.announcement_validate(p_a public.announcements)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if char_length(btrim(p_a.title)) not between 3 and 120 then raise exception 'invalid_title' using errcode = 'check_violation'; end if;
  if char_length(btrim(p_a.body)) not between 1 and 2000 then raise exception 'invalid_body' using errcode = 'check_violation'; end if;
  if not (p_a.target_all or p_a.target_workers or p_a.target_advertisers
          or exists (select 1 from public.announcement_target_groups tg join public.notification_user_groups g on g.id = tg.group_id and not g.is_archived where tg.announcement_id = p_a.id)) then
    raise exception 'audience_required' using errcode = 'check_violation';
  end if;
  if p_a.expires_at is not null and p_a.expires_at <= now() then raise exception 'expiry_in_past' using errcode = 'check_violation'; end if;
end;
$$;

create or replace function private.announcement_begin_publish(p_id uuid, p_actor uuid, p_note text)
returns public.announcements
language plpgsql
security definer
set search_path = ''
as $$
declare a public.announcements;
begin
  select * into a from public.announcements x where x.id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'no_data_found'; end if;
  if a.status in ('publishing', 'published') then return a; end if;           -- idempotent: already accepted
  if a.status not in ('draft', 'scheduled') then raise exception 'announcement_not_publishable' using errcode = 'restrict_violation'; end if;
  perform private.announcement_validate(a);
  update public.announcements x
     set status = 'publishing', is_published = true, published_at = now(), published_by = p_actor, snapshot_started_at = now(),
         snapshot_cursor = null, snapshot_done = false, updated_by = coalesce(p_actor, x.updated_by)
   where x.id = a.id returning * into a;
  perform private.announcement_log(a.id, p_actor, p_note, 'draft', 'publishing', jsonb_build_object('title', a.title,
    'audience', jsonb_build_object('all', a.target_all, 'workers', a.target_workers, 'advertisers', a.target_advertisers,
      'groups', (select coalesce(jsonb_agg(tg.group_id), '[]'::jsonb) from public.announcement_target_groups tg where tg.announcement_id = a.id))));
  return a;
end;
$$;
revoke all on function private.announcement_begin_publish(uuid, uuid, text) from public, anon, authenticated, service_role;

create or replace function private.announcement_counts(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'total',     count(*),
    'pending',   count(*) filter (where d.state = 'pending'),
    'delivered', count(*) filter (where d.state = 'delivered'),
    'skipped_preference', count(*) filter (where d.state = 'skipped_preference'),
    'skipped_expired',    count(*) filter (where d.state = 'skipped_expired'),
    'failed',    count(*) filter (where d.state = 'failed'))
  from public.announcement_deliveries d where d.announcement_id = p_id;
$$;
revoke all on function private.announcement_counts(uuid) from public, anon, authenticated, service_role;

-- One bounded batch for one announcement: audience snapshot first, then delivery of the snapshot. Safe to call concurrently
-- (row lock + SKIP LOCKED) and repeatedly (the notification idempotency key 'announcement:<id>' makes a duplicate impossible).
create or replace function private.announcement_process_batch(p_id uuid, p_batch integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.announcements; v_batch integer := least(greatest(coalesce(p_batch, 200), 1), 1000);
  v_n integer; v_last uuid; r record; v_nid uuid; v_pending integer; v_done integer := 0; v_fail integer := 0; v_skip integer := 0;
begin
  select * into a from public.announcements x where x.id = p_id and x.status = 'publishing' for update skip locked;
  if not found then return jsonb_build_object('state', 'idle'); end if;
  if a.expires_at is not null and a.expires_at <= now() then
    update public.announcement_deliveries d set state = 'skipped_expired', updated_at = now() where d.announcement_id = a.id and d.state = 'pending';
    update public.announcements x set status = 'expired', expired_at = now() where x.id = a.id;
    perform private.announcement_log(a.id, null, 'expired_automatically', 'publishing', 'expired', private.announcement_counts(a.id));
    return jsonb_build_object('state', 'expired');
  end if;
  if not a.snapshot_done then
    with ids as (select i from private.announcement_audience_ids(a, a.snapshot_cursor, v_batch) i),
         ins as (insert into public.announcement_deliveries (announcement_id, user_id) select a.id, i from ids on conflict do nothing returning user_id)
    select (select count(*) from ids), (select i from ids order by i desc limit 1) into v_n, v_last;
    update public.announcements x set snapshot_cursor = coalesce(v_last, x.snapshot_cursor), snapshot_done = (v_n < v_batch) where x.id = a.id;
    return jsonb_build_object('state', 'snapshot', 'added', v_n, 'snapshotDone', v_n < v_batch);
  end if;
  for r in select d.user_id from public.announcement_deliveries d where d.announcement_id = a.id and d.state = 'pending'
            order by d.user_id limit v_batch for update skip locked loop
    begin
      if not private.notification_enabled(r.user_id, 'announcements') then
        update public.announcement_deliveries d set state = 'skipped_preference', updated_at = now() where d.announcement_id = a.id and d.user_id = r.user_id;
        v_skip := v_skip + 1;
      else
        v_nid := private.deliver_notification(r.user_id, 'announcement', a.title, a.body, 'announcement', a.id, 'announcement:' || a.id::text,
                   jsonb_build_object('important', a.is_important), '/account/notifications', 'announcements', true);
        if v_nid is null then
          select n.id into v_nid from public.notifications n where n.user_id = r.user_id and n.idempotency_key = 'announcement:' || a.id::text;
        end if;
        update public.announcement_deliveries d set state = 'delivered', notification_id = v_nid, delivered_at = now(), updated_at = now(), last_error_code = null,
               attempts = d.attempts + 1 where d.announcement_id = a.id and d.user_id = r.user_id;
        v_done := v_done + 1;
      end if;
    exception when others then
      update public.announcement_deliveries d set state = 'failed', attempts = d.attempts + 1, last_error_code = sqlstate, updated_at = now()
       where d.announcement_id = a.id and d.user_id = r.user_id;
      v_fail := v_fail + 1;
    end;
  end loop;
  select count(*) into v_pending from public.announcement_deliveries d where d.announcement_id = a.id and d.state = 'pending';
  if v_pending = 0 then
    update public.announcements x set status = 'published' where x.id = a.id;
    perform private.announcement_log(a.id, null, 'delivery_finished', 'publishing', 'published', private.announcement_counts(a.id));
  end if;
  return jsonb_build_object('state', case when v_pending = 0 then 'finished' else 'delivering' end, 'delivered', v_done, 'skipped', v_skip, 'failed', v_fail, 'pending', v_pending);
end;
$$;
revoke all on function private.announcement_process_batch(uuid, integer) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. Admin RPCs (permission checked inside each function; every action is audited)
-- -----------------------------------------------------------------------------
create or replace function public.admin_announcement_save(
  p_id uuid, p_title text, p_body text, p_important boolean, p_target_all boolean, p_target_workers boolean, p_target_advertisers boolean,
  p_group_ids uuid[], p_scheduled_for timestamptz, p_expires_at timestamptz, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission(case when p_id is null then 'announcements.create' else 'announcements.edit' end);
  a public.announcements; v_title text := private.announcement_clean_text(p_title); v_body text := private.announcement_clean_text(p_body);
  v_groups uuid[] := coalesce(p_group_ids, '{}'); v_before jsonb;
begin
  if char_length(v_title) not between 3 and 120 then raise exception 'invalid_title' using errcode = 'check_violation'; end if;
  if char_length(v_body) not between 1 and 2000 then raise exception 'invalid_body' using errcode = 'check_violation'; end if;
  if coalesce(array_length(v_groups, 1), 0) > 20 then raise exception 'too_many_groups' using errcode = 'check_violation'; end if;
  if exists (select 1 from unnest(v_groups) g where not exists (select 1 from public.notification_user_groups x where x.id = g and not x.is_archived)) then
    raise exception 'invalid_group' using errcode = 'check_violation';
  end if;
  if not (coalesce(p_target_all, false) or coalesce(p_target_workers, false) or coalesce(p_target_advertisers, false) or coalesce(array_length(v_groups, 1), 0) > 0) then
    raise exception 'audience_required' using errcode = 'check_violation';
  end if;
  if p_scheduled_for is not null and p_scheduled_for <= now() then raise exception 'schedule_in_past' using errcode = 'check_violation'; end if;
  if p_expires_at is not null and p_expires_at <= coalesce(p_scheduled_for, now()) then raise exception 'expiry_before_publication' using errcode = 'check_violation'; end if;
  if p_id is null then
    insert into public.announcements (title, body, is_important, target_all, target_workers, target_advertisers, scheduled_for, expires_at, created_by, updated_by, status)
    values (v_title, v_body, coalesce(p_important, false), coalesce(p_target_all, false), coalesce(p_target_workers, false), coalesce(p_target_advertisers, false),
            p_scheduled_for, p_expires_at, v_admin, v_admin, 'draft') returning * into a;
    perform private.announcement_log(a.id, v_admin, 'created', null, 'draft', jsonb_build_object('title', a.title));
  else
    select * into a from public.announcements x where x.id = p_id for update;
    if not found then raise exception 'announcement_not_found' using errcode = 'no_data_found'; end if;
    if a.status not in ('draft', 'scheduled') then raise exception 'announcement_content_locked' using errcode = 'restrict_violation'; end if;
    if p_expected_revision is not null and p_expected_revision <> a.revision then raise exception 'announcement_changed' using errcode = '40001'; end if;
    v_before := jsonb_build_object('title', a.title, 'body', a.body, 'important', a.is_important, 'scheduled_for', a.scheduled_for, 'expires_at', a.expires_at,
      'all', a.target_all, 'workers', a.target_workers, 'advertisers', a.target_advertisers);
    update public.announcements x set title = v_title, body = v_body, is_important = coalesce(p_important, false), target_all = coalesce(p_target_all, false),
           target_workers = coalesce(p_target_workers, false), target_advertisers = coalesce(p_target_advertisers, false),
           scheduled_for = case when a.status = 'scheduled' then coalesce(p_scheduled_for, x.scheduled_for) else p_scheduled_for end,
           expires_at = p_expires_at, revision = x.revision + 1, updated_by = v_admin where x.id = a.id returning * into a;
    perform private.announcement_log(a.id, v_admin, 'edited', a.status, a.status, jsonb_build_object('before', v_before, 'after', jsonb_build_object('title', a.title, 'body', a.body)));
  end if;
  delete from public.announcement_target_groups tg where tg.announcement_id = a.id;
  insert into public.announcement_target_groups (announcement_id, group_id) select a.id, g from unnest(v_groups) g on conflict do nothing;
  perform private.log_admin_activity(case when p_id is null then 'announcement_create' else 'announcement_edit' end, 'announcements', a.id::text, v_before,
    jsonb_build_object('title', a.title, 'status', a.status));
  return jsonb_build_object('id', a.id, 'status', a.status, 'revision', a.revision);
end;
$$;

create or replace function public.admin_announcement_schedule(p_id uuid, p_scheduled_for timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.schedule'); a public.announcements;
begin
  if p_scheduled_for is null or p_scheduled_for <= now() then raise exception 'schedule_in_past' using errcode = 'check_violation'; end if;
  select * into a from public.announcements x where x.id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'no_data_found'; end if;
  if a.status not in ('draft', 'scheduled') then raise exception 'announcement_not_schedulable' using errcode = 'restrict_violation'; end if;
  if a.expires_at is not null and a.expires_at <= p_scheduled_for then raise exception 'expiry_before_publication' using errcode = 'check_violation'; end if;
  perform private.announcement_validate(a);
  update public.announcements x set status = 'scheduled', scheduled_for = p_scheduled_for, revision = x.revision + 1, updated_by = v_admin where x.id = a.id returning * into a;
  perform private.announcement_log(a.id, v_admin, 'scheduled', 'draft', 'scheduled', jsonb_build_object('scheduled_for', p_scheduled_for));
  perform private.log_admin_activity('announcement_schedule', 'announcements', a.id::text, null, jsonb_build_object('scheduled_for', p_scheduled_for));
  return jsonb_build_object('id', a.id, 'status', a.status, 'scheduled_for', a.scheduled_for);
end;
$$;

create or replace function public.admin_announcement_unschedule(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.schedule'); a public.announcements;
begin
  select * into a from public.announcements x where x.id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'no_data_found'; end if;
  if a.status <> 'scheduled' then raise exception 'announcement_not_scheduled' using errcode = 'restrict_violation'; end if;
  update public.announcements x set status = 'draft', revision = x.revision + 1, updated_by = v_admin where x.id = a.id;
  perform private.announcement_log(a.id, v_admin, 'unscheduled', 'scheduled', 'draft', jsonb_build_object('was_scheduled_for', a.scheduled_for));
  perform private.log_admin_activity('announcement_unschedule', 'announcements', a.id::text, jsonb_build_object('scheduled_for', a.scheduled_for), null);
  return jsonb_build_object('id', a.id, 'status', 'draft');
end;
$$;

create or replace function public.admin_announcement_publish(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.publish'); a public.announcements;
begin
  a := private.announcement_begin_publish(p_id, v_admin, 'publish_requested');
  perform private.log_admin_activity('announcement_publish', 'announcements', a.id::text, null, jsonb_build_object('status', a.status));
  -- Acceptance only: audience snapshot and delivery run in bounded batches (process button / scheduler).
  return jsonb_build_object('id', a.id, 'status', a.status, 'accepted', true);
end;
$$;

create or replace function public.admin_announcement_process(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.publish'); v_r jsonb;
begin
  v_r := private.announcement_process_batch(p_id, 200);
  return v_r || jsonb_build_object('counts', private.announcement_counts(p_id));
end;
$$;

create or replace function public.admin_announcement_expire(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.expire'); a public.announcements;
begin
  select * into a from public.announcements x where x.id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'no_data_found'; end if;
  if a.status = 'expired' then return jsonb_build_object('id', a.id, 'status', 'expired'); end if;     -- idempotent
  if a.status not in ('scheduled', 'publishing', 'published') then raise exception 'announcement_not_expirable' using errcode = 'restrict_violation'; end if;
  update public.announcement_deliveries d set state = 'skipped_expired', updated_at = now() where d.announcement_id = a.id and d.state = 'pending';
  update public.announcements x set status = 'expired', expired_at = now(), updated_by = v_admin where x.id = a.id;
  perform private.announcement_log(a.id, v_admin, 'expired_manually', a.status, 'expired', private.announcement_counts(a.id));
  perform private.log_admin_activity('announcement_expire', 'announcements', a.id::text, jsonb_build_object('status', a.status), jsonb_build_object('status', 'expired'));
  return jsonb_build_object('id', a.id, 'status', 'expired');
end;
$$;

create or replace function public.admin_announcement_archive(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.expire'); a public.announcements;
begin
  select * into a from public.announcements x where x.id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'no_data_found'; end if;
  if a.status = 'archived' then return jsonb_build_object('id', a.id, 'status', 'archived'); end if;
  if not private.announcement_transition_ok(a.status, 'archived') or a.status = 'published' and (a.expires_at is null or a.expires_at > now()) then
    raise exception 'announcement_not_archivable' using errcode = 'restrict_violation';
  end if;
  update public.announcements x set status = 'archived', updated_by = v_admin where x.id = a.id;
  perform private.announcement_log(a.id, v_admin, 'archived', a.status, 'archived');
  perform private.log_admin_activity('announcement_archive', 'announcements', a.id::text, jsonb_build_object('status', a.status), jsonb_build_object('status', 'archived'));
  return jsonb_build_object('id', a.id, 'status', 'archived');
end;
$$;

create or replace function public.admin_announcement_retry_failed(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.retry'); a public.announcements; v_n integer; v_left integer;
begin
  select * into a from public.announcements x where x.id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'no_data_found'; end if;
  if a.status not in ('publishing', 'published') or (a.expires_at is not null and a.expires_at <= now()) then raise exception 'announcement_not_retryable' using errcode = 'restrict_violation'; end if;
  update public.announcement_deliveries d set state = 'pending', last_error_code = null, updated_at = now() where d.announcement_id = a.id and d.state = 'failed' and d.attempts < 3;
  get diagnostics v_n = row_count;
  select count(*) into v_left from public.announcement_deliveries d where d.announcement_id = a.id and d.state = 'failed';
  if v_n > 0 and a.status = 'published' then update public.announcements x set status = 'publishing' where x.id = a.id; end if;
  perform private.announcement_log(a.id, v_admin, 'retry_failed', a.status, case when v_n > 0 and a.status = 'published' then 'publishing' else a.status end, jsonb_build_object('retried', v_n, 'still_failed', v_left));
  perform private.log_admin_activity('announcement_retry_failed', 'announcements', a.id::text, null, jsonb_build_object('retried', v_n));
  return jsonb_build_object('retried', v_n, 'exhausted', v_left);
end;
$$;

create or replace function public.admin_announcement_audience_preview(p_target_all boolean, p_target_workers boolean, p_target_advertisers boolean, p_group_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.view'); v_n bigint;
begin
  if coalesce(array_length(p_group_ids, 1), 0) > 20 then raise exception 'too_many_groups' using errcode = 'check_violation'; end if;
  select count(*) into v_n from public.profiles p
   where p.account_status in ('active', 'restricted')
     and (coalesce(p_target_all, false)
          or (coalesce(p_target_workers, false) and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'worker'))
          or (coalesce(p_target_advertisers, false) and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'advertiser'))
          or exists (select 1 from public.notification_user_group_members m join public.notification_user_groups g on g.id = m.group_id and not g.is_archived
                      where m.user_id = p.id and m.group_id = any (coalesce(p_group_ids, '{}'))));
  return jsonb_build_object('recipients', v_n);
end;
$$;

create or replace function public.admin_announcement_list(p_status text default null, p_audience text default null, p_search text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.view'); v_items jsonb; v_total integer;
begin
  if p_status is not null and p_status not in ('draft', 'scheduled', 'publishing', 'published', 'expired', 'archived') then raise exception 'invalid_filter' using errcode = 'check_violation'; end if;
  if p_audience is not null and p_audience not in ('all', 'workers', 'advertisers', 'groups') then raise exception 'invalid_filter' using errcode = 'check_violation'; end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 100000 then raise exception 'invalid_page' using errcode = 'check_violation'; end if;
  select count(*) into v_total from public.announcements a
   where (p_status is null or a.status = p_status)
     and (p_audience is null or (p_audience = 'all' and a.target_all) or (p_audience = 'workers' and a.target_workers) or (p_audience = 'advertisers' and a.target_advertisers)
          or (p_audience = 'groups' and exists (select 1 from public.announcement_target_groups tg where tg.announcement_id = a.id)))
     and (p_search is null or p_search = '' or position(lower(p_search) in lower(a.title)) > 0);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id), '[]'::jsonb) into v_items from (
    select a.id, a.title, a.status,
           case when a.status in ('publishing', 'published') and a.expires_at is not null and a.expires_at <= now() then 'expired' else a.status end as effective_status,
           a.is_important, a.target_all, a.target_workers, a.target_advertisers,
           (select count(*) from public.announcement_target_groups tg where tg.announcement_id = a.id) as group_count,
           a.scheduled_for, a.published_at, a.expires_at, a.created_at, a.legacy, private.announcement_counts(a.id) as counts
      from public.announcements a
     where (p_status is null or a.status = p_status)
       and (p_audience is null or (p_audience = 'all' and a.target_all) or (p_audience = 'workers' and a.target_workers) or (p_audience = 'advertisers' and a.target_advertisers)
            or (p_audience = 'groups' and exists (select 1 from public.announcement_target_groups tg where tg.announcement_id = a.id)))
       and (p_search is null or p_search = '' or position(lower(p_search) in lower(a.title)) > 0)
     order by a.created_at desc, a.id limit p_limit offset p_offset) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'limit', p_limit, 'offset', p_offset, 'hasNext', p_offset + p_limit < v_total);
end;
$$;

create or replace function public.admin_announcement_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('announcements.view'); a public.announcements; v_perm jsonb;
begin
  select * into a from public.announcements x where x.id = p_id;
  if not found then raise exception 'announcement_not_found' using errcode = 'no_data_found'; end if;
  v_perm := jsonb_build_object('create', private.has_admin_permission('announcements.create'), 'edit', private.has_admin_permission('announcements.edit'),
    'publish', private.has_admin_permission('announcements.publish'), 'schedule', private.has_admin_permission('announcements.schedule'),
    'expire', private.has_admin_permission('announcements.expire'), 'retry', private.has_admin_permission('announcements.retry'),
    'delivery', private.has_admin_permission('announcements.delivery'), 'audit', private.has_admin_permission('announcements.audit'),
    'groups', private.has_admin_permission('announcements.groups'));
  return jsonb_build_object(
    'announcement', jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'status', a.status,
        'effective_status', case when a.status in ('publishing', 'published') and a.expires_at is not null and a.expires_at <= now() then 'expired' else a.status end,
        'is_important', a.is_important, 'target_all', a.target_all, 'target_workers', a.target_workers, 'target_advertisers', a.target_advertisers,
        'scheduled_for', a.scheduled_for, 'published_at', a.published_at, 'expires_at', a.expires_at, 'expired_at', a.expired_at, 'created_at', a.created_at,
        'updated_at', a.updated_at, 'revision', a.revision, 'snapshot_done', a.snapshot_done, 'legacy', a.legacy),
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'is_archived', g.is_archived) order by g.name), '[]'::jsonb)
                 from public.announcement_target_groups tg join public.notification_user_groups g on g.id = tg.group_id where tg.announcement_id = a.id),
    'counts', private.announcement_counts(a.id),
    'permissions', v_perm,
    'failed', case when (v_perm ->> 'delivery')::boolean then (select coalesce(jsonb_agg(jsonb_build_object('user_id', d.user_id, 'attempts', d.attempts, 'error', d.last_error_code)), '[]'::jsonb)
                 from (select * from public.announcement_deliveries x where x.announcement_id = a.id and x.state = 'failed' order by x.updated_at desc limit 20) d) else null end,
    'events', case when (v_perm ->> 'audit')::boolean then (select coalesce(jsonb_agg(jsonb_build_object('type', e.event_type, 'from', e.from_status, 'to', e.to_status,
                 'actor_id', e.actor_id, 'details', e.details, 'created_at', e.created_at) order by e.created_at, e.id), '[]'::jsonb)
                 from public.announcement_events e where e.announcement_id = a.id) else null end);
end;
$$;

-- Groups
create or replace function public.admin_group_save(p_id uuid, p_name text, p_description text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.groups'); g public.notification_user_groups; v_name text := private.announcement_clean_text(p_name);
begin
  if char_length(v_name) not between 2 and 60 then raise exception 'invalid_group_name' using errcode = 'check_violation'; end if;
  if char_length(coalesce(p_description, '')) > 300 then raise exception 'invalid_group_description' using errcode = 'check_violation'; end if;
  begin
    if p_id is null then
      insert into public.notification_user_groups (name, description, created_by) values (v_name, private.announcement_clean_text(p_description), v_admin) returning * into g;
    else
      update public.notification_user_groups x set name = v_name, description = private.announcement_clean_text(p_description) where x.id = p_id and not x.is_archived returning * into g;
      if not found then raise exception 'group_not_found' using errcode = 'no_data_found'; end if;
    end if;
  exception when unique_violation then raise exception 'group_name_taken' using errcode = 'check_violation';
  end;
  perform private.log_admin_activity(case when p_id is null then 'notification_group_create' else 'notification_group_edit' end, 'notification_user_groups', g.id::text, null, jsonb_build_object('name', g.name));
  return jsonb_build_object('id', g.id, 'name', g.name);
end;
$$;

create or replace function public.admin_group_archive(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.groups');
begin
  update public.notification_user_groups x set is_archived = true where x.id = p_id and not x.is_archived;
  if not found then raise exception 'group_not_found' using errcode = 'no_data_found'; end if;
  perform private.log_admin_activity('notification_group_archive', 'notification_user_groups', p_id::text, null, null);
  return jsonb_build_object('id', p_id, 'archived', true);
end;
$$;

create or replace function public.admin_group_add_members(p_group_id uuid, p_usernames text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.groups'); v_names text[]; v_added integer; v_missing text[];
begin
  if not exists (select 1 from public.notification_user_groups g where g.id = p_group_id and not g.is_archived) then raise exception 'group_not_found' using errcode = 'no_data_found'; end if;
  select array_agg(distinct lower(btrim(n))) into v_names from unnest(coalesce(p_usernames, '{}')) n where btrim(n) <> '';
  if v_names is null or array_length(v_names, 1) > 100 then raise exception 'invalid_members' using errcode = 'check_violation'; end if;
  with found as (select p.id, lower(p.username) as u from public.profiles p where lower(p.username) = any (v_names)),
       ins as (insert into public.notification_user_group_members (group_id, user_id, added_by) select p_group_id, f.id, v_admin from found f on conflict do nothing returning user_id)
  select (select count(*) from ins), (select array_agg(n) from unnest(v_names) n where n not in (select u from found)) into v_added, v_missing;
  perform private.log_admin_activity('notification_group_add_members', 'notification_user_groups', p_group_id::text, null, jsonb_build_object('added', v_added, 'unknown', coalesce(array_length(v_missing, 1), 0)));
  return jsonb_build_object('added', v_added, 'unknown', coalesce(to_jsonb(v_missing), '[]'::jsonb));
end;
$$;

create or replace function public.admin_group_remove_member(p_group_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.groups');
begin
  delete from public.notification_user_group_members m where m.group_id = p_group_id and m.user_id = p_user_id;
  if not found then raise exception 'member_not_found' using errcode = 'no_data_found'; end if;
  perform private.log_admin_activity('notification_group_remove_member', 'notification_user_groups', p_group_id::text, jsonb_build_object('user_id', p_user_id), null);
  return jsonb_build_object('removed', true);
end;
$$;

create or replace function public.admin_group_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.view');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'description', g.description, 'is_archived', g.is_archived,
            'members', (select count(*) from public.notification_user_group_members m where m.group_id = g.id)) order by g.is_archived, g.name)
          from public.notification_user_groups g), '[]'::jsonb);
end;
$$;

create or replace function public.admin_group_members(p_group_id uuid, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_admin uuid := private.require_admin_permission('announcements.groups');
begin
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset < 0 then raise exception 'invalid_page' using errcode = 'check_violation'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'username', x.username, 'added_at', x.added_at) order by x.added_at desc)
     from (select m.user_id, p.username, m.added_at from public.notification_user_group_members m join public.profiles p on p.id = m.user_id
            where m.group_id = p_group_id order by m.added_at desc limit p_limit offset p_offset) x), '[]'::jsonb);
end;
$$;

-- User: announcements that are valid right now and were delivered to me.
create or replace function public.my_active_announcements(p_limit integer default 5)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user();
begin
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.published_at desc) from (
    select a.id, a.title, a.body, a.is_important, a.published_at, a.expires_at
      from public.announcements a join public.announcement_deliveries d on d.announcement_id = a.id and d.user_id = v_uid and d.state = 'delivered'
     where a.status in ('publishing', 'published') and (a.expires_at is null or a.expires_at > now())
     order by a.published_at desc limit least(greatest(coalesce(p_limit, 5), 1), 20)) x), '[]'::jsonb);
end;
$$;

-- Scheduler entry point: service role only. Bounded, repeatable, concurrency-safe.
create or replace function public.service_process_announcements(p_batch integer default 200, p_max_announcements integer default 5)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record; v_promoted integer := 0; v_expired integer := 0; v_processed integer := 0; v_n integer := least(greatest(coalesce(p_max_announcements, 5), 1), 20);
begin
  if (select auth.role()) is distinct from 'service_role' then raise exception 'service_role_required' using errcode = '42501'; end if;
  for a in select x.id, x.expires_at from public.announcements x where x.status = 'scheduled' and x.scheduled_for <= now() order by x.scheduled_for limit v_n for update skip locked loop
    if a.expires_at is not null and a.expires_at <= now() then
      update public.announcements x set status = 'expired', expired_at = now() where x.id = a.id;
      perform private.announcement_log(a.id, null, 'expired_before_publication', 'scheduled', 'expired');
      v_expired := v_expired + 1;
    else
      perform private.announcement_begin_publish(a.id, null, 'published_by_scheduler');
      v_promoted := v_promoted + 1;
    end if;
  end loop;
  for a in select x.id from public.announcements x where x.status in ('publishing', 'published') and x.expires_at is not null and x.expires_at <= now() order by x.expires_at limit v_n for update skip locked loop
    update public.announcement_deliveries d set state = 'skipped_expired', updated_at = now() where d.announcement_id = a.id and d.state = 'pending';
    update public.announcements x set status = 'expired', expired_at = now() where x.id = a.id;
    perform private.announcement_log(a.id, null, 'expired_automatically', null, 'expired', private.announcement_counts(a.id));
    v_expired := v_expired + 1;
  end loop;
  for a in select x.id from public.announcements x where x.status = 'publishing' order by x.published_at limit v_n loop
    perform private.announcement_process_batch(a.id, p_batch);
    v_processed := v_processed + 1;
  end loop;
  return jsonb_build_object('promoted', v_promoted, 'expired', v_expired, 'processed', v_processed);
end;
$$;

-- -----------------------------------------------------------------------------
-- 11. Grants + comments (every public function documents its caller)
-- -----------------------------------------------------------------------------
do $grants$
declare f text;
begin
  foreach f in array array[
    'my_notifications_list(text,text,integer,integer)', 'my_notification_unread_count()', 'my_notification_set_read(uuid,boolean)', 'my_notifications_mark_all_read(text)',
    'my_notification_preferences()', 'my_set_notification_preferences(jsonb)', 'my_active_announcements(integer)',
    'admin_announcement_save(uuid,text,text,boolean,boolean,boolean,boolean,uuid[],timestamptz,timestamptz,integer)', 'admin_announcement_schedule(uuid,timestamptz)',
    'admin_announcement_unschedule(uuid)', 'admin_announcement_publish(uuid)', 'admin_announcement_process(uuid)', 'admin_announcement_expire(uuid)', 'admin_announcement_archive(uuid)',
    'admin_announcement_retry_failed(uuid)', 'admin_announcement_audience_preview(boolean,boolean,boolean,uuid[])', 'admin_announcement_list(text,text,text,integer,integer)',
    'admin_announcement_get(uuid)', 'admin_group_save(uuid,text,text)', 'admin_group_archive(uuid)', 'admin_group_add_members(uuid,text[])', 'admin_group_remove_member(uuid,uuid)',
    'admin_group_list()', 'admin_group_members(uuid,integer,integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public.service_process_announcements(integer, integer) from public, anon, authenticated, service_role;
  grant execute on function public.service_process_announcements(integer, integer) to service_role;
end
$grants$;
comment on function public.my_notifications_list(text, text, integer, integer) is 'RPC (authenticated): own notifications, newest first, paginated, filter all/unread + category.';
comment on function public.my_notification_unread_count() is 'RPC (authenticated): unread count of the caller.';
comment on function public.my_notification_set_read(uuid, boolean) is 'RPC (authenticated): mark one own notification read/unread.';
comment on function public.my_notifications_mark_all_read(text) is 'RPC (authenticated): mark own unread notifications read (max 5000 per call).';
comment on function public.my_notification_preferences() is 'RPC (authenticated): own category preferences with defaults.';
comment on function public.my_set_notification_preferences(jsonb) is 'RPC (authenticated): save own category preferences.';
comment on function public.my_active_announcements(integer) is 'RPC (authenticated): announcements delivered to the caller that are valid now.';
comment on function public.admin_announcement_save(uuid, text, text, boolean, boolean, boolean, boolean, uuid[], timestamptz, timestamptz, integer) is 'RPC (admin: announcements.create / edit): create or edit a draft or scheduled announcement.';
comment on function public.admin_announcement_schedule(uuid, timestamptz) is 'RPC (admin: announcements.schedule): schedule a draft for a future UTC time.';
comment on function public.admin_announcement_unschedule(uuid) is 'RPC (admin: announcements.schedule): move a scheduled announcement back to draft.';
comment on function public.admin_announcement_publish(uuid) is 'RPC (admin: announcements.publish): accept publication; delivery runs in bounded batches.';
comment on function public.admin_announcement_process(uuid) is 'RPC (admin: announcements.publish): run one bounded delivery batch.';
comment on function public.admin_announcement_expire(uuid) is 'RPC (admin: announcements.expire): expire now; history is kept.';
comment on function public.admin_announcement_archive(uuid) is 'RPC (admin: announcements.expire): archive a draft or expired announcement.';
comment on function public.admin_announcement_retry_failed(uuid) is 'RPC (admin: announcements.retry): requeue failed deliveries (max 3 attempts each).';
comment on function public.admin_announcement_audience_preview(boolean, boolean, boolean, uuid[]) is 'RPC (admin: announcements.view): deduplicated recipient count for an audience.';
comment on function public.admin_announcement_list(text, text, text, integer, integer) is 'RPC (admin: announcements.view): list with delivery counts.';
comment on function public.admin_announcement_get(uuid) is 'RPC (admin: announcements.view): detail; failed deliveries need announcements.delivery, events need announcements.audit.';
comment on function public.admin_group_save(uuid, text, text) is 'RPC (admin: announcements.groups): create or rename a notification group.';
comment on function public.admin_group_archive(uuid) is 'RPC (admin: announcements.groups): archive a group.';
comment on function public.admin_group_add_members(uuid, text[]) is 'RPC (admin: announcements.groups): add members by username (max 100).';
comment on function public.admin_group_remove_member(uuid, uuid) is 'RPC (admin: announcements.groups): remove a member.';
comment on function public.admin_group_list() is 'RPC (admin: announcements.view): groups with member counts.';
comment on function public.admin_group_members(uuid, integer, integer) is 'RPC (admin: announcements.groups): members of a group (usernames only).';
comment on function public.service_process_announcements(integer, integer) is 'RPC (service_role only): promote due scheduled announcements, expire due ones, run bounded delivery batches. Safe to repeat.';
