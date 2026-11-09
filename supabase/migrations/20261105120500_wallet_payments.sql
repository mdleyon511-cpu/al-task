-- =============================================================================
-- AL Task - Phase 02 / Migration 5 of 10
-- Unified wallet, append-only ledger, payment methods, TRX quote locks,
-- deposit requests and withdrawal requests. No payment gateway, no
-- blockchain processing and no exchange-rate service is implemented here.
-- All money columns are exact `numeric` (never floating point).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- wallets : ONE wallet per user, shared by Worker and Advertiser panels.
-- -----------------------------------------------------------------------------
create table public.wallets (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null unique references public.profiles (id) on delete restrict,
  available_balance  numeric(20,8) not null default 0,
  reserved_balance   numeric(20,8) not null default 0,
  total_earned       numeric(20,8) not null default 0,   -- Worker earnings
  total_deposited    numeric(20,8) not null default 0,   -- Added funds
  total_spent        numeric(20,8) not null default 0,   -- Campaign spending
  total_withdrawn    numeric(20,8) not null default 0,   -- Completed withdrawals
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint wallets_non_negative check (
    available_balance >= 0 and reserved_balance >= 0
    and total_earned >= 0 and total_deposited >= 0
    and total_spent >= 0 and total_withdrawn >= 0
  )
);

create trigger wallets_set_updated_at
  before update on public.wallets
  for each row execute function private.set_updated_at();

-- Defence in depth: balances may only change inside
-- private.apply_wallet_transaction(), which sets a transaction-local flag.
create or replace function private.guard_wallet_balances()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.available_balance, new.reserved_balance, new.total_earned,
      new.total_deposited, new.total_spent, new.total_withdrawn)
     is distinct from
     (old.available_balance, old.reserved_balance, old.total_earned,
      old.total_deposited, old.total_spent, old.total_withdrawn)
     and coalesce(current_setting('al_task.ledger_write', true), 'off') <> 'on' then
    raise exception 'Wallet balances can only be changed through the ledger' using errcode = 'restrict_violation';
  end if;
  if new.user_id <> old.user_id then
    raise exception 'Wallet owner cannot be changed' using errcode = 'restrict_violation';
  end if;
  return new;
end;
$$;

create trigger wallets_guard_balances
  before update on public.wallets
  for each row execute function private.guard_wallet_balances();

create trigger wallets_no_delete
  before delete on public.wallets
  for each row execute function private.prevent_mutation();

-- -----------------------------------------------------------------------------
-- wallet_transactions : immutable, auditable ledger.
-- Deltas are signed. available_delta / reserved_delta describe the effect on
-- the two balance buckets; *_after columns record the resulting balances.
-- -----------------------------------------------------------------------------
create table public.wallet_transactions (
  id                        uuid primary key default gen_random_uuid(),
  wallet_id                 uuid not null references public.wallets (id) on delete restrict,
  user_id                   uuid not null references public.profiles (id) on delete restrict,
  transaction_type          public.wallet_transaction_type not null,
  available_delta           numeric(20,8) not null default 0,
  reserved_delta            numeric(20,8) not null default 0,
  available_balance_after   numeric(20,8) not null,
  reserved_balance_after    numeric(20,8) not null,
  reference                 text not null default private.generate_code('TXN'),
  idempotency_key           text not null,
  related_entity_type       text,
  related_entity_id         uuid,
  description               text,
  metadata                  jsonb not null default '{}'::jsonb,
  created_by                uuid references public.profiles (id) on delete set null,
  created_at                timestamptz not null default now(),

  constraint wt_reference_key unique (reference),
  constraint wt_idempotency_key_key unique (idempotency_key),
  constraint wt_idempotency_not_blank check (btrim(idempotency_key) <> ''),
  constraint wt_balances_non_negative check (available_balance_after >= 0 and reserved_balance_after >= 0),
  constraint wt_delta_not_zero check (available_delta <> 0 or reserved_delta <> 0),
  -- Sign pattern per transaction type keeps the ledger meaningful.
  constraint wt_type_pattern check (
    case transaction_type
      when 'deposit_credit'       then available_delta > 0 and reserved_delta = 0
      when 'campaign_charge'      then available_delta < 0 and reserved_delta = 0
      when 'worker_reward_credit' then available_delta > 0 and reserved_delta = 0
      when 'withdrawal_hold'      then available_delta < 0 and reserved_delta = -available_delta
      when 'withdrawal_payout'    then available_delta = 0 and reserved_delta < 0
      when 'withdrawal_release'   then reserved_delta < 0 and available_delta = -reserved_delta
      when 'withdrawal_penalty'   then available_delta < 0 and reserved_delta = 0
      when 'admin_adjustment'     then reserved_delta = 0 and available_delta <> 0
    end
  )
);

