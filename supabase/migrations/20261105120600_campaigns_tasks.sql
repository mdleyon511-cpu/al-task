-- =============================================================================
-- AL Task - Phase 02 / Migration 6 of 10
-- Campaigns, targeting, Pro campaign details, task reservations, submissions,
-- reviews and internal task-issue reports.
--
-- Business rules enforced by constraints / indexes in this file:
--   * quantity 1..10,000; submitted_count never exceeds quantity_total
--   * budget = quantity x price snapshot / 1000 (checked, exact)
--   * price + instruction snapshots are immutable once launched
--   * one active reservation per worker; one submission per worker+campaign
--   * review mode follows campaign type: regular = automatic, pro = manual (CHECK)
--   * every submission carries exactly one non-blank screenshot path (NOT NULL + CHECK)
--   * campaign capacity: submitted_count + unexpired active reservations <= quantity_total
--     - held capacity can only INCREASE by inserting an ACTIVE reservation; that insert is
--       checked by a BEFORE INSERT trigger under a campaign row lock;
--     - a BEFORE UPDATE guard makes every UPDATE unable to increase held capacity:
--       reserved_at is immutable, expires_at can only be shortened, and a non-active
--       reservation can never become active again (see guard_reservation_update)
--   * one internal issue report per worker+campaign
-- Atomic operations (launch / reserve / submit / report) are in migration 8.
-- =============================================================================

create table public.campaigns (
  id                            uuid primary key default gen_random_uuid(),
  campaign_code                 text not null default private.generate_code('CMP'),
  advertiser_id                 uuid not null references public.profiles (id) on delete restrict,
  -- Regular campaigns always use a service. Pro campaigns may be standalone.
  service_id                    uuid references public.services (id) on delete restrict,
  instruction_template_id       uuid references public.service_instruction_templates (id) on delete restrict,
  instructions_version          integer,
  campaign_type                 public.campaign_type not null default 'regular',
  review_mode                   public.review_mode not null default 'automatic',
  target_url                    text not null,
  quantity_total                integer not null,
  submitted_count               integer not null default 0,
  budget_total                  numeric(20,8) not null,
  advertiser_price_snapshot     numeric(12,4) not null,   -- per 1000
  worker_reward_snapshot        numeric(12,4) not null,   -- per 1000
  platform_commission_snapshot  numeric(12,4) not null,   -- per 1000
  instructions_snapshot         text not null,
  status                        public.campaign_status not null default 'active',
  charge_transaction_id         uuid not null references public.wallet_transactions (id) on delete restrict,
  unspent_amount_at_close       numeric(20,8),            -- tracked for reporting only; never refunded
  created_at                    timestamptz not null default now(),
  launched_at                   timestamptz not null default now(),
  completed_at                  timestamptz,
  cancelled_at                  timestamptz,
  removed_at                    timestamptz,
  updated_at                    timestamptz not null default now(),

  constraint campaigns_code_key unique (campaign_code),
  constraint campaigns_quantity_range check (quantity_total between 1 and 10000),
  constraint campaigns_submitted_range check (submitted_count between 0 and quantity_total),
  constraint campaigns_target_url_valid check (target_url ~* '^https?://[^[:space:]]+$' and char_length(target_url) <= 2048),
  constraint campaigns_prices_valid check (
    advertiser_price_snapshot > 0 and worker_reward_snapshot > 0 and platform_commission_snapshot >= 0
    and advertiser_price_snapshot = worker_reward_snapshot + platform_commission_snapshot
  ),
  constraint campaigns_budget_exact check (budget_total = quantity_total * advertiser_price_snapshot / 1000),
  constraint campaigns_instructions_not_blank check (btrim(instructions_snapshot) <> ''),
  constraint campaigns_type_service check (campaign_type = 'pro' or service_id is not null),
  -- Review mode is derived from the campaign type and can never be mixed.
  constraint campaigns_review_mode_by_type check (
    (campaign_type = 'regular' and review_mode = 'automatic')
    or (campaign_type = 'pro' and review_mode = 'manual')
  ),
  -- A campaign is 'completed' exactly when every slot is used (submitted_count = quantity_total).
  constraint campaigns_completed_iff_full check ((status = 'completed') = (submitted_count = quantity_total)),
  constraint campaigns_status_timestamps check (
    (status <> 'completed' or completed_at is not null)
    and (status <> 'cancelled' or cancelled_at is not null)
    and (status <> 'removed_multiple_reports' or removed_at is not null)
  ),
  constraint campaigns_unspent_only_when_closed check (
    unspent_amount_at_close is null
    or (status in ('cancelled', 'removed_multiple_reports') and unspent_amount_at_close >= 0)
  )
);

