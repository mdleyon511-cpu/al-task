-- =============================================================================
-- AL Task - Phase 02 / Migration 4 of 10
-- Network account linking and verification (schema only).
-- The same rules apply to all 20 networks.
--   * Automatic check = bio-code match in the submitted screenshot ONLY.
--   * Maximum three automatic attempts, then Admin manual review.
--   * No OCR, no external inspection and no social-network APIs here.
-- Automatic attempt bookkeeping lives in migration 8 (trigger).
-- =============================================================================

create table public.user_network_accounts (
  id                        uuid primary key default gen_random_uuid(),
  user_id                   uuid not null references public.profiles (id) on delete restrict,
  network_id                uuid not null references public.networks (id) on delete restrict,
  account_username          text,
  account_url               text,
  normalized_identifier     text not null,
  status                    public.network_account_status not null default 'pending',
  declared_profile_photo    boolean not null,
  declared_profile_public   boolean not null,
  verified_at               timestamptz,
  unlinked_at               timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),

  constraint una_identifier_present check (
    coalesce(btrim(account_username), '') <> '' or coalesce(btrim(account_url), '') <> ''
  ),
  constraint una_normalized_not_blank check (btrim(normalized_identifier) <> ''),
  -- The submission conditions (profile photo exists, profile is public) are
  -- declared by the worker and must always be true on a stored account.
  constraint una_conditions_declared check (declared_profile_photo and declared_profile_public),
  constraint una_verified_has_timestamp check (status <> 'verified' or verified_at is not null),
  constraint una_unlinked_has_timestamp check (status <> 'unlinked' or unlinked_at is not null)
);

-- Global duplicate protection: a live network account can belong to only one
-- AL Task user. Rejected and unlinked records release the identifier.
create unique index una_live_identifier_key
  on public.user_network_accounts (network_id, normalized_identifier)
  where status in ('pending', 'manual_review', 'verified');

-- ONE LIVE ACCOUNT PER WORKER PER NETWORK (confirmed business rule).
-- "Live" = the account still occupies the slot:
--   pending        submitted, awaiting automatic bio-code check  -> reserves the slot
--   manual_review  3 automatic attempts failed, Admin deciding   -> reserves the slot
--   verified       linked and usable                             -> reserves the slot
-- Released (do NOT reserve the slot): rejected (Admin refused), unlinked (worker removed it).
-- There is no 'suspended' value in network_account_status; a restricted/suspended
-- USER is a profiles.account_status matter and does not touch linked accounts,
-- so those accounts keep reserving their slot until properly unlinked.
-- The predicate is identical to una_live_identifier_key on purpose.
create unique index una_one_live_per_user_network
  on public.user_network_accounts (user_id, network_id)
  where status in ('pending', 'manual_review', 'verified');

create index una_user_id_idx on public.user_network_accounts (user_id);
create index una_network_id_idx on public.user_network_accounts (network_id);
create index una_user_status_idx on public.user_network_accounts (user_id, status);

create trigger una_set_updated_at
  before update on public.user_network_accounts
  for each row execute function private.set_updated_at();

-- Identity never changes after creation (for EVERY writer, incl. service_role):
--   * owner, network and normalized_identifier (the duplicate-protection key), and
--   * account_username and account_url, the display values the normalized identifier was
--     derived from at creation (private.normalize_network_identifier in
--     submit_network_account). They are immutable too, so they can never drift away
--     from the normalized identity (e.g. show one account while the unique key and
--     the verification refer to another). NULL -> value and value -> NULL are refused as well.
-- Lifecycle: rejected / unlinked are final; a verified account can only be unlinked
-- (it cannot fall back to pending/manual_review). Status, verified_at, unlinked_at and
-- updated_at remain writable, so the verification and unlink workflows are unaffected.
create or replace function private.guard_network_account_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
      raise exception 'Network account status % is final', old.status using errcode = 'restrict_violation';
    end if;
    if old.status = 'verified' and new.status <> 'unlinked' then
      raise exception 'A verified network account can only be unlinked' using errcode = 'restrict_violation';
    end if;
    -- Verification requirements are evidence-based: an account can only become verified when
    -- trusted evidence (server or Admin, never the worker) shows photo + public profile +
    -- required public posts + matching identity. Applies to EVERY writer incl. service_role.
    if new.status = 'verified' and not exists (
         select 1 from public.network_account_evidence e
          where e.user_network_account_id = new.id and e.meets_requirements) then
      raise exception 'verification_evidence_required' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

