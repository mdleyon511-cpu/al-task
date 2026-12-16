-- =============================================================================
-- AL Task Phase 09 - Guides, Knowledge Base & Rules Center
-- Single, additive migration. Extends the Phase 02 tables (guide_categories, guides, platform_rules,
-- platform_rule_versions) and the Phase 08 announcement engine instead of building parallel systems.
--
--   * guides: draft / published / archived lifecycle, immutable guide_versions history, FAQ entries (kind = 'faq')
--   * platform_rules: effective dates, important-change flag, immutable published versions, ordered publication
--   * rule_acknowledgements: one append-only row per (user, exact rule version), written only by a SECURITY DEFINER function
--   * important rule change -> ONE Phase 08 announcement (idempotent, preference-aware, batch-delivered) linking to the exact version
--   * browsers never write these tables: the Phase 02 direct-write policies are removed and every change is an audited RPC
--
-- Applied by the owner only, after the scratch-database check (docs/phase-09-migration-guide.md). Nothing here is run automatically.
-- Rollback: supabase/rollback/20261215120000_phase09_rollback.sql (Phase 09 objects only).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Content safety helpers (same rules are mirrored in src/lib/content/core/model.ts and asserted equal by a test)
-- -----------------------------------------------------------------------------
create or replace function private.content_is_safe(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_text is not null
     and p_text !~* '\]\(\s*(javascript|vbscript|data|file)\s*:'
     and p_text !~* '<\s*/?\s*(script|iframe|object|embed|style|svg|img|link|meta|form|input|button|base|math|video|audio|source|a|html|body|head)(\s|/|>|$)'
     and p_text !~ '[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]';
$$;

create or replace function private.content_clean(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$ select btrim(regexp_replace(replace(coalesce(p_text, ''), E'\r\n', E'\n'), '[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]', '', 'g')); $$;

revoke all on function private.content_is_safe(text) from public, anon, authenticated, service_role;
revoke all on function private.content_clean(text) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Admin permissions (granular, in the existing catalog). Roles that already hold guides.manage / rules.manage receive them.
--    super_admin always passes has_admin_permission(). Nothing is granted to any other role.
-- -----------------------------------------------------------------------------
insert into public.admin_permissions (code, section, description) values
  ('guides.create',          'guides',        'Create guide and FAQ drafts'),
  ('guides.edit',            'guides',        'Edit guide drafts and restore earlier versions into a draft'),
  ('guides.publish',         'guides',        'Publish guide drafts'),
  ('guides.archive',         'guides',        'Archive and restore guides'),
  ('guides.categories',      'guides',        'Create and edit guide categories'),
  ('rules.create',           'al_task_rules', 'Create rule sets and rule drafts'),
  ('rules.edit',             'al_task_rules', 'Edit rule drafts and discard them'),
  ('rules.publish',          'al_task_rules', 'Publish rule versions and set their effective date'),
  ('rules.acknowledgements', 'al_task_rules', 'See how many users acknowledged each rule version')
on conflict (code) do nothing;

insert into public.admin_role_permissions (role_id, permission_id)
select distinct arp.role_id, p.id
from public.admin_role_permissions arp
join public.admin_permissions m on m.id = arp.permission_id and m.code = 'guides.manage'
join public.admin_permissions p on p.code in ('guides.create', 'guides.edit', 'guides.publish', 'guides.archive', 'guides.categories')
on conflict do nothing;

insert into public.admin_role_permissions (role_id, permission_id)
select distinct arp.role_id, p.id
from public.admin_role_permissions arp
join public.admin_permissions m on m.id = arp.permission_id and m.code = 'rules.manage'
join public.admin_permissions p on p.code in ('rules.create', 'rules.edit', 'rules.publish', 'rules.acknowledgements')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- 3. Guide categories: bounds only (NOT VALID = new and changed rows are checked, existing rows are not re-checked)
-- -----------------------------------------------------------------------------
alter table public.guide_categories
  add constraint gc_text_length check (char_length(name) between 2 and 80 and (description is null or char_length(description) <= 300) and char_length(slug) <= 80) not valid;

-- -----------------------------------------------------------------------------
-- 4. Guides: lifecycle columns + immutable version history
-- -----------------------------------------------------------------------------
alter table public.guides
  add column summary              text not null default '',
  add column kind                 text not null default 'guide',
  add column status               text not null default 'draft',
  add column revision             integer not null default 1,
  add column published_version_id uuid,
  add column current_version      integer,
  add column last_published_at    timestamptz,
  add column archived_at          timestamptz,
  add column archived_by          uuid references public.profiles (id) on delete set null,
  add column updated_by           uuid references public.profiles (id) on delete set null;

update public.guides set status = case when is_published then 'published' else 'draft' end;

alter table public.guides
  add constraint g_kind_valid check (kind in ('guide', 'faq')),
  add constraint g_status_valid check (status in ('draft', 'published', 'archived')),
  add constraint g_status_matches_flag check ((status = 'published') = is_published),
  add constraint g_archived_consistent check ((status = 'archived') = (archived_at is not null)),
  add constraint g_summary_length check (char_length(summary) <= 300),
  add constraint g_revision_positive check (revision > 0),
  add constraint g_text_length check (char_length(title) <= 150 and char_length(content) <= 50000 and char_length(slug) <= 80) not valid;

create index g_listing_idx on public.guides (category_id, sort_order, title) where status = 'published';
create index g_status_idx on public.guides (status, updated_at desc);

create table public.guide_versions (
  id              uuid primary key default gen_random_uuid(),
  guide_id        uuid not null references public.guides (id) on delete restrict,
  version_number  integer not null,
  status          text not null default 'draft',
  title           text not null,
  summary         text not null default '',
  content         text not null,
  category_id     uuid not null references public.guide_categories (id) on delete restrict,
  kind            text not null default 'guide',
  audience        public.announcement_audience not null default 'all',
  change_note     text not null default '',
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_by      uuid references public.profiles (id) on delete set null,
  updated_at      timestamptz not null default now(),
  published_by    uuid references public.profiles (id) on delete set null,
  published_at    timestamptz,
  constraint gv_guide_version_key unique (guide_id, version_number),
  constraint gv_id_guide_key unique (id, guide_id),
  constraint gv_version_positive check (version_number > 0),
  constraint gv_status_valid check (status in ('draft', 'published', 'discarded')),
  constraint gv_kind_valid check (kind in ('guide', 'faq')),
  constraint gv_title_length check (char_length(btrim(title)) between 3 and 150),
  constraint gv_content_length check (char_length(btrim(content)) between 1 and 50000),
  constraint gv_summary_length check (char_length(summary) <= 300),
  constraint gv_note_length check (char_length(change_note) <= 300),
  constraint gv_published_has_date check (status <> 'published' or published_at is not null),
  constraint gv_text_safe check (private.content_is_safe(title) and private.content_is_safe(summary) and private.content_is_safe(content))
);
create unique index gv_one_open_draft on public.guide_versions (guide_id) where status = 'draft';
create index gv_guide_idx on public.guide_versions (guide_id, version_number desc);
create index gv_created_by_idx on public.guide_versions (created_by) where created_by is not null;

-- Every pre-existing guide becomes version 1 (published if it was published, otherwise a draft).
insert into public.guide_versions (guide_id, version_number, status, title, summary, content, category_id, kind, audience, created_by, created_at, published_by, published_at)
select g.id, 1, case when g.is_published then 'published' else 'draft' end, g.title, g.summary, g.content, g.category_id, g.kind, g.audience,
       g.created_by, g.created_at, null, case when g.is_published then g.published_at end
  from public.guides g;
update public.guides g set published_version_id = v.id, current_version = v.version_number, last_published_at = v.published_at from public.guide_versions v where v.guide_id = g.id and v.status = 'published';

alter table public.guides
  add constraint g_published_version_fkey foreign key (published_version_id, id) references public.guide_versions (id, guide_id) on delete restrict;
create index g_published_version_idx on public.guides (published_version_id) where published_version_id is not null;

-- A published or discarded version never changes; versions are never deleted.
create or replace function private.guide_version_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('published', 'discarded') then
    raise exception 'guide_version_immutable' using errcode = 'restrict_violation';
  end if;
  if new.guide_id <> old.guide_id or new.version_number <> old.version_number or new.created_at <> old.created_at then
    raise exception 'guide_version_immutable' using errcode = 'restrict_violation';
  end if;
  if new.status = 'published' and new.published_at is null then new.published_at := now(); end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger gv_guard before update on public.guide_versions for each row execute function private.guide_version_guard();
create trigger gv_no_delete before delete on public.guide_versions for each row execute function private.prevent_mutation();
revoke all on function private.guide_version_guard() from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Rules: effective dates, important flag, immutable published versions, ordered publication, acknowledgements
-- -----------------------------------------------------------------------------
alter table public.platform_rule_versions
  add column status          text,                        -- filled below, then made NOT NULL (see the guard function)
  add column change_summary  text not null default '',
  add column is_important    boolean not null default false,
  add column effective_at    timestamptz,
  add column revision        integer not null default 1,
  add column published_by    uuid references public.profiles (id) on delete set null,
  add column updated_by      uuid references public.profiles (id) on delete set null,
  add column updated_at      timestamptz not null default now();

-- One-time backfill of the two new columns of already-published versions, WITHOUT disabling Phase 02's immutability trigger.
-- Phase 02's prv_before refuses every UPDATE of a published row. It is replaced here by a guard with exactly ONE extra exception:
-- a published row whose new status column is still NULL (it exists only during this migration) may receive status = 'published' and
-- effective_at = published_at, provided title, content, version number, rule set, publication flag and time, author and creation time are
-- all unchanged. Once status is NOT NULL (a few lines below) that exception can never match again, so published versions are fully immutable.
create or replace function private.platform_rule_version_before()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.version_number is null or new.version_number = 0 then
      select coalesce(max(v.version_number), 0) + 1 into new.version_number from public.platform_rule_versions v where v.rule_id = new.rule_id;
    end if;
    if new.is_published and new.published_at is null then new.published_at := now(); end if;
  elsif tg_op = 'UPDATE' then
    if old.is_published then
      if old.status is null
         and new.status = 'published' and new.effective_at is not distinct from old.published_at
         and (new.id, new.rule_id, new.version_number, new.title, new.content, new.is_published, new.published_at, new.created_by, new.created_at)
             is not distinct from (old.id, old.rule_id, old.version_number, old.title, old.content, old.is_published, old.published_at, old.created_by, old.created_at) then
        return new;                                  -- the migration backfill: only the two new columns change
      end if;
      raise exception 'A published rule version is immutable; create a new version instead' using errcode = 'restrict_violation';
    end if;
    if new.is_published and new.published_at is null then new.published_at := now(); end if;
  end if;
  return new;
end;
$$;

update public.platform_rule_versions set status = case when is_published then 'published' else 'draft' end,
       effective_at = case when is_published then published_at end;
alter table public.platform_rule_versions alter column status set default 'draft', alter column status set not null;

alter table public.platform_rule_versions
  add constraint prv_status_valid check (status in ('draft', 'published', 'discarded')),
  add constraint prv_status_matches_flag check ((status = 'published') = is_published),
  add constraint prv_published_has_effective check (status <> 'published' or effective_at is not null),
  add constraint prv_summary_length check (char_length(change_summary) <= 500),
  add constraint prv_revision_positive check (revision > 0),
  add constraint prv_text_length check (char_length(title) <= 120 and char_length(content) <= 60000) not valid,
  add constraint prv_text_safe check (private.content_is_safe(title) and private.content_is_safe(content) and private.content_is_safe(change_summary)) not valid;

create unique index prv_one_open_draft on public.platform_rule_versions (rule_id) where status = 'draft';
create index prv_effective_idx on public.platform_rule_versions (rule_id, version_number desc) where status = 'published';

alter table public.platform_rules
  add constraint pr_title_length check (char_length(title) <= 120 and char_length(slug) <= 80) not valid;

-- Publication order: a version can only take effect on or after the versions published before it.
-- (Phase 02's prv_before already blocks every change to a published version.)
create or replace function private.rule_version_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare v_prev timestamptz;
begin
  if tg_op = 'UPDATE' then
    if old.status = 'discarded' then raise exception 'rule_version_immutable' using errcode = 'restrict_violation'; end if;
    if new.rule_id <> old.rule_id or new.version_number <> old.version_number then raise exception 'rule_version_immutable' using errcode = 'restrict_violation'; end if;
    new.updated_at := now();
  end if;
  if new.status = 'published' then
    select max(v.effective_at) into v_prev from public.platform_rule_versions v where v.rule_id = new.rule_id and v.status = 'published' and v.id <> new.id;
    if v_prev is not null and new.effective_at < v_prev then
      raise exception 'effective_before_previous' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger prv_guard9 before insert or update on public.platform_rule_versions for each row execute function private.rule_version_guard();
revoke all on function private.rule_version_guard() from public, anon, authenticated, service_role;

create table public.rule_acknowledgements (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles (id) on delete restrict,
  rule_id          uuid not null,
  rule_version_id  uuid not null,
  acknowledged_at  timestamptz not null default now(),
  constraint ra_version_fkey foreign key (rule_version_id, rule_id) references public.platform_rule_versions (id, rule_id) on delete restrict,
  constraint ra_user_version_key unique (user_id, rule_version_id)
);
create index ra_version_idx on public.rule_acknowledgements (rule_version_id);
create index ra_user_idx on public.rule_acknowledgements (user_id, acknowledged_at desc);
create trigger ra_append_only before update or delete on public.rule_acknowledgements for each row execute function private.prevent_mutation();

-- -----------------------------------------------------------------------------
-- 6. Announcements: optional safe link + the rule version that caused them (Phase 08 engine reused for the rule-change notification)
-- -----------------------------------------------------------------------------
alter table public.announcements
  add column link_destination       text,
  add column source_rule_version_id uuid references public.platform_rule_versions (id) on delete restrict;
alter table public.announcements
  add constraint a_link_destination_safe check (
    link_destination is null or (
      char_length(link_destination) <= 300
      and link_destination ~ '^/(worker|advertiser|account)(/[A-Za-z0-9._~-]+)*(\?[A-Za-z0-9=&_.~%-]*)?$'
      and link_destination !~ '(^|/)\.\.?(/|\?|$)'));
create unique index a_source_rule_version_key on public.announcements (source_rule_version_id) where source_rule_version_id is not null;

-- Same function as Phase 08 except for the link: an announcement may carry its own safe destination and a rule-version id in the
-- notification metadata. Everything else (snapshot, preference check, idempotency key 'announcement:<id>', counts) is unchanged.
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
                   jsonb_build_object('important', a.is_important) || case when a.source_rule_version_id is null then '{}'::jsonb else jsonb_build_object('ruleVersionId', a.source_rule_version_id) end,
                   coalesce(a.link_destination, '/account/notifications'), 'announcements', true);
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
-- 7. Row level security: browsers read published content; every write is an RPC below
-- -----------------------------------------------------------------------------
alter table public.guide_versions enable row level security;
alter table public.rule_acknowledgements enable row level security;

drop policy if exists gc_insert on public.guide_categories;
drop policy if exists gc_update on public.guide_categories;
drop policy if exists gc_delete on public.guide_categories;
drop policy if exists g_insert on public.guides;
drop policy if exists g_update on public.guides;
drop policy if exists g_delete on public.guides;
drop policy if exists pr_insert on public.platform_rules;
drop policy if exists pr_update on public.platform_rules;
drop policy if exists prv_insert on public.platform_rule_versions;
drop policy if exists prv_update on public.platform_rule_versions;
revoke insert, update, delete on public.guide_categories, public.guides from authenticated;
revoke insert, update, delete on public.platform_rules, public.platform_rule_versions from authenticated;

-- Users see every PUBLISHED version of an ACTIVE rule (history + upcoming); drafts and discarded drafts stay admin-only.
drop policy if exists prv_select on public.platform_rule_versions;
create policy prv_select on public.platform_rule_versions for select to authenticated
  using (
    (status = 'published' and published_at <= now()
     and exists (select 1 from public.platform_rules r where r.id = platform_rule_versions.rule_id and r.is_active))
    or (select private.has_any_admin_permission(array['rules.view', 'rules.manage'])));

create policy gv_select on public.guide_versions for select to authenticated
  using ((select private.has_any_admin_permission(array['guides.view', 'guides.manage'])));
create policy ra_select_own on public.rule_acknowledgements for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.guide_versions, public.rule_acknowledgements from public, anon, authenticated;
grant select on public.guide_versions, public.rule_acknowledgements to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. Admin RPCs: guides (permission checked inside each function; every action audited)
-- -----------------------------------------------------------------------------
create or replace function public.admin_guide_category_save(p_id uuid, p_name text, p_slug text, p_description text, p_sort_order integer, p_published boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('guides.categories');
  c public.guide_categories; v_name text := private.content_clean(p_name); v_slug text := lower(btrim(coalesce(p_slug, ''))); v_desc text := nullif(private.content_clean(p_description), '');
  v_before jsonb;
begin
  if char_length(v_name) not between 2 and 80 or not private.content_is_safe(v_name) then raise exception 'invalid_name' using errcode = 'check_violation'; end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 80 then raise exception 'invalid_slug' using errcode = 'check_violation'; end if;
  if v_desc is not null and (char_length(v_desc) > 300 or not private.content_is_safe(v_desc)) then raise exception 'invalid_description' using errcode = 'check_violation'; end if;
  if coalesce(p_sort_order, 0) not between -1000 and 100000 then raise exception 'invalid_sort_order' using errcode = 'check_violation'; end if;
  begin
    if p_id is null then
      insert into public.guide_categories (name, slug, description, sort_order, is_published)
      values (v_name, v_slug, v_desc, coalesce(p_sort_order, 0), coalesce(p_published, false)) returning * into c;
    else
      select * into c from public.guide_categories x where x.id = p_id for update;
      if not found then raise exception 'category_not_found' using errcode = 'no_data_found'; end if;
      v_before := to_jsonb(c);
      update public.guide_categories x set name = v_name, slug = v_slug, description = v_desc, sort_order = coalesce(p_sort_order, 0), is_published = coalesce(p_published, false)
       where x.id = c.id returning * into c;
    end if;
  exception when unique_violation then
    raise exception 'category_taken' using errcode = 'unique_violation';
  end;
  perform private.log_admin_activity(case when p_id is null then 'guide_category_create' else 'guide_category_edit' end, 'guide_categories', c.id::text, v_before,
    jsonb_build_object('name', c.name, 'slug', c.slug, 'is_published', c.is_published));
  return jsonb_build_object('id', c.id, 'slug', c.slug, 'published', c.is_published);
end;
$$;

create or replace function public.admin_guide_category_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.has_any_admin_permission(array['guides.view', 'guides.manage']) then raise exception 'missing_admin_permission' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.sort_order, x.name) from (
    select c.id, c.name, c.slug, c.description, c.sort_order, c.is_published,
           (select count(*) from public.guides g where g.category_id = c.id) as guide_count,
           (select count(*) from public.guides g where g.category_id = c.id and g.status = 'published') as published_count
      from public.guide_categories c) x), '[]'::jsonb);
