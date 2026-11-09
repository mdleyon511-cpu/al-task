-- =============================================================================
-- AL Task - Phase 02 / Migration 1 of 10
-- Foundation: private schema, enumerated types, shared trigger functions.
--
-- Design notes
--   * No PostgreSQL extensions are required. UUIDs use the built-in
--     gen_random_uuid() and hashing uses the built-in sha256().
--   * `public`  = tables exposed through the Supabase Data API (RLS on all).
--   * `private` = helper / privileged functions. NOT exposed through the API.
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

comment on schema private is
  'AL Task internal helpers and privileged functions. Never add this schema to the Supabase Data API exposed schemas.';

-- -----------------------------------------------------------------------------
-- Enumerated types
-- -----------------------------------------------------------------------------
create type public.app_role               as enum ('worker', 'advertiser');
create type public.account_status         as enum ('active', 'restricted', 'suspended');
create type public.gender_type            as enum ('male', 'female', 'other');
create type public.review_mode            as enum ('automatic', 'manual');
create type public.campaign_type          as enum ('regular', 'pro');
create type public.campaign_status        as enum ('active', 'completed', 'cancelled', 'removed_multiple_reports');
create type public.pro_campaign_category  as enum ('app_testing', 'survey', 'product_feedback');
create type public.reservation_status     as enum ('active', 'completed', 'expired', 'cancelled', 'released');
create type public.submission_status      as enum ('in_queue', 'pending', 'paid', 'rejected');
create type public.review_type            as enum ('automatic', 'manual');
create type public.review_decision        as enum ('approved', 'rejected');
create type public.task_issue_category    as enum ('instructions_unclear', 'link_not_working', 'content_unavailable', 'task_mismatch', 'other');
create type public.report_review_status   as enum ('open', 'reviewed', 'dismissed');
create type public.network_account_status as enum ('pending', 'manual_review', 'verified', 'rejected', 'unlinked');
create type public.verification_request_status as enum ('pending', 'verified', 'manual_review', 'rejected', 'expired', 'cancelled');
create type public.verification_method    as enum ('automatic', 'manual');
create type public.verification_attempt_result as enum ('matched', 'not_matched');
create type public.wallet_transaction_type as enum (
  'deposit_credit',
  'campaign_charge',
  'worker_reward_credit',
  'withdrawal_hold',
  'withdrawal_payout',
  'withdrawal_release',
  'withdrawal_penalty',
  'admin_adjustment'
);
create type public.request_status         as enum ('pending', 'approved', 'rejected');
create type public.withdrawal_status      as enum ('pending', 'completed', 'rejected');
create type public.ticket_status          as enum ('open', 'answered', 'closed');
create type public.message_sender_type    as enum ('user', 'admin');
create type public.notification_type      as enum (
  'account_verification_result',
  'task_approved',
  'task_rejected',
  'withdrawal_status',
  'add_funds_status',
  'support_reply',
  'account_restriction',
  'announcement'
);
create type public.announcement_audience  as enum ('all', 'worker', 'advertiser');
create type public.achievement_type       as enum ('tasks_completed', 'earnings');
create type public.achievement_status     as enum ('earned', 'revoked');

-- -----------------------------------------------------------------------------
-- Shared trigger functions
-- -----------------------------------------------------------------------------

-- Keeps updated_at accurate on every UPDATE.
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Makes a table append-only (financial ledger, audit logs, history tables).
create or replace function private.prevent_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op
    using errcode = 'restrict_violation';
end;
$$;

-- Random, human-readable business codes such as CMP-7K3Q9XAB2LMN.
-- Uniqueness is always enforced by a UNIQUE constraint on the target column.
create or replace function private.generate_code(p_prefix text)
returns text
language sql
volatile
set search_path = ''
as $$
  select upper(p_prefix) || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
$$;

-- Canonical form of a social network username / profile URL, used for
-- global duplicate-account protection. Heuristic by design (see docs).
create or replace function private.normalize_network_identifier(p_input text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  v := lower(btrim(coalesce(p_input, '')));
  v := regexp_replace(v, '[?#].*$', '');            -- drop query string / fragment
  v := regexp_replace(v, '^[a-z][a-z0-9+.-]*://', ''); -- drop scheme
  v := regexp_replace(v, '^www\.', '');
  v := regexp_replace(v, '/+$', '');                 -- drop trailing slashes
  if position('/' in v) > 0 then
    v := substring(v from '([^/]+)$');               -- keep last path segment
  end if;
  v := regexp_replace(v, '^@+', '');
  return nullif(v, '');
end;
$$;

comment on function private.set_updated_at() is 'Trigger: stamps updated_at. Invoker rights, fixed search_path.';
comment on function private.prevent_mutation() is 'Trigger: blocks UPDATE/DELETE/TRUNCATE on append-only tables.';
comment on function private.generate_code(text) is 'Generates a random business code with a prefix.';
comment on function private.normalize_network_identifier(text) is 'Normalizes a network username/URL for duplicate detection.';