create unique index campaigns_charge_tx_key on public.campaigns (charge_transaction_id);
create index campaigns_advertiser_idx on public.campaigns (advertiser_id, created_at desc);
create index campaigns_service_idx on public.campaigns (service_id) where service_id is not null;
create index campaigns_template_idx on public.campaigns (instruction_template_id) where instruction_template_id is not null;
create index campaigns_status_idx on public.campaigns (status, launched_at);
-- Available Tasks lookup
create index campaigns_available_idx on public.campaigns (launched_at) where status = 'active';

create trigger campaigns_set_updated_at
  before update on public.campaigns
  for each row execute function private.set_updated_at();

-- Launched campaigns are immutable except for lifecycle fields.
create or replace function private.guard_campaign_immutability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.id, new.campaign_code, new.advertiser_id, new.service_id, new.instruction_template_id,
      new.instructions_version, new.campaign_type, new.review_mode, new.target_url, new.quantity_total,
      new.budget_total, new.advertiser_price_snapshot, new.worker_reward_snapshot,
      new.platform_commission_snapshot, new.instructions_snapshot, new.charge_transaction_id,
      new.launched_at, new.created_at)
     is distinct from
     (old.id, old.campaign_code, old.advertiser_id, old.service_id, old.instruction_template_id,
      old.instructions_version, old.campaign_type, old.review_mode, old.target_url, old.quantity_total,
      old.budget_total, old.advertiser_price_snapshot, old.worker_reward_snapshot,
      old.platform_commission_snapshot, old.instructions_snapshot, old.charge_transaction_id,
      old.launched_at, old.created_at) then
    raise exception 'A launched campaign cannot be edited (price, instruction and budget snapshots are final)'
      using errcode = 'restrict_violation';
  end if;
  if old.status <> 'active' and new.status is distinct from old.status then
    raise exception 'Campaign status % is final', old.status using errcode = 'restrict_violation';
  end if;
  if new.submitted_count < old.submitted_count then
    raise exception 'submitted_count can never decrease' using errcode = 'restrict_violation';
  end if;
  -- submitted_count can only grow to the number of submissions that really exist, and only while
  -- the campaign is active, and never beyond capacity (submitted + unexpired active reservations
  -- <= quantity_total). Holds for EVERY writer, so no role can invent or skip slots.
  if new.submitted_count > old.submitted_count then
    if old.status <> 'active' then
      raise exception 'submitted_count can only change on an active campaign' using errcode = 'restrict_violation';
    end if;
    if new.submitted_count <> (select count(*) from public.task_submissions s where s.campaign_id = new.id) then
      raise exception 'submitted_count_must_match_submissions' using errcode = 'restrict_violation';
    end if;
    if new.submitted_count + private.campaign_held_slots(new.id) > new.quantity_total then
      raise exception 'campaign_capacity_exceeded' using errcode = 'restrict_violation';
    end if;
  end if;
  -- Status machine: active -> completed (only when full) / cancelled / removed_multiple_reports.
  if new.status is distinct from old.status and new.status = 'completed'
     and new.submitted_count <> new.quantity_total then
    raise exception 'campaign_not_full' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger campaigns_guard_immutability
  before update on public.campaigns
  for each row execute function private.guard_campaign_immutability();