-- A new account always starts 'pending' (every writer): 'verified' can never be inserted directly,
-- so the evidence rule in guard_network_account_update cannot be bypassed by an INSERT.
create or replace function private.guard_network_account_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'pending' or new.verified_at is not null or new.unlinked_at is not null then
    raise exception 'network_account_must_start_pending' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger una_guard_insert
  before insert on public.user_network_accounts
  for each row execute function private.guard_network_account_insert();

create trigger una_guard_update
  before update on public.user_network_accounts
  for each row execute function private.guard_network_account_update();

create table public.network_account_verification_requests (
  id                       uuid primary key default gen_random_uuid(),
  user_network_account_id  uuid not null references public.user_network_accounts (id) on delete restrict,
  user_id                  uuid not null references public.profiles (id) on delete restrict,
  -- sha256 (hex) of the generated bio code. The plain code is never stored.
  code_hash                text not null,
  expires_at               timestamptz not null,
  status                   public.verification_request_status not null default 'pending',
  attempts_used            smallint not null default 0,
  verified_by_method       public.verification_method,
  screenshot_path          text,
  reviewed_by              uuid references public.profiles (id) on delete set null,
  reviewed_at              timestamptz,
  review_note              text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint navr_code_hash_format check (code_hash ~ '^[0-9a-f]{64}$'),
  constraint navr_attempts_range check (attempts_used between 0 and 3),
  constraint navr_expiry_after_creation check (expires_at > created_at),
  constraint navr_verified_has_method check (status <> 'verified' or verified_by_method is not null)
);

-- One open request per network account at a time.
create unique index navr_one_open_per_account
  on public.network_account_verification_requests (user_network_account_id)
  where status in ('pending', 'manual_review');

create index navr_user_id_idx on public.network_account_verification_requests (user_id);
create index navr_status_idx on public.network_account_verification_requests (status);
create index navr_expires_idx on public.network_account_verification_requests (expires_at) where status = 'pending';
create index navr_reviewed_by_idx on public.network_account_verification_requests (reviewed_by) where reviewed_by is not null;

create trigger navr_set_updated_at
  before update on public.network_account_verification_requests
  for each row execute function private.set_updated_at();

create table public.network_account_verification_attempts (
  id               uuid primary key default gen_random_uuid(),
  request_id       uuid not null references public.network_account_verification_requests (id) on delete restrict,
  user_id          uuid not null references public.profiles (id) on delete restrict,
  attempt_number   smallint not null,
  screenshot_path  text not null,
  result           public.verification_attempt_result not null,
  failure_reason   text,
  created_at       timestamptz not null default now(),
  constraint navat_attempt_range check (attempt_number between 1 and 3),
  constraint navat_request_attempt_key unique (request_id, attempt_number),
  constraint navat_screenshot_not_blank check (btrim(screenshot_path) <> '')
);

create index navat_user_id_idx on public.network_account_verification_attempts (user_id);

create trigger navat_append_only
  before update or delete on public.network_account_verification_attempts
  for each row execute function private.prevent_mutation();