end;
$$;

create or replace function public.admin_guide_save(
  p_id uuid, p_category_id uuid, p_title text, p_slug text, p_summary text, p_kind text, p_audience text, p_content text, p_change_note text, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission(case when p_id is null then 'guides.create' else 'guides.edit' end);
  g public.guides; v public.guide_versions;
  v_title text := private.content_clean(p_title); v_summary text := private.content_clean(p_summary); v_content text := private.content_clean(p_content);
  v_note text := private.content_clean(p_change_note); v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_kind text := coalesce(p_kind, 'guide'); v_aud public.announcement_audience;
begin
  if char_length(v_title) not between 3 and 150 then raise exception 'invalid_title' using errcode = 'check_violation'; end if;
  if v_kind not in ('guide', 'faq') then raise exception 'invalid_kind' using errcode = 'check_violation'; end if;
  if char_length(v_summary) > 300 or (v_kind = 'guide' and char_length(v_summary) < 10) then raise exception 'invalid_summary' using errcode = 'check_violation'; end if;
  if char_length(v_content) not between 10 and 50000 then raise exception 'invalid_content' using errcode = 'check_violation'; end if;
  if char_length(v_note) > 300 then raise exception 'invalid_change_note' using errcode = 'check_violation'; end if;
  if not (private.content_is_safe(v_title) and private.content_is_safe(v_summary) and private.content_is_safe(v_content) and private.content_is_safe(v_note)) then
    raise exception 'unsafe_content' using errcode = 'check_violation';
  end if;
  if coalesce(p_audience, 'all') not in ('all', 'worker', 'advertiser') then raise exception 'invalid_audience' using errcode = 'check_violation'; end if;
  v_aud := coalesce(p_audience, 'all')::public.announcement_audience;
  if p_category_id is null or not exists (select 1 from public.guide_categories c where c.id = p_category_id) then raise exception 'invalid_category' using errcode = 'check_violation'; end if;

  if p_id is null then
    if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 80 then raise exception 'invalid_slug' using errcode = 'check_violation'; end if;
    begin
      insert into public.guides (category_id, title, slug, summary, content, audience, kind, status, is_published, created_by, updated_by)
      values (p_category_id, v_title, v_slug, v_summary, v_content, v_aud, v_kind, 'draft', false, v_admin, v_admin) returning * into g;
    exception when unique_violation then
      raise exception 'slug_taken' using errcode = 'unique_violation';
    end;
    insert into public.guide_versions (guide_id, version_number, status, title, summary, content, category_id, kind, audience, change_note, created_by, updated_by)
    values (g.id, 1, 'draft', v_title, v_summary, v_content, p_category_id, v_kind, v_aud, v_note, v_admin, v_admin) returning * into v;
    perform private.log_admin_activity('guide_create', 'guides', g.id::text, null, jsonb_build_object('title', g.title, 'slug', g.slug, 'kind', g.kind, 'version', 1));
    return jsonb_build_object('id', g.id, 'versionId', v.id, 'version', v.version_number, 'revision', g.revision, 'status', g.status);
  end if;

  select * into g from public.guides x where x.id = p_id for update;
  if not found then raise exception 'guide_not_found' using errcode = 'no_data_found'; end if;
  if g.status = 'archived' then raise exception 'guide_archived' using errcode = 'restrict_violation'; end if;
  if p_expected_revision is not null and p_expected_revision <> g.revision then raise exception 'guide_changed' using errcode = '40001'; end if;

  select * into v from public.guide_versions x where x.guide_id = g.id and x.status = 'draft' for update;
  if found then
    update public.guide_versions x set title = v_title, summary = v_summary, content = v_content, category_id = p_category_id, kind = v_kind, audience = v_aud,
           change_note = v_note, updated_by = v_admin where x.id = v.id returning * into v;
  else
    insert into public.guide_versions (guide_id, version_number, status, title, summary, content, category_id, kind, audience, change_note, created_by, updated_by)
    values (g.id, (select coalesce(max(x.version_number), 0) + 1 from public.guide_versions x where x.guide_id = g.id), 'draft', v_title, v_summary, v_content,
            p_category_id, v_kind, v_aud, v_note, v_admin, v_admin) returning * into v;
  end if;
  if g.published_version_id is null then
    -- Never published: the live row simply mirrors the draft (it is not visible to users). The slug can still change.
    if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 80 then raise exception 'invalid_slug' using errcode = 'check_violation'; end if;
    begin
      update public.guides x set title = v_title, summary = v_summary, content = v_content, category_id = p_category_id, kind = v_kind, audience = v_aud, slug = v_slug,
             revision = x.revision + 1, updated_by = v_admin where x.id = g.id returning * into g;
    exception when unique_violation then
      raise exception 'slug_taken' using errcode = 'unique_violation';
    end;
  else
    update public.guides x set revision = x.revision + 1, updated_by = v_admin where x.id = g.id returning * into g;
  end if;
  perform private.log_admin_activity('guide_edit', 'guides', g.id::text, null, jsonb_build_object('title', v_title, 'version', v.version_number, 'status', g.status));
  return jsonb_build_object('id', g.id, 'versionId', v.id, 'version', v.version_number, 'revision', g.revision, 'status', g.status);
end;
$$;

create or replace function public.admin_guide_publish(p_id uuid, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('guides.publish');
  g public.guides; v public.guide_versions;
begin
  select * into g from public.guides x where x.id = p_id for update;
  if not found then raise exception 'guide_not_found' using errcode = 'no_data_found'; end if;
  if g.status = 'archived' then raise exception 'guide_archived' using errcode = 'restrict_violation'; end if;
  select * into v from public.guide_versions x where x.guide_id = g.id and x.status = 'draft' for update;
  if not found then
    if g.status = 'published' then
      return jsonb_build_object('id', g.id, 'status', g.status, 'already', true, 'version', (select x.version_number from public.guide_versions x where x.id = g.published_version_id));
    end if;
    raise exception 'no_draft' using errcode = 'restrict_violation';
  end if;
  if p_expected_revision is not null and p_expected_revision <> g.revision then raise exception 'guide_changed' using errcode = '40001'; end if;
  if not exists (select 1 from public.guide_categories c where c.id = v.category_id and c.is_published) then raise exception 'category_not_published' using errcode = 'check_violation'; end if;
  update public.guide_versions x set status = 'published', published_at = now(), published_by = v_admin, updated_by = v_admin where x.id = v.id returning * into v;
  update public.guides x set title = v.title, summary = v.summary, content = v.content, category_id = v.category_id, kind = v.kind, audience = v.audience,
         status = 'published', is_published = true, published_at = coalesce(x.published_at, v.published_at), published_version_id = v.id,
         current_version = v.version_number, last_published_at = v.published_at,
         archived_at = null, archived_by = null, revision = x.revision + 1, updated_by = v_admin
   where x.id = g.id returning * into g;
  perform private.log_admin_activity('guide_publish', 'guides', g.id::text, null, jsonb_build_object('title', g.title, 'version', v.version_number, 'versionId', v.id));
  return jsonb_build_object('id', g.id, 'status', g.status, 'version', v.version_number, 'versionId', v.id, 'revision', g.revision, 'already', false);
end;
$$;

create or replace function public.admin_guide_discard_draft(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('guides.edit');
  g public.guides; v public.guide_versions;
begin
  select * into g from public.guides x where x.id = p_id for update;
  if not found then raise exception 'guide_not_found' using errcode = 'no_data_found'; end if;
  select * into v from public.guide_versions x where x.guide_id = g.id and x.status = 'draft' for update;
  if not found then raise exception 'no_draft' using errcode = 'restrict_violation'; end if;
  if g.published_version_id is null then raise exception 'cannot_discard_first_draft' using errcode = 'restrict_violation'; end if;
  update public.guide_versions x set status = 'discarded', updated_by = v_admin where x.id = v.id;
  update public.guides x set revision = x.revision + 1, updated_by = v_admin where x.id = g.id returning * into g;
  perform private.log_admin_activity('guide_discard_draft', 'guides', g.id::text, null, jsonb_build_object('version', v.version_number));
  return jsonb_build_object('id', g.id, 'revision', g.revision);
end;
$$;

create or replace function public.admin_guide_archive(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('guides.archive');
  g public.guides;
begin
  select * into g from public.guides x where x.id = p_id for update;
  if not found then raise exception 'guide_not_found' using errcode = 'no_data_found'; end if;
  if g.status = 'archived' then return jsonb_build_object('id', g.id, 'status', g.status, 'already', true); end if;
  update public.guides x set status = 'archived', is_published = false, archived_at = now(), archived_by = v_admin, revision = x.revision + 1, updated_by = v_admin
   where x.id = g.id returning * into g;
  perform private.log_admin_activity('guide_archive', 'guides', g.id::text, jsonb_build_object('status', 'previous'), jsonb_build_object('title', g.title, 'status', g.status));
  return jsonb_build_object('id', g.id, 'status', g.status, 'already', false);
end;
$$;

-- Restoring never republishes by itself: the guide becomes a draft (with a draft copy of its latest content) that must be published again.
create or replace function public.admin_guide_restore(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('guides.archive');
  g public.guides; v public.guide_versions; s public.guide_versions;
begin
  select * into g from public.guides x where x.id = p_id for update;
  if not found then raise exception 'guide_not_found' using errcode = 'no_data_found'; end if;
  if g.status <> 'archived' then raise exception 'guide_not_archived' using errcode = 'restrict_violation'; end if;
  select * into v from public.guide_versions x where x.guide_id = g.id and x.status = 'draft';
  if not found then
    select * into s from public.guide_versions x where x.guide_id = g.id and x.status = 'published' order by x.version_number desc limit 1;
    if not found then raise exception 'no_draft' using errcode = 'restrict_violation'; end if;
    insert into public.guide_versions (guide_id, version_number, status, title, summary, content, category_id, kind, audience, change_note, created_by, updated_by)
    values (g.id, (select max(x.version_number) + 1 from public.guide_versions x where x.guide_id = g.id), 'draft', s.title, s.summary, s.content, s.category_id, s.kind, s.audience,
            'Restored from archive', v_admin, v_admin);
  end if;
  update public.guides x set status = 'draft', is_published = false, archived_at = null, archived_by = null, revision = x.revision + 1, updated_by = v_admin
   where x.id = g.id returning * into g;
  perform private.log_admin_activity('guide_restore', 'guides', g.id::text, null, jsonb_build_object('title', g.title, 'status', g.status));
  return jsonb_build_object('id', g.id, 'status', g.status, 'revision', g.revision);
end;
$$;

-- Copy an earlier version into a NEW draft (never over an existing draft, never over a published version).
create or replace function public.admin_guide_restore_version(p_id uuid, p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('guides.edit');
  g public.guides; s public.guide_versions; v public.guide_versions;
begin
  select * into g from public.guides x where x.id = p_id for update;
  if not found then raise exception 'guide_not_found' using errcode = 'no_data_found'; end if;
  if g.status = 'archived' then raise exception 'guide_archived' using errcode = 'restrict_violation'; end if;
  select * into s from public.guide_versions x where x.id = p_version_id and x.guide_id = g.id and x.status = 'published';
  if not found then raise exception 'version_not_found' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.guide_versions x where x.guide_id = g.id and x.status = 'draft') then raise exception 'draft_exists' using errcode = 'restrict_violation'; end if;
  insert into public.guide_versions (guide_id, version_number, status, title, summary, content, category_id, kind, audience, change_note, created_by, updated_by)
  values (g.id, (select max(x.version_number) + 1 from public.guide_versions x where x.guide_id = g.id), 'draft', s.title, s.summary, s.content, s.category_id, s.kind, s.audience,
          left('Restored from version ' || s.version_number, 300), v_admin, v_admin) returning * into v;
  update public.guides x set revision = x.revision + 1, updated_by = v_admin where x.id = g.id returning * into g;
  perform private.log_admin_activity('guide_restore_version', 'guides', g.id::text, null, jsonb_build_object('fromVersion', s.version_number, 'newVersion', v.version_number));
  return jsonb_build_object('id', g.id, 'versionId', v.id, 'version', v.version_number, 'revision', g.revision);
end;
$$;

create or replace function public.admin_guide_list(p_status text default null, p_category uuid default null, p_kind text default null, p_search text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50); v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 100000);
        v_q text := nullif(btrim(left(coalesce(p_search, ''), 100)), ''); v_total bigint; v_items jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.has_any_admin_permission(array['guides.view', 'guides.manage']) then raise exception 'missing_admin_permission' using errcode = '42501'; end if;
  if p_status is not null and p_status not in ('draft', 'published', 'archived') then raise exception 'invalid_filter' using errcode = 'check_violation'; end if;
  if p_kind is not null and p_kind not in ('guide', 'faq') then raise exception 'invalid_filter' using errcode = 'check_violation'; end if;
  if v_q is not null then v_q := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  select count(*) into v_total from public.guides g
   where (p_status is null or g.status = p_status) and (p_category is null or g.category_id = p_category) and (p_kind is null or g.kind = p_kind)
     and (v_q is null or g.title ilike v_q escape '\' or g.slug ilike v_q escape '\');
  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at desc), '[]'::jsonb) into v_items from (
    select g.id, g.title, g.slug, g.kind, g.status, g.audience, g.revision, g.published_at, g.updated_at, c.name as category_name,
           exists (select 1 from public.guide_versions v where v.guide_id = g.id and v.status = 'draft') as has_draft,
           (select max(v.version_number) from public.guide_versions v where v.guide_id = g.id) as latest_version,
           (select v.published_at from public.guide_versions v where v.id = g.published_version_id) as last_published_at
      from public.guides g join public.guide_categories c on c.id = g.category_id
     where (p_status is null or g.status = p_status) and (p_category is null or g.category_id = p_category) and (p_kind is null or g.kind = p_kind)
       and (v_q is null or g.title ilike v_q escape '\' or g.slug ilike v_q escape '\')
     order by g.updated_at desc, g.id limit v_limit offset v_offset) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'hasNext', v_offset + v_limit < v_total);
end;
$$;

create or replace function public.admin_guide_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare g public.guides; v_draft jsonb; v_pub jsonb; v_versions jsonb;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.has_any_admin_permission(array['guides.view', 'guides.manage']) then raise exception 'missing_admin_permission' using errcode = '42501'; end if;
  select * into g from public.guides x where x.id = p_id;
  if not found then raise exception 'guide_not_found' using errcode = 'no_data_found'; end if;
  select to_jsonb(v) into v_draft from public.guide_versions v where v.guide_id = g.id and v.status = 'draft';
  select to_jsonb(v) into v_pub from public.guide_versions v where v.id = g.published_version_id;
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version_number, 'status', v.status, 'title', v.title, 'changeNote', v.change_note,
           'createdAt', v.created_at, 'createdBy', (select p.username from public.profiles p where p.id = v.created_by),
           'publishedAt', v.published_at, 'publishedBy', (select p.username from public.profiles p where p.id = v.published_by)) order by v.version_number desc), '[]'::jsonb)
    into v_versions from public.guide_versions v where v.guide_id = g.id;
  return jsonb_build_object(
    'guide', jsonb_build_object('id', g.id, 'slug', g.slug, 'status', g.status, 'kind', g.kind, 'audience', g.audience, 'categoryId', g.category_id,
      'category', (select c.name from public.guide_categories c where c.id = g.category_id), 'revision', g.revision, 'publishedAt', g.published_at,
      'archivedAt', g.archived_at, 'createdAt', g.created_at, 'updatedAt', g.updated_at, 'neverPublished', g.published_version_id is null),
    'draft', v_draft, 'published', v_pub, 'versions', v_versions);