-- A non-active campaign may not keep active reservations. Checked at COMMIT (deferred) so the
-- closing function can cancel them, with its own reason, after it updates the campaign row.
create or replace function private.check_closed_campaign_reservations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'active' and exists (
       select 1 from public.task_reservations r where r.campaign_id = new.id and r.status = 'active') then
    raise exception 'closed_campaign_has_active_reservations' using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

create constraint trigger campaigns_closed_no_active_reservations
  after insert or update on public.campaigns
  deferrable initially deferred
  for each row when (new.status <> 'active')
  execute function private.check_closed_campaign_reservations();

create trigger campaigns_no_delete
  before delete on public.campaigns
  for each row execute function private.prevent_mutation();

-- -----------------------------------------------------------------------------
-- campaign_targeting : matching workers get priority; everyone else eligible
-- can still see the campaign immediately (NO delay / waiting period column).
-- -----------------------------------------------------------------------------
create table public.campaign_targeting (
  campaign_id   uuid primary key references public.campaigns (id) on delete restrict,
  country_code  text,
  city          text,
  gender        public.gender_type,
  created_at    timestamptz not null default now(),
  constraint ct_at_least_one check (country_code is not null or city is not null or gender is not null),
  constraint ct_country_code_format check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  constraint ct_city_not_blank check (city is null or btrim(city) <> '')
);

create index ct_country_idx on public.campaign_targeting (country_code) where country_code is not null;

-- -----------------------------------------------------------------------------
-- pro_campaign_details : extra data for the Pro workflow (manual review).
-- Only legitimate, authorized app testing / surveys / product feedback.
-- -----------------------------------------------------------------------------
create table public.pro_campaign_details (
  campaign_id          uuid primary key references public.campaigns (id) on delete restrict,
  -- OPTIONAL explicit Network override. The EFFECTIVE network of a Pro campaign is
  --     coalesce(pro_campaign_details.network_id, services.network_id)
  -- (the exact expression used by get_available_tasks, reserve_task and get_my_tasks):
  --   network_id NOT NULL                    -> that network is the effective network.
  --   network_id NULL, campaign has service  -> the service's network is INHERITED.
  --   network_id NULL, campaign has no service -> no effective network (general Pro
  --                                              campaign; open to every active worker).
  -- A worker needs a verified account on the effective network (when there is one).
  -- If both are set they must agree (guard trigger below). The column itself never
  -- changes after insert (any change, including NULL -> value, is refused).
  network_id           uuid references public.networks (id) on delete restrict,
  category             public.pro_campaign_category not null,
  title                text not null,
  description          text not null,
  proof_requirements   text not null,
  review_guidelines    text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint pcd_text_not_blank check (btrim(title) <> '' and btrim(description) <> '' and btrim(proof_requirements) <> '')
);

create index pcd_network_idx on public.pro_campaign_details (network_id) where network_id is not null;

create trigger pcd_set_updated_at
  before update on public.pro_campaign_details
  for each row execute function private.set_updated_at();

-- Pro details may only belong to a Pro campaign; the optional explicit network must
-- agree with the campaign's service network (if any) and never changes afterwards.
-- NOTE: a NULL network_id is NOT necessarily "no network": with a service, the
-- service's network is inherited (see the column comment above).
create or replace function private.guard_pro_campaign_details()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type    public.campaign_type;
  v_svc_net uuid;
begin
  select c.campaign_type, s.network_id
    into v_type, v_svc_net
    from public.campaigns c
    left join public.services s on s.id = c.service_id
   where c.id = new.campaign_id;
  if v_type is distinct from 'pro' then
    raise exception 'pro_details_require_pro_campaign' using errcode = 'check_violation';
  end if;
  if new.network_id is not null and v_svc_net is not null and v_svc_net <> new.network_id then
    raise exception 'pro_network_service_mismatch' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and new.network_id is distinct from old.network_id then
    raise exception 'pro_campaign_network_is_immutable' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger pcd_guard
  before insert or update on public.pro_campaign_details
  for each row execute function private.guard_pro_campaign_details();