create index wt_wallet_created_idx on public.wallet_transactions (wallet_id, created_at desc);
create index wt_user_created_idx on public.wallet_transactions (user_id, created_at desc);
create index wt_type_idx on public.wallet_transactions (transaction_type, created_at desc);
create index wt_related_idx on public.wallet_transactions (related_entity_type, related_entity_id) where related_entity_id is not null;
create index wt_created_by_idx on public.wallet_transactions (created_by) where created_by is not null;

create trigger wt_append_only
  before update or delete on public.wallet_transactions
  for each row execute function private.prevent_mutation();

create trigger wt_no_truncate
  before truncate on public.wallet_transactions
  for each statement execute function private.prevent_mutation();

-- -----------------------------------------------------------------------------
-- private.apply_wallet_transaction : the ONLY way balances change.
-- Locks the wallet row, enforces idempotency and non-negative balances, writes
-- the ledger entry and updates the wallet atomically.
-- Not executable by any API role: only other SECURITY DEFINER functions call it.
-- -----------------------------------------------------------------------------
create or replace function private.apply_wallet_transaction(
  p_user_id             uuid,
  p_type                public.wallet_transaction_type,
  p_available_delta     numeric,
  p_reserved_delta      numeric,
  p_idempotency_key     text,
  p_related_entity_type text default null,
  p_related_entity_id   uuid default null,
  p_description         text default null,
  p_created_by          uuid default null,
  p_metadata            jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet   public.wallets%rowtype;
  v_existing public.wallet_transactions%rowtype;
  v_avail    numeric(20,8);
  v_reserved numeric(20,8);
  v_tx_id    uuid;
begin
  select * into v_wallet from public.wallets w where w.user_id = p_user_id for update;
  if not found then
    raise exception 'wallet_not_found' using errcode = 'no_data_found';
  end if;

  -- Idempotency: replaying the same key returns the original entry.
  select * into v_existing from public.wallet_transactions t where t.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.transaction_type <> p_type then
      raise exception 'idempotency_key_conflict' using errcode = 'unique_violation';
    end if;
    return v_existing.id;
  end if;

  v_avail    := v_wallet.available_balance + p_available_delta;
  v_reserved := v_wallet.reserved_balance + p_reserved_delta;
  if v_avail < 0 or v_reserved < 0 then
    raise exception 'insufficient_funds' using errcode = 'check_violation';
  end if;

  perform set_config('al_task.ledger_write', 'on', true);

  update public.wallets w set
    available_balance = v_avail,
    reserved_balance  = v_reserved,
    total_deposited   = w.total_deposited + case when p_type = 'deposit_credit'       then p_available_delta else 0 end,
    total_spent       = w.total_spent     + case when p_type = 'campaign_charge'      then -p_available_delta else 0 end,
    total_earned      = w.total_earned    + case when p_type = 'worker_reward_credit' then p_available_delta else 0 end,
    total_withdrawn   = w.total_withdrawn + case when p_type = 'withdrawal_payout'    then -p_reserved_delta else 0 end
  where w.id = v_wallet.id;

  insert into public.wallet_transactions (
    wallet_id, user_id, transaction_type, available_delta, reserved_delta,
    available_balance_after, reserved_balance_after, idempotency_key,
    related_entity_type, related_entity_id, description, metadata, created_by
  ) values (
    v_wallet.id, p_user_id, p_type, p_available_delta, p_reserved_delta,
    v_avail, v_reserved, p_idempotency_key,
    p_related_entity_type, p_related_entity_id, p_description, coalesce(p_metadata, '{}'::jsonb), p_created_by
  )
  returning id into v_tx_id;

  perform set_config('al_task.ledger_write', 'off', true);
  return v_tx_id;
end;
$$;

comment on function private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb) is
  'SECURITY DEFINER ledger writer. Locks wallet, enforces idempotency + non-negative balances, inserts ledger row, updates wallet. Execute is revoked from every API role.';

