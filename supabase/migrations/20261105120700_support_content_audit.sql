-- =============================================================================
-- AL Task - Phase 02 / Migration 7 of 10
-- Support, notifications, announcements, guides, versioned platform rules,
-- achievements, website settings and the admin activity log.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Support
-- -----------------------------------------------------------------------------
create table public.support_tickets (
  id               uuid primary key default gen_random_uuid(),
  ticket_code      text not null default private.generate_code('TKT'),
  user_id          uuid not null references public.profiles (id) on delete restrict,
  panel_role       public.app_role not null,
  subject          text not null,
  status           public.ticket_status not null default 'open',
  last_message_at  timestamptz not null default now(),
  closed_at        timestamptz,
  closed_by        uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint st_code_key unique (ticket_code),
  constraint st_subject_length check (char_length(btrim(subject)) between 3 and 200),
  constraint st_closed_consistent check ((status = 'closed') = (closed_at is not null))
);

create index st_user_idx on public.support_tickets (user_id, created_at desc);
create index st_status_idx on public.support_tickets (status, last_message_at desc);
create index st_closed_by_idx on public.support_tickets (closed_by) where closed_by is not null;

create trigger st_set_updated_at
  before update on public.support_tickets
  for each row execute function private.set_updated_at();

-- Keep the original ticket intact; closing is one-way.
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

create trigger st_guard
  before update on public.support_tickets
  for each row execute function private.guard_support_ticket();

create table public.support_messages (
  id            uuid primary key default gen_random_uuid(),
  ticket_id     uuid not null references public.support_tickets (id) on delete restrict,
  sender_id     uuid not null references public.profiles (id) on delete restrict,
  sender_type   public.message_sender_type not null,
  body          text not null,
  created_at    timestamptz not null default now(),
  constraint sm_body_length check (char_length(btrim(body)) between 1 and 5000)
);

create index sm_ticket_created_idx on public.support_messages (ticket_id, created_at);
create index sm_sender_idx on public.support_messages (sender_id);

create trigger sm_append_only
  before update or delete on public.support_messages
  for each row execute function private.prevent_mutation();

-- -----------------------------------------------------------------------------
-- Notifications
-- -----------------------------------------------------------------------------
create table public.notifications (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles (id) on delete cascade,
  notification_type    public.notification_type not null,
  title                text not null,
  message              text not null,
  related_entity_type  text,
  related_entity_id    uuid,
  is_read              boolean not null default false,
  read_at              timestamptz,
  created_at           timestamptz not null default now(),
  constraint n_text_not_blank check (btrim(title) <> '' and btrim(message) <> ''),
  constraint n_read_consistent check (is_read = (read_at is not null))
);

create index n_user_unread_idx on public.notifications (user_id, created_at desc) where not is_read;
create index n_user_created_idx on public.notifications (user_id, created_at desc);
create index n_related_idx on public.notifications (related_entity_type, related_entity_id) where related_entity_id is not null;

-- Internal notification writer (called by other SECURITY DEFINER functions).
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

-- Support triggers: reject messages on closed tickets, keep ticket status
-- in sync and notify the user of admin replies.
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

create trigger sm_before_insert
  before insert on public.support_messages
  for each row execute function private.support_message_before_insert();

create trigger sm_after_insert
  after insert on public.support_messages
  for each row execute function private.support_message_after_insert();

-- -----------------------------------------------------------------------------
-- Announcements
-- -----------------------------------------------------------------------------
create table public.announcements (
  id            uuid primary key default gen_random_uuid(),
  title         text not null,
  body          text not null,
  audience      public.announcement_audience not null default 'all',
  is_important  boolean not null default false,
  is_published  boolean not null default false,
  published_at  timestamptz,
  expires_at    timestamptz,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint a_text_not_blank check (btrim(title) <> '' and btrim(body) <> ''),
  constraint a_published_has_date check (not is_published or published_at is not null),
  constraint a_expiry_after_publish check (expires_at is null or published_at is null or expires_at > published_at)
);

create index a_visible_idx on public.announcements (published_at desc) where is_published;
create index a_created_by_idx on public.announcements (created_by) where created_by is not null;

create trigger a_set_updated_at
  before update on public.announcements
  for each row execute function private.set_updated_at();