-- -----------------------------------------------------------------------------
-- Verification evidence. AL Task verification requirements:
--   1. profile photo exists      2. profile is public
--   3. at least networks.min_public_posts (default 3) public posts exist
--   4. the submitted account identity matches the account that was inspected
-- The worker only CONFIRMS 1 and 2 at submission (una.declared_* = declaration, not proof).
-- Proof is recorded here, only by trusted verification logic (service_role) or an Admin with
-- verification.review, through public.record_network_account_evidence(). A worker-supplied
-- post count is never accepted: there is no worker write path to this table at all.
-- The trigger derives identity_matches, required_public_posts and the owner itself, so even a
-- direct insert cannot state them. Rows are append-only; user_network_accounts can only become
-- 'verified' while a qualifying row exists (guard_network_account_update).
-- -----------------------------------------------------------------------------
create table public.network_account_evidence (
  id                        uuid primary key default gen_random_uuid(),
  user_network_account_id   uuid not null references public.user_network_accounts (id) on delete restrict,
  user_id                   uuid not null references public.profiles (id) on delete restrict,
  recorded_by               uuid references public.profiles (id) on delete set null,   -- NULL = trusted server
  source                    public.verification_method not null,
  profile_photo_present     boolean not null,
  profile_is_public         boolean not null,
  public_post_count         integer not null,
  observed_identifier       text not null,
  identity_matches          boolean not null,
  required_public_posts     smallint not null,
  evidence_screenshot_path  text,
  created_at                timestamptz not null default now(),
  meets_requirements        boolean generated always as (
    profile_photo_present and profile_is_public and identity_matches
    and public_post_count >= required_public_posts
  ) stored,
  constraint nae_post_count_range check (public_post_count between 0 and 1000000),
  constraint nae_required_range check (required_public_posts between 0 and 10),
  constraint nae_observed_not_blank check (btrim(observed_identifier) <> ''),
  constraint nae_manual_has_recorder check (source = 'automatic' or recorded_by is not null)
);

create index nae_account_idx on public.network_account_evidence (user_network_account_id, created_at desc);
create index nae_user_idx on public.network_account_evidence (user_id);
create index nae_recorded_by_idx on public.network_account_evidence (recorded_by) where recorded_by is not null;

create or replace function private.network_account_evidence_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc public.user_network_accounts%rowtype;
  v_min smallint;
begin
  select * into v_acc from public.user_network_accounts a where a.id = new.user_network_account_id for share;
  if not found then
    raise exception 'network_account_not_found' using errcode = 'no_data_found';
  end if;
  -- Trigger-level backstop for all evidence writers, including service_role.
  if not exists (
    select 1 from public.profiles p
    where p.id = v_acc.user_id and p.account_status = 'active'
  ) then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if v_acc.status not in ('pending', 'manual_review') then
    raise exception 'network_account_not_awaiting_verification' using errcode = 'check_violation';
  end if;
  select n.min_public_posts into v_min from public.networks n where n.id = v_acc.network_id;
  new.user_id := v_acc.user_id;
  new.required_public_posts := v_min;
  new.identity_matches := coalesce(private.normalize_network_identifier(new.observed_identifier), '') = v_acc.normalized_identifier;
  return new;
end;
$$;

create trigger nae_before_insert
  before insert on public.network_account_evidence
  for each row execute function private.network_account_evidence_before_insert();

create trigger nae_append_only
  before update or delete on public.network_account_evidence
  for each row execute function private.prevent_mutation();

comment on table public.network_account_evidence is 'Append-only trusted evidence for verification (photo, public profile, public post count vs networks.min_public_posts, identity match). Written only via record_network_account_evidence(); never by workers.';
comment on table public.user_network_accounts is 'A worker''s linked social account. Max ONE live (pending/manual_review/verified) account per (user, network); unique per live (network, normalized identifier) across all users.';
comment on table public.network_account_verification_requests is 'One verification round: hashed bio code, expiry, attempt counter, manual-review outcome.';
comment on table public.network_account_verification_attempts is 'Append-only log of automatic bio-code checks (max 3 per request). Screenshot paths only, never image data.';