end;
$$;

create or replace function public.admin_guide_version_get(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v public.guide_versions;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.has_any_admin_permission(array['guides.view', 'guides.manage']) then raise exception 'missing_admin_permission' using errcode = '42501'; end if;
  select * into v from public.guide_versions x where x.id = p_version_id;
  if not found then raise exception 'version_not_found' using errcode = 'no_data_found'; end if;
  return jsonb_build_object('id', v.id, 'guideId', v.guide_id, 'version', v.version_number, 'status', v.status, 'title', v.title, 'summary', v.summary, 'content', v.content,
    'kind', v.kind, 'audience', v.audience, 'categoryId', v.category_id, 'category', (select c.name from public.guide_categories c where c.id = v.category_id),
    'changeNote', v.change_note, 'createdAt', v.created_at, 'createdBy', (select p.username from public.profiles p where p.id = v.created_by),
    'publishedAt', v.published_at, 'publishedBy', (select p.username from public.profiles p where p.id = v.published_by),
    'guideSlug', (select g.slug from public.guides g where g.id = v.guide_id));
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. User RPCs: Help Center. SECURITY INVOKER on purpose: the Phase 02 RLS policies (published + published category + audience)
--    apply on top of the explicit filters below. Search terms are escaped and bounded.
-- -----------------------------------------------------------------------------
create or replace function private.help_visible_guide(g public.guides)
returns boolean
language sql
stable
set search_path = ''
as $$
  select g.status = 'published' and g.is_published
     and exists (select 1 from public.guide_categories c where c.id = g.category_id and c.is_published)
     and (g.audience = 'all' or exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role::text = g.audience::text));