create table public.announcement_reads (
  announcement_id  uuid not null references public.announcements (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  read_at          timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

create index ar_user_idx on public.announcement_reads (user_id);

-- -----------------------------------------------------------------------------
-- Guides
-- -----------------------------------------------------------------------------
create table public.guide_categories (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  slug          text not null unique,
  description   text,
  sort_order    integer not null default 0,
  is_published  boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint gc_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);

create trigger gc_set_updated_at
  before update on public.guide_categories
  for each row execute function private.set_updated_at();

create table public.guides (
  id            uuid primary key default gen_random_uuid(),
  category_id   uuid not null references public.guide_categories (id) on delete restrict,
  title         text not null,
  slug          text not null unique,
  content       text not null,
  audience      public.announcement_audience not null default 'all',
  sort_order    integer not null default 0,
  is_published  boolean not null default false,
  published_at  timestamptz,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint g_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint g_text_not_blank check (btrim(title) <> '' and btrim(content) <> ''),
  constraint g_published_has_date check (not is_published or published_at is not null)
);

create index g_category_idx on public.guides (category_id, sort_order);
create index g_created_by_idx on public.guides (created_by) where created_by is not null;

create trigger g_set_updated_at
  before update on public.guides
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Platform rules (AL Task Rules): versioned, published versions are immutable.
-- -----------------------------------------------------------------------------
create table public.platform_rules (
  id                    uuid primary key default gen_random_uuid(),
  slug                  text not null unique,
  title                 text not null,
  is_active             boolean not null default true,
  published_version_id  uuid,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint pr_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint pr_title_not_blank check (btrim(title) <> '')
);

create trigger pr_set_updated_at
  before update on public.platform_rules
  for each row execute function private.set_updated_at();

create table public.platform_rule_versions (
  id              uuid primary key default gen_random_uuid(),
  rule_id         uuid not null references public.platform_rules (id) on delete restrict,
  version_number  integer not null,
  title           text not null,
  content         text not null,
  is_published    boolean not null default false,
  published_at    timestamptz,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint prv_rule_version_key unique (rule_id, version_number),
  constraint prv_id_rule_key unique (id, rule_id),
  constraint prv_version_positive check (version_number > 0),
  constraint prv_text_not_blank check (btrim(title) <> '' and btrim(content) <> ''),
  constraint prv_published_has_date check (not is_published or published_at is not null)
);

create index prv_created_by_idx on public.platform_rule_versions (created_by) where created_by is not null;

-- The published version must belong to the same rule.
alter table public.platform_rules
  add constraint pr_published_version_fkey
  foreign key (published_version_id, id)
  references public.platform_rule_versions (id, rule_id)
  on delete restrict;

create index pr_published_version_idx on public.platform_rules (published_version_id) where published_version_id is not null;

create or replace function private.platform_rule_version_before()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.version_number is null or new.version_number = 0 then
      select coalesce(max(v.version_number), 0) + 1 into new.version_number
        from public.platform_rule_versions v where v.rule_id = new.rule_id;
    end if;
    if new.is_published and new.published_at is null then
      new.published_at := now();
    end if;
  elsif tg_op = 'UPDATE' then
    if old.is_published then
      raise exception 'A published rule version is immutable; create a new version instead' using errcode = 'restrict_violation';
    end if;
    if new.is_published and new.published_at is null then
      new.published_at := now();
    end if;
  end if;
  return new;
end;
$$;

create trigger prv_before
  before insert or update on public.platform_rule_versions
  for each row execute function private.platform_rule_version_before();

create trigger prv_no_delete
  before delete on public.platform_rule_versions
  for each row execute function private.prevent_mutation();

-- Publishing a version points the rule at it (only moving forward).
create or replace function private.sync_published_rule_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_published then
    update public.platform_rules r
       set published_version_id = new.id
     where r.id = new.rule_id
       and (r.published_version_id is null
            or (select v.version_number from public.platform_rule_versions v where v.id = r.published_version_id) < new.version_number);
  end if;
  return new;
end;
$$;

create trigger prv_after
  after insert or update on public.platform_rule_versions
  for each row execute function private.sync_published_rule_version();

-- -----------------------------------------------------------------------------
-- Achievements
-- -----------------------------------------------------------------------------
create table public.achievement_definitions (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique,
  achievement_type  public.achievement_type not null,
  threshold         numeric(20,2) not null,
  name              text not null,
  description       text,
  sort_order        integer not null default 0,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint ad_threshold_positive check (threshold > 0),
  constraint ad_type_threshold_key unique (achievement_type, threshold),
  constraint ad_code_format check (code ~ '^[a-z0-9_]+$')
);

create trigger ad_set_updated_at
  before update on public.achievement_definitions
  for each row execute function private.set_updated_at();

create table public.user_achievements (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  achievement_id  uuid not null references public.achievement_definitions (id) on delete restrict,
  status          public.achievement_status not null default 'earned',
  earned_at       timestamptz not null default now(),
  revoked_at      timestamptz,
  created_at      timestamptz not null default now(),
  constraint ua_user_achievement_key unique (user_id, achievement_id),
  constraint ua_revoked_consistent check ((status = 'revoked') = (revoked_at is not null))
);

create index ua_achievement_idx on public.user_achievements (achievement_id);

-- Reference data: approved tiers (tasks 1/100/500/2,000/5,000/10,000 and
-- earnings $1/$5/$20/$50/$100/$500).
insert into public.achievement_definitions (code, achievement_type, threshold, name, sort_order) values
  ('tasks_1',      'tasks_completed',     1, '1 task completed',        10),
  ('tasks_100',    'tasks_completed',   100, '100 tasks completed',     20),
  ('tasks_500',    'tasks_completed',   500, '500 tasks completed',     30),
  ('tasks_2000',   'tasks_completed',  2000, '2,000 tasks completed',   40),
  ('tasks_5000',   'tasks_completed',  5000, '5,000 tasks completed',   50),
  ('tasks_10000',  'tasks_completed', 10000, '10,000 tasks completed',  60),
  ('earnings_1',   'earnings',            1, '$1 earned',              110),
  ('earnings_5',   'earnings',            5, '$5 earned',              120),
  ('earnings_20',  'earnings',           20, '$20 earned',             130),
  ('earnings_50',  'earnings',           50, '$50 earned',             140),
  ('earnings_100', 'earnings',          100, '$100 earned',            150),
  ('earnings_500', 'earnings',          500, '$500 earned',            160);

-- -----------------------------------------------------------------------------
-- Website settings (Admin section 21)
-- -----------------------------------------------------------------------------
create table public.site_settings (
  key          text primary key,
  value        jsonb not null,
  description  text,
  is_public    boolean not null default false,
  updated_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint ss_key_format check (key ~ '^[a-z0-9_.]+$')
);

create index ss_updated_by_idx on public.site_settings (updated_by) where updated_by is not null;

create trigger ss_set_updated_at
  before update on public.site_settings
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Admin activity log (append-only) + helpers
-- -----------------------------------------------------------------------------
create table public.admin_activity_logs (
  id                  uuid primary key default gen_random_uuid(),
  admin_user_id       uuid not null references public.profiles (id) on delete restrict,
  admin_role_codes    text[] not null default '{}',
  action              text not null,
  target_entity_type  text not null,
  target_entity_id    text,
  before_data         jsonb,
  after_data          jsonb,
  request_metadata    jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  constraint aal_action_not_blank check (btrim(action) <> '')
);

create index aal_admin_created_idx on public.admin_activity_logs (admin_user_id, created_at desc);
create index aal_created_idx on public.admin_activity_logs (created_at desc);
create index aal_target_idx on public.admin_activity_logs (target_entity_type, target_entity_id);

create trigger aal_append_only
  before update or delete on public.admin_activity_logs
  for each row execute function private.prevent_mutation();

create trigger aal_no_truncate
  before truncate on public.admin_activity_logs
  for each statement execute function private.prevent_mutation();

create or replace function private.request_metadata()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_headers jsonb;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  return jsonb_strip_nulls(jsonb_build_object(
    'ip', split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1),
    'user_agent', v_headers ->> 'user-agent'
  ));
end;
$$;

create or replace function private.log_admin_activity(
  p_action       text,
  p_entity_type  text,
  p_entity_id    text,
  p_before       jsonb default null,
  p_after        jsonb default null,
  p_metadata     jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'admin_activity_requires_authenticated_user' using errcode = 'insufficient_privilege';
  end if;
  insert into public.admin_activity_logs (
    admin_user_id, admin_role_codes, action, target_entity_type, target_entity_id,
    before_data, after_data, request_metadata
  ) values (
    v_uid, private.admin_role_codes(v_uid), p_action, p_entity_type, p_entity_id,
    p_before, p_after, private.request_metadata() || coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Generic audit trigger: records changes made by a signed-in admin to
-- admin-managed configuration tables. Changes by the database owner or the
-- service role are not attributed to an admin and are therefore not logged.
create or replace function private.audit_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    jsonb := to_jsonb(coalesce(new, old));
  v_key    text;
begin
  if (select auth.uid()) is null or not private.is_admin() then
    return coalesce(new, old);
  end if;
  v_key := coalesce(
    v_row ->> 'id', v_row ->> 'key', v_row ->> 'campaign_id',
    (v_row ->> 'role_id') || ':' || (v_row ->> 'permission_id')
  );
  perform private.log_admin_activity(
    lower(tg_op) || '_' || tg_table_name,
    tg_table_name,
    v_key,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'networks', 'services', 'service_instruction_templates', 'payment_methods',
    'announcements', 'guide_categories', 'guides', 'platform_rules', 'platform_rule_versions',
    'site_settings', 'achievement_definitions', 'admin_roles', 'admin_role_permissions',
    'pro_campaign_details', 'task_issue_reports'
  ] loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function private.audit_admin_change()',
      t || '_audit', t
    );
  end loop;
end;
$$;

comment on table public.admin_activity_logs is 'Append-only admin audit trail: who (id + role codes), what, target, before/after, request metadata.';
comment on function private.log_admin_activity(text, text, text, jsonb, jsonb, jsonb) is 'SECURITY DEFINER audit writer. Execute revoked from all API roles.';
comment on function private.audit_admin_change() is 'SECURITY DEFINER trigger: logs admin-made changes to configuration tables.';