-- -----------------------------------------------------------------------------
-- task_reservations : "In Progress" tasks. 30 minute validity.
-- Time model: reserved_at is set once at insert and never changes; expires_at is
-- set at insert (<= reserved_at + 30 min, and reserved_at <= now()) and can only ever be
-- SHORTENED afterwards. Expiry therefore only moves backwards, so an expired
-- reservation can never get its slot back after the capacity was given to someone else.
-- -----------------------------------------------------------------------------
create table public.task_reservations (
  id              uuid primary key default gen_random_uuid(),
  campaign_id     uuid not null references public.campaigns (id) on delete restrict,
  worker_id       uuid not null references public.profiles (id) on delete restrict,
  status          public.reservation_status not null default 'active',
  reserved_at     timestamptz not null default now(),
  expires_at      timestamptz not null default (now() + interval '30 minutes'),
  released_at     timestamptz,
  release_reason  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint tr_validity_window check (expires_at > reserved_at and expires_at <= reserved_at + interval '30 minutes'),
  constraint tr_closed_has_release check (status = 'active' or released_at is not null),
  -- Target of the composite FK from task_submissions (reservation must match campaign + worker).
  constraint tr_id_campaign_worker_key unique (id, campaign_id, worker_id)
);

-- One active In Progress task per worker.
create unique index tr_one_active_per_worker on public.task_reservations (worker_id) where status = 'active';
-- A worker can hold/complete a given campaign only once at a time.
create unique index tr_one_live_per_worker_campaign on public.task_reservations (campaign_id, worker_id) where status in ('active', 'completed');
create index tr_campaign_status_idx on public.task_reservations (campaign_id, status);
create index tr_worker_idx on public.task_reservations (worker_id, created_at desc);
create index tr_expiry_idx on public.task_reservations (expires_at) where status = 'active';
-- Capacity lookups: unexpired active reservations of one campaign.
create index tr_campaign_active_expiry_idx on public.task_reservations (campaign_id, expires_at) where status = 'active';

create trigger tr_set_updated_at
  before update on public.task_reservations
  for each row execute function private.set_updated_at();