-- -----------------------------------------------------------------------------
-- payment_methods : the three distinct Add Funds options (and withdrawal rules)
-- Deposit addresses are configuration, entered by Admin. None are seeded.
-- -----------------------------------------------------------------------------
create table public.payment_methods (
  id                        uuid primary key default gen_random_uuid(),
  code                      text not null unique,
  asset                     text not null,
  blockchain_network        text not null,
  display_name              text not null,
  deposit_address           text,
  min_amount                numeric(12,2) not null default 5,      -- deposit limits, USD
  max_amount                numeric(12,2) not null default 500,
  network_fee               numeric(12,4) not null default 0,      -- informational deposit-side fee, USD
  is_enabled                boolean not null default false,
  sort_order                integer not null default 0,
  withdrawal_enabled        boolean not null default false,
  withdrawal_min_gross      numeric(12,2),                          -- minimum BEFORE the network fee
  withdrawal_network_fee    numeric(12,4) not null default 0,       -- deducted from the requested amount
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),

  constraint pm_code_format check (code ~ '^[a-z0-9_]+$'),
  constraint pm_asset_valid check (asset in ('USDT', 'TRX')),
  constraint pm_limits_valid check (min_amount >= 0 and max_amount >= min_amount),
  constraint pm_fees_valid check (network_fee >= 0 and withdrawal_network_fee >= 0),
  constraint pm_enabled_needs_address check (not is_enabled or coalesce(btrim(deposit_address), '') <> ''),
  constraint pm_withdrawal_needs_min check (not withdrawal_enabled or coalesce(withdrawal_min_gross, 0) > 0),
  constraint pm_withdrawal_min_positive check (withdrawal_min_gross is null or withdrawal_min_gross > 0)
);

create index pm_enabled_sort_idx on public.payment_methods (is_enabled, sort_order);

create trigger pm_set_updated_at
  before update on public.payment_methods
  for each row execute function private.set_updated_at();

comment on column public.payment_methods.deposit_address is 'Configured by Admin. NEVER seeded in migrations. Method cannot be enabled while NULL.';

-- Reference data (configuration, not user data): three distinct combinations.
-- Native TRX and USDT-TRC20 stay separate. Withdrawal minimums per the
-- approved rules ($3 BEP20, $5 TRC20). Everything starts DISABLED with no
-- address; the network fee is configured by Admin (not specified in the brief).
insert into public.payment_methods
  (code, asset, blockchain_network, display_name, sort_order, withdrawal_min_gross)
values
  ('usdt_bep20', 'USDT', 'BNB Smart Chain (BEP20)', 'USDT — BNB Smart Chain (BEP20)', 1, 3),
  ('trx_tron',   'TRX',  'TRON',                    'TRX — TRON',                      2, null),
  ('usdt_trc20', 'USDT', 'TRON (TRC20)',            'USDT — TRON (TRC20)',             3, 5);

