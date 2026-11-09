-- =============================================================================
-- AL Task - Phase 02 / Migration 3 of 10
-- Network catalogue, services and instruction templates.
-- No services and no prices are seeded: they are managed by Admin later.
-- =============================================================================

create table public.networks (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  slug        text not null unique,
  logo_url    text,
  sort_order  integer not null default 0,
  is_enabled  boolean not null default true,
  -- Account-verification requirement: how many PUBLIC posts the profile must show.
  -- Default 3 (AL Task rule). 0 = documented exception for networks where an ordinary
  -- personal account has no public posts (see docs/database-architecture.md section 10).
  -- Changing it only affects FUTURE evidence; each evidence row snapshots the value used.
  min_public_posts smallint not null default 3,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint networks_min_public_posts_range check (min_public_posts between 0 and 10),
  constraint networks_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint networks_name_not_blank check (btrim(name) <> '')
);

create index networks_sort_order_idx on public.networks (sort_order);
create index networks_enabled_idx on public.networks (is_enabled);

create trigger networks_set_updated_at
  before update on public.networks
  for each row execute function private.set_updated_at();

-- Prices are per 1000 tasks. numeric(12,4) keeps every derived per-task and
-- per-campaign amount exactly representable in numeric(20,8) ledger columns.
create table public.services (
  id                          uuid primary key default gen_random_uuid(),
  network_id                  uuid not null references public.networks (id) on delete restrict,
  service_name                text not null,
  service_slug                text not null,
  service_category            text not null,
  advertiser_price_per_1000   numeric(12,4) not null,
  worker_reward_per_1000      numeric(12,4) not null,
  platform_commission_per_1000 numeric(12,4) not null,
  -- NOTE (audit fix): there is intentionally NO review_mode column here.
  -- Review mode is a property of the campaign TYPE (regular = automatic,
  -- pro = manual) and is enforced on public.campaigns, never configured per service.
  is_enabled                  boolean not null default true,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),

  constraint services_network_slug_key unique (network_id, service_slug),
  constraint services_slug_format check (service_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint services_name_not_blank check (btrim(service_name) <> '' and btrim(service_category) <> ''),
  constraint services_prices_valid check (
    advertiser_price_per_1000 > 0
    and worker_reward_per_1000 > 0
    and platform_commission_per_1000 >= 0
  ),
  -- Assumption A-03 (docs): the advertiser price is fully split between the
  -- worker reward and the platform commission.
  constraint services_price_split check (
    advertiser_price_per_1000 = worker_reward_per_1000 + platform_commission_per_1000
  )
);

create index services_network_id_idx on public.services (network_id);
create index services_enabled_idx on public.services (is_enabled);
create index services_category_idx on public.services (service_category);

create trigger services_set_updated_at
  before update on public.services
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Instruction templates: IMMUTABLE REVISIONS.
--   * Every row is one revision (service_id, version). Content never changes.
--   * Editing = inserting a NEW revision (public.admin_save_instruction_template).
--   * Exactly one revision per service may be current (is_active = true).
--   * The only permitted UPDATE is retiring a revision (is_active true -> false).
--   * Launched campaigns keep their own copy (campaigns.instructions_snapshot) and
--     a reference to the exact revision row they used, so history stays traceable.
-- -----------------------------------------------------------------------------
create table public.service_instruction_templates (
  id            uuid primary key default gen_random_uuid(),
  service_id    uuid not null references public.services (id) on delete restrict,
  title         text not null,
  instructions  text not null,
  version       integer not null,
  is_active     boolean not null default true,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint sit_version_positive check (version > 0),
  constraint sit_text_not_blank check (btrim(title) <> '' and btrim(instructions) <> ''),
  constraint sit_service_version_key unique (service_id, version)
);

-- At most one current (active) revision per service.
create unique index sit_one_active_per_service on public.service_instruction_templates (service_id) where is_active;
create index sit_created_by_idx on public.service_instruction_templates (created_by) where created_by is not null;

create trigger sit_set_updated_at
  before update on public.service_instruction_templates
  for each row execute function private.set_updated_at();

-- Auto-number revisions. The parent service row is locked first so two
-- concurrent inserts for one service cannot compute the same number.
create or replace function private.set_template_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.services s where s.id = new.service_id for no key update;
  if new.version is null then
    select coalesce(max(t.version), 0) + 1
      into new.version
      from public.service_instruction_templates t
     where t.service_id = new.service_id;
  end if;
  return new;
end;
$$;

create trigger sit_set_version
  before insert on public.service_instruction_templates
  for each row execute function private.set_template_version();

-- Revisions are immutable: only retiring a revision is allowed. This applies to
-- every role, including the table owner and service_role.
create or replace function private.guard_template_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.service_id, new.title, new.instructions, new.version, new.created_by, new.created_at)
     is distinct from
     (old.id, old.service_id, old.title, old.instructions, old.version, old.created_by, old.created_at) then
    raise exception 'Instruction template revisions are immutable: create a new revision instead'
      using errcode = 'restrict_violation';
  end if;
  if new.is_active and not old.is_active then
    raise exception 'A retired template revision cannot be re-activated: create a new revision instead'
      using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger sit_guard_immutable
  before update on public.service_instruction_templates
  for each row execute function private.guard_template_immutable();

create trigger sit_no_delete
  before delete on public.service_instruction_templates
  for each row execute function private.prevent_mutation();

comment on table public.networks is 'Social network catalogue (20 seeded in seed.sql). Disabled networks are hidden from users.';
comment on table public.services is 'Per-network services. Prices are admin-managed; campaigns store their own snapshots.';
comment on table public.service_instruction_templates is 'Admin-authored instruction revisions. Immutable; editing inserts a new revision. One active (current) revision per service. Copied into campaigns as a snapshot at launch.';