-- Slots currently held by unexpired ACTIVE reservations. Expired reservations
-- (expires_at <= now()) never count, even if their status has not been swept yet.
create or replace function private.campaign_held_slots(p_campaign_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
    from public.task_reservations r
   where r.campaign_id = p_campaign_id
     and r.status = 'active'
     and r.expires_at > now();
$$;

-- Database-level capacity guard: every INSERT of a reservation runs through this trigger
-- whatever the role (RLS does not apply to triggers).
-- Held capacity can only grow by INSERTING an active reservation (see
-- private.guard_reservation_update: UPDATEs can never increase it), so this one
-- BEFORE INSERT check is sufficient.
--   1. Time window (no lock needed, fails fast): an active reservation may not start in
--      the future. With CHECK tr_validity_window (expires_at <= reserved_at + 30 minutes)
--      this bounds every new hold to now() + 30 minutes for every writer; without it a
--      direct insert with a far-future reserved_at would hold a slot for hours.
--   2. Capacity: locks the campaign row first (global lock order: campaign -> reservation),
--      so two sessions racing for the last slot are serialised: the second one sees the
--      first one's reservation and fails.
create or replace function private.enforce_reservation_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.campaigns%rowtype;
begin
  if new.status <> 'active' then
    return new;
  end if;
  if new.reserved_at > now() then
    raise exception 'reservation_cannot_start_in_future' using errcode = 'check_violation';
  end if;
  select * into v_c from public.campaigns c where c.id = new.campaign_id for update;
  if not found or v_c.status <> 'active' then
    raise exception 'campaign_not_available' using errcode = 'check_violation';
  end if;
  if v_c.submitted_count + private.campaign_held_slots(v_c.id) >= v_c.quantity_total then
    raise exception 'campaign_capacity_exhausted' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger tr_enforce_capacity
  before insert on public.task_reservations
  for each row execute function private.enforce_reservation_capacity();

-- Reservation lifecycle guard (BEFORE UPDATE, applies to EVERY writer incl. service_role).
-- Purpose: no UPDATE may ever increase the capacity held by reservations, because only
-- the BEFORE INSERT trigger runs the (campaign-locked) capacity check.
--   * identity (id, campaign_id, worker_id, created_at) is immutable;
--   * reserved_at is immutable (moving it forward would silently extend the hold);
--   * status: active -> completed / expired / cancelled / released only; every non-active
--     status is final, so a non-active reservation can NEVER become active again
--     (re-activation would re-take a slot without a capacity check);
--   * expires_at may only be SHORTENED (new <= old), also on non-active rows. Extending an
--     expired-but-unswept reservation would take back capacity that another worker may
--     already occupy. A shortened expiry must still satisfy CHECK tr_validity_window
--     (expires_at > reserved_at), so a reservation cannot be "expired in the past of its
--     own start".
-- The guard is deliberately lock-free: it only compares OLD and NEW, so it cannot
-- disturb the campaign -> reservation lock order. Every transition it allows can only
-- keep or reduce held capacity, which needs no capacity check.
create or replace function private.guard_reservation_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.id, new.campaign_id, new.worker_id, new.created_at)
     is distinct from
     (old.id, old.campaign_id, old.worker_id, old.created_at) then
    raise exception 'Reservation identity is immutable' using errcode = 'restrict_violation';
  end if;
  if new.reserved_at is distinct from old.reserved_at then
    raise exception 'reservation_reserved_at_is_immutable' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'active' and new.status is distinct from old.status then
    raise exception 'Reservation status % is final', old.status using errcode = 'restrict_violation';
  end if;
  if new.expires_at > old.expires_at then
    raise exception 'reservation_expiry_cannot_be_extended' using errcode = 'restrict_violation';
  end if;
  -- 'completed' means proof was submitted: a submission for this reservation must exist.
  if new.status = 'completed' and old.status = 'active'
     and not exists (select 1 from public.task_submissions s where s.reservation_id = new.id) then
    raise exception 'reservation_completed_requires_submission' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger tr_guard_update
  before update on public.task_reservations
  for each row execute function private.guard_reservation_update();

-- -----------------------------------------------------------------------------
-- task_submissions : proof submitted by a worker. A slot is used the moment a
-- submission exists, whether it is later approved or rejected.
-- -----------------------------------------------------------------------------
create table public.task_submissions (
  id                     uuid primary key default gen_random_uuid(),
  campaign_id            uuid not null references public.campaigns (id) on delete restrict,
  worker_id              uuid not null references public.profiles (id) on delete restrict,
  reservation_id         uuid not null,
  -- MANDATORY: exactly one screenshot path per submission. proof_note stays optional.
  -- The 5 MB size limit is NOT a SQL concern; it is enforced later by Storage / upload config.
  proof_screenshot_path  text not null,
  proof_note             text,
  status                 public.submission_status not null,
  reward_amount          numeric(20,8) not null,   -- snapshot: worker_reward_snapshot / 1000
  reward_transaction_id  uuid references public.wallet_transactions (id) on delete restrict,
  rejection_reason       text,
  submitted_at           timestamptz not null default now(),
  reviewed_at            timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  constraint ts_one_per_worker_campaign unique (campaign_id, worker_id),
  constraint ts_reservation_key unique (reservation_id),
  constraint ts_screenshot_present check (btrim(proof_screenshot_path) <> ''),
  constraint ts_screenshot_path_shape check (
    char_length(proof_screenshot_path) <= 1024
    and proof_screenshot_path = btrim(proof_screenshot_path)
    and proof_screenshot_path !~ '[[:cntrl:]]'
    and proof_screenshot_path !~ '(^|/)\.\.(/|$)'
    and proof_screenshot_path !~ '^/'
  ),
  constraint ts_note_length check (proof_note is null or char_length(proof_note) <= 2000),
  -- The reservation must belong to the same campaign and worker.
  constraint ts_reservation_matches foreign key (reservation_id, campaign_id, worker_id)
    references public.task_reservations (id, campaign_id, worker_id) on delete restrict,
  constraint ts_reward_non_negative check (reward_amount >= 0),
  -- A task is never Paid until the reward is actually in the wallet ledger.
  constraint ts_paid_has_credit check (status <> 'paid' or (reward_transaction_id is not null and reviewed_at is not null)),
  constraint ts_rejected_has_reason check (status <> 'rejected' or (rejection_reason is not null and reviewed_at is not null)),
  constraint ts_open_has_no_result check (
    status not in ('in_queue', 'pending') or (reward_transaction_id is null and reviewed_at is null)
  )
);