-- -----------------------------------------------------------------------------
-- exchange_rate_quotes : TRX/USD locked quotes (10-minute validity)
-- Created by the server only. Immutable once written.
-- -----------------------------------------------------------------------------
create table public.exchange_rate_quotes (
  id                      uuid primary key default gen_random_uuid(),
  user_id                 uuid not null references public.profiles (id) on delete restrict,
  payment_method_id       uuid not null references public.payment_methods (id) on delete restrict,
  asset                   text not null,
  rate_usd                numeric(20,8) not null,     -- USD per 1 unit of asset
  rate_source             text not null,
  quoted_at               timestamptz not null default now(),
  expires_at              timestamptz not null,
  usd_amount              numeric(12,2) not null,
  required_asset_amount   numeric(20,8) not null,
  created_at              timestamptz not null default now(),
  constraint erq_rate_positive check (rate_usd > 0 and required_asset_amount > 0 and usd_amount > 0),
  constraint erq_source_not_blank check (btrim(rate_source) <> ''),
  constraint erq_lock_window check (expires_at > quoted_at and expires_at <= quoted_at + interval '10 minutes')
);

create index erq_user_idx on public.exchange_rate_quotes (user_id, created_at desc);
create index erq_method_idx on public.exchange_rate_quotes (payment_method_id);
create index erq_expires_idx on public.exchange_rate_quotes (expires_at);

create trigger erq_append_only
  before update or delete on public.exchange_rate_quotes
  for each row execute function private.prevent_mutation();

-- -----------------------------------------------------------------------------
-- deposit_requests : Admin verifies payment, then credits the wallet.
-- -----------------------------------------------------------------------------
create table public.deposit_requests (
  id                    uuid primary key default gen_random_uuid(),
  request_code          text not null default private.generate_code('DEP'),
  user_id               uuid not null references public.profiles (id) on delete restrict,
  payment_method_id     uuid not null references public.payment_methods (id) on delete restrict,
  quote_id              uuid references public.exchange_rate_quotes (id) on delete restrict,
  amount_usd            numeric(12,2) not null,
  tx_hash               text not null,
  screenshot_path       text,
  note                  text,
  status                public.request_status not null default 'pending',
  reviewed_by           uuid references public.profiles (id) on delete set null,
  reviewed_at           timestamptz,
  rejection_reason      text,
  credit_transaction_id uuid references public.wallet_transactions (id) on delete restrict,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint dr_request_code_key unique (request_code),
  constraint dr_amount_range check (amount_usd between 5 and 500),
  constraint dr_tx_hash_valid check (char_length(btrim(tx_hash)) between 8 and 200),
  constraint dr_note_length check (note is null or char_length(note) <= 1000),
  constraint dr_no_self_review check (reviewed_by is null or reviewed_by <> user_id),
  constraint dr_approved_consistent check (
    status <> 'approved' or (credit_transaction_id is not null and reviewed_by is not null and reviewed_at is not null)
  ),
  constraint dr_rejected_consistent check (
    status <> 'rejected' or (rejection_reason is not null and reviewed_by is not null and reviewed_at is not null)
  ),
  constraint dr_pending_clean check (
    status <> 'pending' or (credit_transaction_id is null and reviewed_at is null)
  )
);

-- The same on-chain transaction cannot back two live requests.
create unique index dr_tx_hash_live_key
  on public.deposit_requests (payment_method_id, lower(btrim(tx_hash)))
  where status <> 'rejected';
create unique index dr_quote_key on public.deposit_requests (quote_id) where quote_id is not null;
create unique index dr_credit_tx_key on public.deposit_requests (credit_transaction_id) where credit_transaction_id is not null;
create index dr_user_created_idx on public.deposit_requests (user_id, created_at desc);
create index dr_status_created_idx on public.deposit_requests (status, created_at);
create index dr_method_idx on public.deposit_requests (payment_method_id);
create index dr_reviewed_by_idx on public.deposit_requests (reviewed_by) where reviewed_by is not null;