$$;
grant execute on function private.help_visible_guide(public.guides) to authenticated;

create or replace function public.help_categories()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.sort_order, x.name) from (
    select c.id, c.slug, c.name, c.description, c.sort_order,
           (select count(*) from public.guides g where g.category_id = c.id and g.kind = 'guide' and private.help_visible_guide(g)) as guide_count,
           (select count(*) from public.guides g where g.category_id = c.id and g.kind = 'faq' and private.help_visible_guide(g)) as faq_count
      from public.guide_categories c where c.is_published) x), '[]'::jsonb);
end;
$$;

create or replace function public.help_guides_list(p_q text default null, p_category text default null, p_kind text default null, p_limit integer default 12, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 30); v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 10000);
  v_terms text[]; v_pats text[]; v_total bigint; v_items jsonb; v_cat text := nullif(lower(btrim(coalesce(p_category, ''))), '');
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if p_kind is not null and p_kind not in ('guide', 'faq') then raise exception 'invalid_filter' using errcode = 'check_violation'; end if;
  if v_cat is not null and (v_cat !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_cat) > 80) then raise exception 'invalid_filter' using errcode = 'check_violation'; end if;
  select coalesce(array_agg(t), '{}') into v_terms from (
    select left(t, 40) as t from regexp_split_to_table(lower(btrim(left(coalesce(p_q, ''), 100))), '\s+') t where t <> '' limit 5) s;
  select coalesce(array_agg('%' || replace(replace(replace(t, '\', '\\'), '%', '\%'), '_', '\_') || '%'), '{}') into v_pats from unnest(v_terms) t;
  select count(*) into v_total from public.guides g join public.guide_categories c on c.id = g.category_id
   where private.help_visible_guide(g) and (p_kind is null or g.kind = p_kind) and (v_cat is null or c.slug = v_cat)
     and not exists (select 1 from unnest(v_pats) pat where not (g.title ilike pat escape '\' or g.summary ilike pat escape '\' or g.content ilike pat escape '\'));
  select coalesce(jsonb_agg(to_jsonb(x) order by x.rank desc, x.sort_order, x.title), '[]'::jsonb) into v_items from (
    select g.id, g.slug, g.title, g.summary, g.kind, g.sort_order, c.slug as category_slug, c.name as category_name, g.published_at,
           g.last_published_at as updated_at,
           (select count(*) from unnest(v_pats) pat where g.title ilike pat escape '\') * 2 + (select count(*) from unnest(v_pats) pat where g.summary ilike pat escape '\') as rank
      from public.guides g join public.guide_categories c on c.id = g.category_id
     where private.help_visible_guide(g) and (p_kind is null or g.kind = p_kind) and (v_cat is null or c.slug = v_cat)
       and not exists (select 1 from unnest(v_pats) pat where not (g.title ilike pat escape '\' or g.summary ilike pat escape '\' or g.content ilike pat escape '\'))
     order by rank desc, g.sort_order, g.title, g.id limit v_limit offset v_offset) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'hasNext', v_offset + v_limit < v_total);
end;
$$;

create or replace function public.help_guide_get(p_slug text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare g public.guides; v_slug text := lower(btrim(coalesce(p_slug, ''))); c public.guide_categories;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 80 then return null; end if;
  select * into g from public.guides x where x.slug = v_slug;
  if not found or not private.help_visible_guide(g) then return null; end if;
  select * into c from public.guide_categories x where x.id = g.category_id;
  return jsonb_build_object('id', g.id, 'slug', g.slug, 'title', g.title, 'summary', g.summary, 'content', g.content, 'kind', g.kind,
    'category', jsonb_build_object('slug', c.slug, 'name', c.name), 'publishedAt', g.published_at, 'updatedAt', coalesce(g.last_published_at, g.published_at), 'version', g.current_version,
    'related', coalesce((select jsonb_agg(jsonb_build_object('slug', r.slug, 'title', r.title, 'summary', r.summary) order by r.sort_order, r.title) from (
        select y.slug, y.title, y.summary, y.sort_order from public.guides y
         where y.category_id = g.category_id and y.id <> g.id and y.kind = 'guide' and private.help_visible_guide(y) order by y.sort_order, y.title limit 5) r), '[]'::jsonb));
end;
$$;

create or replace function public.help_faq()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.cat_order, x.category_name, x.sort_order, x.title) from (
    select g.id, g.slug, g.title as question, g.content as answer, g.sort_order, c.slug as category_slug, c.name as category_name, c.sort_order as cat_order, g.title,
           g.last_published_at as updated_at
      from public.guides g join public.guide_categories c on c.id = g.category_id
     where g.kind = 'faq' and private.help_visible_guide(g) order by c.sort_order, c.name, g.sort_order, g.title limit 300) x), '[]'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- 10. Rules: state helpers
-- -----------------------------------------------------------------------------
create or replace function private.rule_effective_version(p_rule uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select v.id from public.platform_rule_versions v
   where v.rule_id = p_rule and v.status = 'published' and v.effective_at <= now()
   order by v.version_number desc limit 1;
$$;
create or replace function private.rule_upcoming_version(p_rule uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select v.id from public.platform_rule_versions v
   where v.rule_id = p_rule and v.status = 'published' and v.effective_at > now()
   order by v.version_number asc limit 1;
$$;
revoke all on function private.rule_effective_version(uuid) from public, anon, authenticated, service_role;
revoke all on function private.rule_upcoming_version(uuid) from public, anon, authenticated, service_role;

-- Compact JSON of one version for users (content optional) with the caller's own acknowledgement.
create or replace function private.rule_version_json(p_version uuid, p_user uuid, p_with_content boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', v.id, 'ruleId', v.rule_id, 'versionNumber', v.version_number, 'title', v.title, 'changeSummary', v.change_summary,
    'isImportant', v.is_important, 'effectiveAt', v.effective_at, 'publishedAt', v.published_at,
    'state', case when v.effective_at > now() then 'upcoming' when v.id = private.rule_effective_version(v.rule_id) then 'current' else 'superseded' end,
    'isNew', v.published_at > now() - interval '30 days',
    'acknowledgedAt', (select a.acknowledged_at from public.rule_acknowledgements a where a.rule_version_id = v.id and a.user_id = p_user))
    || case when p_with_content then jsonb_build_object('content', v.content) else '{}'::jsonb end
  from public.platform_rule_versions v where v.id = p_version;
$$;
revoke all on function private.rule_version_json(uuid, uuid, boolean) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 11. Rule-change notification: ONE Phase 08 announcement per important rule version (idempotent), linking to the exact version
-- -----------------------------------------------------------------------------
create or replace function private.rule_notify(p_version_id uuid, p_actor uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.platform_rule_versions; a public.announcements; v_title text; v_body text;
begin
  select * into v from public.platform_rule_versions x where x.id = p_version_id and x.status = 'published' and x.is_important;
  if not found then return null; end if;
  select * into a from public.announcements x where x.source_rule_version_id = v.id;
  if found then return a.id; end if;                      -- repeated publish request: the notification already exists
  v_title := left('AL Task Rules updated: ' || v.title, 120);
  v_body := left('Version ' || v.version_number || ' of "' || v.title || '" was published. It takes effect on ' || to_char(v.effective_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC.'
                 || case when btrim(v.change_summary) <> '' then ' What changed: ' || v.change_summary else '' end
                 || ' Please read it and acknowledge it on the Rules page.', 2000);
  insert into public.announcements (title, body, is_important, target_all, status, created_by, updated_by, link_destination, source_rule_version_id)
  values (v_title, v_body, true, true, 'draft', p_actor, p_actor, '/account/rules/' || v.id::text, v.id)
  on conflict (source_rule_version_id) where source_rule_version_id is not null do nothing
  returning * into a;
  if a.id is null then select x.id into a.id from public.announcements x where x.source_rule_version_id = v.id; return a.id; end if;
  perform private.announcement_log(a.id, p_actor, 'created', null, 'draft', jsonb_build_object('title', a.title, 'source', 'rule_version', 'ruleVersionId', v.id));
  perform private.announcement_begin_publish(a.id, p_actor, 'publish_requested_by_rule_publication');
  perform private.announcement_process_batch(a.id, 200);    -- first bounded step; the scheduler / Announcements page continue the delivery
  return a.id;
end;
$$;
revoke all on function private.rule_notify(uuid, uuid) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 12. Admin RPCs: rules
-- -----------------------------------------------------------------------------
create or replace function public.admin_rule_save(
  p_rule_id uuid, p_slug text, p_title text, p_content text, p_change_summary text, p_important boolean, p_effective_at timestamptz, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission(case when p_rule_id is null then 'rules.create' else 'rules.edit' end);
  r public.platform_rules; v public.platform_rule_versions;
  v_title text := private.content_clean(p_title); v_content text := private.content_clean(p_content); v_sum text := private.content_clean(p_change_summary);
  v_slug text := lower(btrim(coalesce(p_slug, '')));
begin
  if char_length(v_title) not between 3 and 120 then raise exception 'invalid_title' using errcode = 'check_violation'; end if;
  if char_length(v_content) not between 20 and 60000 then raise exception 'invalid_content' using errcode = 'check_violation'; end if;
  if char_length(v_sum) > 500 then raise exception 'invalid_change_summary' using errcode = 'check_violation'; end if;
  if not (private.content_is_safe(v_title) and private.content_is_safe(v_content) and private.content_is_safe(v_sum)) then raise exception 'unsafe_content' using errcode = 'check_violation'; end if;
  if p_effective_at is not null and p_effective_at > now() + interval '366 days' then raise exception 'effective_too_far' using errcode = 'check_violation'; end if;

  if p_rule_id is null then
    if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) > 80 then raise exception 'invalid_slug' using errcode = 'check_violation'; end if;
    begin
      insert into public.platform_rules (slug, title) values (v_slug, v_title) returning * into r;
    exception when unique_violation then
      raise exception 'slug_taken' using errcode = 'unique_violation';
    end;
    insert into public.platform_rule_versions (rule_id, version_number, title, content, status, change_summary, is_important, effective_at, created_by, updated_by)
    values (r.id, 1, v_title, v_content, 'draft', v_sum, coalesce(p_important, false), p_effective_at, v_admin, v_admin) returning * into v;
    perform private.log_admin_activity('rule_create', 'platform_rules', r.id::text, null, jsonb_build_object('slug', r.slug, 'title', r.title, 'version', 1));
    return jsonb_build_object('ruleId', r.id, 'versionId', v.id, 'version', 1, 'revision', v.revision);
  end if;

  select * into r from public.platform_rules x where x.id = p_rule_id for update;      -- serialises every change to this rule set
  if not found then raise exception 'rule_not_found' using errcode = 'no_data_found'; end if;
  select * into v from public.platform_rule_versions x where x.rule_id = r.id and x.status = 'draft' for update;
  if found then
    if p_expected_revision is not null and p_expected_revision <> v.revision then raise exception 'rule_changed' using errcode = '40001'; end if;
    update public.platform_rule_versions x set title = v_title, content = v_content, change_summary = v_sum, is_important = coalesce(p_important, false),
           effective_at = p_effective_at, revision = x.revision + 1, updated_by = v_admin where x.id = v.id returning * into v;
  else
    if char_length(v_sum) < 3 then raise exception 'invalid_change_summary' using errcode = 'check_violation'; end if;   -- a new revision must say what changed
    insert into public.platform_rule_versions (rule_id, version_number, title, content, status, change_summary, is_important, effective_at, created_by, updated_by)
    values (r.id, (select coalesce(max(x.version_number), 0) + 1 from public.platform_rule_versions x where x.rule_id = r.id), v_title, v_content, 'draft', v_sum,
            coalesce(p_important, false), p_effective_at, v_admin, v_admin) returning * into v;
  end if;
  perform private.log_admin_activity('rule_draft_save', 'platform_rules', r.id::text, null, jsonb_build_object('version', v.version_number, 'versionId', v.id, 'important', v.is_important));
  return jsonb_build_object('ruleId', r.id, 'versionId', v.id, 'version', v.version_number, 'revision', v.revision);
end;
$$;

create or replace function public.admin_rule_publish(p_version_id uuid, p_effective_at timestamptz default null, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('rules.publish');
  r public.platform_rules; v public.platform_rule_versions; p public.platform_rule_versions; v_eff timestamptz; v_ann uuid;
begin
  select x.rule_id into v.rule_id from public.platform_rule_versions x where x.id = p_version_id;
  if v.rule_id is null then raise exception 'rule_version_not_found' using errcode = 'no_data_found'; end if;
  select * into r from public.platform_rules x where x.id = v.rule_id for update;      -- one publication at a time per rule set
  select * into v from public.platform_rule_versions x where x.id = p_version_id for update;
  if v.status = 'published' then
    return jsonb_build_object('id', v.id, 'version', v.version_number, 'effectiveAt', v.effective_at, 'publishedAt', v.published_at, 'already', true,
      'announcementId', (select a.id from public.announcements a where a.source_rule_version_id = v.id));
  end if;
  if v.status <> 'draft' then raise exception 'rule_version_not_publishable' using errcode = 'restrict_violation'; end if;
  if p_expected_revision is not null and p_expected_revision <> v.revision then raise exception 'rule_changed' using errcode = '40001'; end if;
  if not r.is_active then raise exception 'rule_inactive' using errcode = 'restrict_violation'; end if;
  v_eff := coalesce(p_effective_at, v.effective_at, now());
  if v_eff < now() - interval '1 minute' then raise exception 'effective_in_past' using errcode = 'check_violation'; end if;
  if v_eff > now() + interval '366 days' then raise exception 'effective_too_far' using errcode = 'check_violation'; end if;
  v_eff := greatest(v_eff, now());
  select * into p from public.platform_rule_versions x where x.rule_id = r.id and x.status = 'published' order by x.version_number desc limit 1;
  if found then
    if v_eff < p.effective_at then raise exception 'effective_before_previous' using errcode = 'check_violation'; end if;
    if p.title = v.title and p.content = v.content then raise exception 'no_changes' using errcode = 'restrict_violation'; end if;
  end if;
  update public.platform_rule_versions x set status = 'published', is_published = true, published_at = now(), effective_at = v_eff, published_by = v_admin, updated_by = v_admin
   where x.id = v.id returning * into v;
  update public.platform_rules x set title = v.title where x.id = r.id;
  if v.is_important then v_ann := private.rule_notify(v.id, v_admin); end if;
  perform private.log_admin_activity('rule_publish', 'platform_rule_versions', v.id::text, null,
    jsonb_build_object('ruleId', r.id, 'slug', r.slug, 'version', v.version_number, 'effectiveAt', v.effective_at, 'important', v.is_important, 'announcementId', v_ann));
  return jsonb_build_object('id', v.id, 'version', v.version_number, 'effectiveAt', v.effective_at, 'publishedAt', v.published_at, 'already', false, 'announcementId', v_ann);
end;
$$;

create or replace function public.admin_rule_discard_draft(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('rules.edit');
  r public.platform_rules; v public.platform_rule_versions;
begin
  select x.rule_id into v.rule_id from public.platform_rule_versions x where x.id = p_version_id;
  if v.rule_id is null then raise exception 'rule_version_not_found' using errcode = 'no_data_found'; end if;
  select * into r from public.platform_rules x where x.id = v.rule_id for update;
  select * into v from public.platform_rule_versions x where x.id = p_version_id for update;
  if v.status <> 'draft' then raise exception 'rule_version_not_publishable' using errcode = 'restrict_violation'; end if;
  update public.platform_rule_versions x set status = 'discarded', updated_by = v_admin where x.id = v.id;
  perform private.log_admin_activity('rule_draft_discard', 'platform_rules', r.id::text, null, jsonb_build_object('version', v.version_number, 'versionId', v.id));
  return jsonb_build_object('ruleId', r.id, 'discarded', true);
end;
$$;

create or replace function public.admin_rule_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.has_any_admin_permission(array['rules.view', 'rules.manage']) then raise exception 'missing_admin_permission' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.title) from (
    select r.id, r.slug, r.title, r.is_active, r.updated_at,
           (select v.version_number from public.platform_rule_versions v where v.id = private.rule_effective_version(r.id)) as current_version,
           (select v.effective_at from public.platform_rule_versions v where v.id = private.rule_effective_version(r.id)) as current_effective_at,
           (select v.version_number from public.platform_rule_versions v where v.id = private.rule_upcoming_version(r.id)) as upcoming_version,
           (select v.effective_at from public.platform_rule_versions v where v.id = private.rule_upcoming_version(r.id)) as upcoming_effective_at,
           (select v.version_number from public.platform_rule_versions v where v.rule_id = r.id and v.status = 'draft') as draft_version,
           (select count(*) from public.platform_rule_versions v where v.rule_id = r.id and v.status = 'published') as published_versions
      from public.platform_rules r) x), '[]'::jsonb);
end;
$$;

create or replace function public.admin_rule_get(p_rule_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare r public.platform_rules; v_can_ack boolean; v_cur uuid; v_up uuid;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.has_any_admin_permission(array['rules.view', 'rules.manage']) then raise exception 'missing_admin_permission' using errcode = '42501'; end if;
  select * into r from public.platform_rules x where x.id = p_rule_id;
  if not found then raise exception 'rule_not_found' using errcode = 'no_data_found'; end if;
  v_can_ack := private.has_admin_permission('rules.acknowledgements');
  v_cur := private.rule_effective_version(r.id); v_up := private.rule_upcoming_version(r.id);
  return jsonb_build_object(
    'rule', jsonb_build_object('id', r.id, 'slug', r.slug, 'title', r.title, 'isActive', r.is_active),
    'draft', (select to_jsonb(v) - 'rule_id' from public.platform_rule_versions v where v.rule_id = r.id and v.status = 'draft'),
    'current', (select to_jsonb(v) from public.platform_rule_versions v where v.id = v_cur),
    'versions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'version', v.version_number, 'status', v.status, 'title', v.title, 'changeSummary', v.change_summary, 'isImportant', v.is_important,
        'effectiveAt', v.effective_at, 'publishedAt', v.published_at, 'createdAt', v.created_at,
        'createdBy', (select p.username from public.profiles p where p.id = v.created_by), 'publishedBy', (select p.username from public.profiles p where p.id = v.published_by),
        'state', case when v.status <> 'published' then v.status when v.id = v_cur then 'current' when v.id = v_up or v.effective_at > now() then 'upcoming' else 'superseded' end,
        'acknowledgements', case when v_can_ack and v.status = 'published' then (select count(*) from public.rule_acknowledgements a where a.rule_version_id = v.id) end,
        'announcementId', (select a.id from public.announcements a where a.source_rule_version_id = v.id)) order by v.version_number desc)
      from public.platform_rule_versions v where v.rule_id = r.id), '[]'::jsonb));
end;
$$;

create or replace function public.admin_rule_version_get(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v public.platform_rule_versions;
begin
  if (select auth.uid()) is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not private.has_any_admin_permission(array['rules.view', 'rules.manage']) then raise exception 'missing_admin_permission' using errcode = '42501'; end if;
  select * into v from public.platform_rule_versions x where x.id = p_version_id;
  if not found then raise exception 'rule_version_not_found' using errcode = 'no_data_found'; end if;
  return jsonb_build_object('id', v.id, 'ruleId', v.rule_id, 'ruleSlug', (select r.slug from public.platform_rules r where r.id = v.rule_id), 'version', v.version_number,
    'status', v.status, 'title', v.title, 'content', v.content, 'changeSummary', v.change_summary, 'isImportant', v.is_important, 'effectiveAt', v.effective_at,
    'publishedAt', v.published_at, 'createdAt', v.created_at, 'revision', v.revision,
    'createdBy', (select p.username from public.profiles p where p.id = v.created_by), 'publishedBy', (select p.username from public.profiles p where p.id = v.published_by),
    'announcementId', (select a.id from public.announcements a where a.source_rule_version_id = v.id));
end;
$$;

-- -----------------------------------------------------------------------------
-- 13. User RPCs: Rules (identity = auth.uid(); nothing else is trusted)
-- -----------------------------------------------------------------------------
create or replace function public.my_rules_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user(); v_rules jsonb; v_pending integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'ruleId', r.id, 'slug', r.slug, 'title', r.title,
      'current', private.rule_version_json(private.rule_effective_version(r.id), v_uid, true),
      'upcoming', private.rule_version_json(private.rule_upcoming_version(r.id), v_uid, true),
      'versionCount', (select count(*) from public.platform_rule_versions v where v.rule_id = r.id and v.status = 'published' and v.published_at <= now())) order by r.title), '[]'::jsonb)
    into v_rules from public.platform_rules r
   where r.is_active and (private.rule_effective_version(r.id) is not null or private.rule_upcoming_version(r.id) is not null);
  select count(*) into v_pending from public.platform_rules r
   where r.is_active and (
        (private.rule_effective_version(r.id) is not null and not exists (select 1 from public.rule_acknowledgements a where a.user_id = v_uid and a.rule_version_id = private.rule_effective_version(r.id)))
     or (private.rule_upcoming_version(r.id) is not null and not exists (select 1 from public.rule_acknowledgements a where a.user_id = v_uid and a.rule_version_id = private.rule_upcoming_version(r.id))));
  return jsonb_build_object('rules', v_rules, 'pendingCount', v_pending);
end;
$$;

create or replace function public.my_rule_version_get(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user(); v public.platform_rule_versions; r public.platform_rules;
begin
  select * into v from public.platform_rule_versions x where x.id = p_version_id and x.status = 'published' and x.published_at <= now();
  if not found then return null; end if;
  select * into r from public.platform_rules x where x.id = v.rule_id and x.is_active;
  if not found then return null; end if;
  return private.rule_version_json(v.id, v_uid, true) || jsonb_build_object('ruleSlug', r.slug, 'ruleTitle', r.title,
    'previousId', (select x.id from public.platform_rule_versions x where x.rule_id = v.rule_id and x.status = 'published' and x.version_number < v.version_number order by x.version_number desc limit 1),
    'nextId', (select x.id from public.platform_rule_versions x where x.rule_id = v.rule_id and x.status = 'published' and x.version_number > v.version_number order by x.version_number asc limit 1));
end;
$$;

create or replace function public.my_rule_history(p_rule_id uuid default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user(); v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50); v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 10000);
        v_total bigint; v_items jsonb;
begin
  select count(*) into v_total from public.platform_rule_versions v join public.platform_rules r on r.id = v.rule_id and r.is_active
   where v.status = 'published' and v.published_at <= now() and (p_rule_id is null or v.rule_id = p_rule_id);
  select coalesce(jsonb_agg(x.j order by x.pub desc, x.num desc), '[]'::jsonb) into v_items from (
    select private.rule_version_json(v.id, v_uid, false) || jsonb_build_object('ruleSlug', r.slug, 'ruleTitle', r.title) as j, v.published_at as pub, v.version_number as num
      from public.platform_rule_versions v join public.platform_rules r on r.id = v.rule_id and r.is_active
     where v.status = 'published' and v.published_at <= now() and (p_rule_id is null or v.rule_id = p_rule_id)
     order by v.published_at desc, v.version_number desc limit v_limit offset v_offset) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'hasNext', v_offset + v_limit < v_total);
end;
$$;

-- The caller acknowledges one EXACT version. Only the current or an upcoming published version can be acknowledged; an old version cannot.
create or replace function public.my_acknowledge_rule(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user(); v public.platform_rule_versions; v_state text; v_at timestamptz; v_new boolean := false;
begin
  if not exists (select 1 from public.profiles p where p.id = v_uid and p.account_status in ('active', 'restricted')) then raise exception 'account_not_active' using errcode = '42501'; end if;
  select * into v from public.platform_rule_versions x where x.id = p_version_id and x.status = 'published' and x.published_at <= now()
     and exists (select 1 from public.platform_rules r where r.id = x.rule_id and r.is_active);
  if not found then raise exception 'rule_version_not_found' using errcode = 'no_data_found'; end if;
  v_state := case when v.effective_at > now() then 'upcoming' when v.id = private.rule_effective_version(v.rule_id) then 'current' else 'superseded' end;
  if v_state = 'superseded' then raise exception 'rule_version_superseded' using errcode = 'restrict_violation'; end if;
  insert into public.rule_acknowledgements (user_id, rule_id, rule_version_id) values (v_uid, v.rule_id, v.id)
  on conflict (user_id, rule_version_id) do nothing returning acknowledged_at into v_at;
  if v_at is not null then v_new := true;
  else select a.acknowledged_at into v_at from public.rule_acknowledgements a where a.user_id = v_uid and a.rule_version_id = v.id; end if;
  return jsonb_build_object('versionId', v.id, 'acknowledgedAt', v_at, 'alreadyAcknowledged', not v_new);
end;
$$;

create or replace function public.my_rule_acknowledgements(p_limit integer default 20, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := private.require_user(); v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50); v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 10000);
        v_total bigint; v_items jsonb;
begin
  select count(*) into v_total from public.rule_acknowledgements a where a.user_id = v_uid;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.acknowledged_at desc, x.version_number desc, x.id), '[]'::jsonb) into v_items from (
    select a.id, a.acknowledged_at, v.id as version_id, v.version_number, v.title, v.effective_at, r.slug as rule_slug, r.title as rule_title,
           case when v.effective_at > now() then 'upcoming' when v.id = private.rule_effective_version(v.rule_id) then 'current' else 'superseded' end as state
      from public.rule_acknowledgements a join public.platform_rule_versions v on v.id = a.rule_version_id join public.platform_rules r on r.id = a.rule_id
     where a.user_id = v_uid order by a.acknowledged_at desc, v.version_number desc, a.id limit v_limit offset v_offset) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'hasNext', v_offset + v_limit < v_total);
end;
$$;

-- -----------------------------------------------------------------------------
-- 14. Grants + comments (every public function documents its caller)
-- -----------------------------------------------------------------------------
do $grants$
declare f text;
begin
  foreach f in array array[
    'admin_guide_category_save(uuid,text,text,text,integer,boolean)', 'admin_guide_category_list()',
    'admin_guide_save(uuid,uuid,text,text,text,text,text,text,text,integer)', 'admin_guide_publish(uuid,integer)', 'admin_guide_discard_draft(uuid)',
    'admin_guide_archive(uuid)', 'admin_guide_restore(uuid)', 'admin_guide_restore_version(uuid,uuid)', 'admin_guide_list(text,uuid,text,text,integer,integer)',
    'admin_guide_get(uuid)', 'admin_guide_version_get(uuid)',
    'help_categories()', 'help_guides_list(text,text,text,integer,integer)', 'help_guide_get(text)', 'help_faq()',
    'admin_rule_save(uuid,text,text,text,text,boolean,timestamptz,integer)', 'admin_rule_publish(uuid,timestamptz,integer)', 'admin_rule_discard_draft(uuid)',
    'admin_rule_list()', 'admin_rule_get(uuid)', 'admin_rule_version_get(uuid)',
    'my_rules_overview()', 'my_rule_version_get(uuid)', 'my_rule_history(uuid,integer,integer)', 'my_acknowledge_rule(uuid)', 'my_rule_acknowledgements(integer,integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end
$grants$;
comment on function public.admin_guide_category_save(uuid, text, text, text, integer, boolean) is 'RPC (admin: guides.categories): create or edit a guide category.';
comment on function public.admin_guide_category_list() is 'RPC (admin: guides.view): categories with guide counts.';
comment on function public.admin_guide_save(uuid, uuid, text, text, text, text, text, text, text, integer) is 'RPC (admin: guides.create / guides.edit): create a guide or save its single open draft. Published versions are never changed.';
comment on function public.admin_guide_publish(uuid, integer) is 'RPC (admin: guides.publish): publish the open draft as a new immutable version. Repeating the call is harmless.';
comment on function public.admin_guide_discard_draft(uuid) is 'RPC (admin: guides.edit): discard the open draft of an already published guide.';
comment on function public.admin_guide_archive(uuid) is 'RPC (admin: guides.archive): hide a guide from users. History is kept.';
comment on function public.admin_guide_restore(uuid) is 'RPC (admin: guides.archive): bring an archived guide back as a draft; it must be published again.';
comment on function public.admin_guide_restore_version(uuid, uuid) is 'RPC (admin: guides.edit): copy an earlier published version into a new draft.';
comment on function public.admin_guide_list(text, uuid, text, text, integer, integer) is 'RPC (admin: guides.view): guides with status and draft flag.';
comment on function public.admin_guide_get(uuid) is 'RPC (admin: guides.view): one guide with its draft, published version and version list.';
comment on function public.admin_guide_version_get(uuid) is 'RPC (admin: guides.view): the full content of one version.';
comment on function public.help_categories() is 'RPC (authenticated): published categories with the number of guides / FAQ entries the caller may see.';
comment on function public.help_guides_list(text, text, text, integer, integer) is 'RPC (authenticated, SECURITY INVOKER): visible published guides, bounded search over title / summary / content, category filter, paginated.';
comment on function public.help_guide_get(text) is 'RPC (authenticated, SECURITY INVOKER): one visible published guide by slug, or null.';
comment on function public.help_faq() is 'RPC (authenticated, SECURITY INVOKER): visible published FAQ entries.';
comment on function public.admin_rule_save(uuid, text, text, text, text, boolean, timestamptz, integer) is 'RPC (admin: rules.create / rules.edit): create a rule set or save its single open draft.';
comment on function public.admin_rule_publish(uuid, timestamptz, integer) is 'RPC (admin: rules.publish): publish a draft as an immutable version with an effective date; an important version creates one announcement. Repeating is harmless.';
comment on function public.admin_rule_discard_draft(uuid) is 'RPC (admin: rules.edit): discard an unpublished draft (kept as a record).';
comment on function public.admin_rule_list() is 'RPC (admin: rules.view): rule sets with current / upcoming / draft versions.';
comment on function public.admin_rule_get(uuid) is 'RPC (admin: rules.view): one rule set with every version; acknowledgement counts need rules.acknowledgements.';
comment on function public.admin_rule_version_get(uuid) is 'RPC (admin: rules.view): the full content of one rule version.';
comment on function public.my_rules_overview() is 'RPC (authenticated): current and upcoming version of every active rule with the caller''s acknowledgement.';
comment on function public.my_rule_version_get(uuid) is 'RPC (authenticated): one published rule version (exact content) with the caller''s acknowledgement, or null.';
comment on function public.my_rule_history(uuid, integer, integer) is 'RPC (authenticated): published versions, newest first, paginated.';
comment on function public.my_acknowledge_rule(uuid) is 'RPC (authenticated): acknowledge ONE exact current or upcoming version as the caller. Repeating is harmless.';
comment on function public.my_rule_acknowledgements(integer, integer) is 'RPC (authenticated): the caller''s own acknowledgement history.';
comment on table public.guide_versions is 'Phase 09: immutable history of every guide revision (draft -> published | discarded).';
comment on table public.rule_acknowledgements is 'Phase 09: append-only record of a user acknowledging one exact rule version.';