create unique index ts_reward_tx_key on public.task_submissions (reward_transaction_id) where reward_transaction_id is not null;
-- One screenshot file can back only one submission.
create unique index ts_screenshot_path_key on public.task_submissions (proof_screenshot_path);
create index ts_worker_idx on public.task_submissions (worker_id, submitted_at desc);
create index ts_campaign_idx on public.task_submissions (campaign_id, status);
create index ts_status_idx on public.task_submissions (status, submitted_at);

create trigger ts_set_updated_at
  before update on public.task_submissions
  for each row execute function private.set_updated_at();

-- A new submission starts in the state its campaign's review mode dictates:
-- regular (automatic) -> in_queue, pro (manual) -> pending. Nothing else is valid.
create or replace function private.guard_submission_review_mode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type public.campaign_type;
begin
  select c.campaign_type into v_type from public.campaigns c where c.id = new.campaign_id;
  if v_type is null then
    raise exception 'campaign_not_found' using errcode = 'no_data_found';
  end if;
  if (v_type = 'regular' and new.status <> 'in_queue')
     or (v_type = 'pro' and new.status <> 'pending') then
    raise exception 'invalid_review_mode_for_campaign_type' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger ts_guard_review_mode
  before insert on public.task_submissions
  for each row execute function private.guard_submission_review_mode();

-- A submission can only be created for the worker's own ACTIVE, unexpired reservation on an
-- active campaign (every writer). Together with the deferred count check below this means a
-- submission can never exist without having consumed exactly one slot.
create or replace function private.guard_submission_reservation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.task_reservations%rowtype;
  v_status public.campaign_status;
begin
  select * into v_r from public.task_reservations r where r.id = new.reservation_id;
  if not found or v_r.status <> 'active' or v_r.expires_at <= now() then
    raise exception 'reservation_not_active' using errcode = 'check_violation';
  end if;
  select c.status into v_status from public.campaigns c where c.id = new.campaign_id;
  if v_status is distinct from 'active' then
    raise exception 'campaign_not_active' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger ts_guard_reservation
  before insert on public.task_submissions
  for each row execute function private.guard_submission_reservation();

-- Deferred: at COMMIT campaigns.submitted_count must equal the number of submissions.
create or replace function private.check_submission_count_consistent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select c.submitted_count from public.campaigns c where c.id = new.campaign_id)
     is distinct from (select count(*) from public.task_submissions s where s.campaign_id = new.campaign_id) then
    raise exception 'submitted_count_mismatch' using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

create constraint trigger ts_count_consistent
  after insert on public.task_submissions
  deferrable initially deferred
  for each row execute function private.check_submission_count_consistent();