create trigger dr_set_updated_at
  before update on public.deposit_requests
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- withdrawal_requests
--   net_amount      = amount_gross - network_fee   (fee deducted from the request)
--   on rejection    = fixed penalty kept, remainder returned to available balance
-- -----------------------------------------------------------------------------
create table public.withdrawal_requests (
  id                         uuid primary key default gen_random_uuid(),
  request_code               text not null default private.generate_code('WDR'),
  user_id                    uuid not null references public.profiles (id) on delete restrict,
  payment_method_id          uuid not null references public.payment_methods (id) on delete restrict,
  destination_address        text not null,
  amount_gross               numeric(12,2) not null,
  network_fee                numeric(12,4) not null,
  net_amount                 numeric(14,4) not null,
  rejection_penalty          numeric(12,2) not null default 0,
  status                     public.withdrawal_status not null default 'pending',
  tx_hash                    text,
  rejection_reason           text,
  hold_transaction_id        uuid not null references public.wallet_transactions (id) on delete restrict,
  settlement_transaction_id  uuid references public.wallet_transactions (id) on delete restrict,
  reviewed_by                uuid references public.profiles (id) on delete set null,
  reviewed_at                timestamptz,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),

  constraint wr_request_code_key unique (request_code),
  constraint wr_amounts_valid check (
    amount_gross > 0 and network_fee >= 0 and net_amount > 0
    and net_amount = amount_gross - network_fee
    and rejection_penalty >= 0 and rejection_penalty < amount_gross
  ),
  constraint wr_address_valid check (destination_address ~ '^[A-Za-z0-9]{20,128}$'),
  constraint wr_no_self_review check (reviewed_by is null or reviewed_by <> user_id),
  constraint wr_pending_clean check (
    status <> 'pending' or (rejection_penalty = 0 and tx_hash is null and rejection_reason is null
                            and settlement_transaction_id is null and reviewed_at is null)
  ),
  constraint wr_completed_consistent check (
    status <> 'completed' or (
      tx_hash is not null and settlement_transaction_id is not null
      and reviewed_by is not null and reviewed_at is not null and rejection_penalty = 0
    )
  ),
  constraint wr_rejected_consistent check (
    status <> 'rejected' or (
      rejection_reason is not null and rejection_penalty > 0 and settlement_transaction_id is not null
      and reviewed_by is not null and reviewed_at is not null
    )
  )
);

create unique index wr_hold_tx_key on public.withdrawal_requests (hold_transaction_id);
create unique index wr_settlement_tx_key on public.withdrawal_requests (settlement_transaction_id) where settlement_transaction_id is not null;
create index wr_user_created_idx on public.withdrawal_requests (user_id, created_at desc);
create index wr_status_created_idx on public.withdrawal_requests (status, created_at);
create index wr_method_idx on public.withdrawal_requests (payment_method_id);
create index wr_reviewed_by_idx on public.withdrawal_requests (reviewed_by) where reviewed_by is not null;

create trigger wr_set_updated_at
  before update on public.withdrawal_requests
  for each row execute function private.set_updated_at();

-- Fixed rejection penalty in USD (approved rule). One place to change it.
create or replace function private.withdrawal_rejection_penalty()
returns numeric
language sql
immutable
set search_path = ''
as $$ select 1.00::numeric; $$;

comment on table public.wallets is 'One unified wallet per user. Balances change only through private.apply_wallet_transaction().';
comment on table public.wallet_transactions is 'Immutable audit ledger. Unique reference + unique idempotency key per entry.';
comment on table public.payment_methods is 'Admin-configurable Add Funds / withdrawal options. Addresses are configuration, never source code.';
comment on table public.exchange_rate_quotes is 'Immutable 10-minute TRX/USD rate locks created by the server.';
comment on table public.deposit_requests is 'Add Funds requests awaiting Admin payment verification.';
comment on table public.withdrawal_requests is 'Withdrawal requests with gross / fee / net / penalty stored for audit.';

-- -----------------------------------------------------------------------------
-- New auth user => profile + both app roles + wallet (idempotent).
-- Username stays NULL until onboarding; nothing is copied from user metadata.
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  insert into public.user_roles (user_id, role)
    values (new.id, 'worker'), (new.id, 'advertiser')
    on conflict do nothing;
  insert into public.wallets (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

comment on function private.handle_new_user() is
  'SECURITY DEFINER trigger on auth.users: creates profile, worker+advertiser roles and wallet. Takes no data from user-controlled metadata.';