-- Final outcomes cannot be rewritten.
create or replace function private.guard_submission_final()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('paid', 'rejected') and new.status is distinct from old.status then
    raise exception 'Submission status % is final', old.status using errcode = 'restrict_violation';
  end if;
  if (new.campaign_id, new.worker_id, new.reservation_id, new.reward_amount)
     is distinct from (old.campaign_id, old.worker_id, old.reservation_id, old.reward_amount) then
    raise exception 'Submission identity and reward snapshot are immutable' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger ts_guard_final
  before update on public.task_submissions
  for each row execute function private.guard_submission_final();

-- -----------------------------------------------------------------------------
-- task_reviews : append-only review history (automatic + manual)
-- -----------------------------------------------------------------------------
create table public.task_reviews (
  id             uuid primary key default gen_random_uuid(),
  submission_id  uuid not null references public.task_submissions (id) on delete restrict,
  review_type    public.review_type not null,
  decision       public.review_decision not null,
  reviewer_id    uuid references public.profiles (id) on delete set null,
  reason         text,
  details        jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  constraint trv_manual_has_reviewer check (review_type = 'automatic' or reviewer_id is not null)
);

create index trv_submission_idx on public.task_reviews (submission_id, created_at);
create index trv_reviewer_idx on public.task_reviews (reviewer_id) where reviewer_id is not null;

create trigger trv_append_only
  before update or delete on public.task_reviews
  for each row execute function private.prevent_mutation();

-- -----------------------------------------------------------------------------
-- task_issue_reports : INTERNAL reports about AL Task campaigns/instructions.
-- Not a mechanism for reporting third-party accounts or external content.
-- -----------------------------------------------------------------------------
create table public.task_issue_reports (
  id             uuid primary key default gen_random_uuid(),
  reporter_id    uuid not null references public.profiles (id) on delete restrict,
  campaign_id    uuid not null references public.campaigns (id) on delete restrict,
  category       public.task_issue_category not null,
  details        text,
  review_status  public.report_review_status not null default 'open',
  reviewed_by    uuid references public.profiles (id) on delete set null,
  reviewed_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint tir_one_report_per_worker_campaign unique (reporter_id, campaign_id),
  constraint tir_details_length check (details is null or char_length(details) <= 1000)
);

create index tir_campaign_idx on public.task_issue_reports (campaign_id);
create index tir_status_idx on public.task_issue_reports (review_status, created_at);
create index tir_reviewed_by_idx on public.task_issue_reports (reviewed_by) where reviewed_by is not null;

create trigger tir_set_updated_at
  before update on public.task_issue_reports
  for each row execute function private.set_updated_at();

comment on table public.campaigns is 'Launched campaigns. Prices/instructions are snapshots. Budget is charged at launch and never refunded on cancel/removal.';
comment on column public.campaigns.unspent_amount_at_close is 'Reporting only: (quantity_total - submitted_count) x price at the moment of cancel/removal. Never auto-credited anywhere.';
comment on table public.task_reservations is 'In Progress tasks (30-minute validity). An unexpired ACTIVE row temporarily holds one campaign slot; the slot is consumed only when proof is submitted. Held capacity can only grow by INSERT (capacity-checked); UPDATEs can never increase it.';
comment on column public.task_reservations.reserved_at is 'Set once at insert; immutable (guard_reservation_update).';
comment on column public.task_reservations.expires_at is 'Hold deadline, at most reserved_at + 30 minutes. Can only be shortened after insert, never extended (guard_reservation_update).';
comment on column public.pro_campaign_details.network_id is 'Optional explicit Network. Effective network = coalesce(this, services.network_id): set = that network; NULL with a service = the service''s network is inherited; NULL without a service = no network (general Pro campaign). Must equal the service network when both are set. Never changes after insert.';
comment on column public.task_submissions.proof_screenshot_path is 'Mandatory single Storage path of the proof screenshot (path only, never image data). Size limit is a Storage concern.';
comment on table public.task_submissions is 'Worker proof. Counts toward submitted_count immediately; rejection does not restore the slot.';
comment on table public.task_issue_reports is 'Internal AL Task campaign/instruction issue reports. 10 distinct reporters remove a campaign.';
