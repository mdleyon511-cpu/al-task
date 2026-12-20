-- =============================================================================
-- AL Task — Phase 13.1: Analytics Foundation
--
-- Additive reporting indexes only. Source tables, existing RLS policies,
-- grants, RPCs, and existing user data are intentionally unchanged.
--
-- Index selection follows the Phase 13 reporting filters/orderings:
--   * worker reward history: user + reward transaction type + created_at
--   * worker completion trends: worker + reviewed_at
--   * campaign trends: campaign + submitted_at
--   * advertiser campaign history: advertiser/service + launched_at
--   * platform signup/verification trends: created_at
--
-- Existing indexes already cover worker submission dates, support-ticket
-- creation dates, deposit/withdrawal status+date, campaign status/service,
-- and wallet owner/type date paths. These additions fill composite gaps.
-- =============================================================================

-- Worker earnings history. The partial predicate keeps unrelated ledger
-- transaction types out of this index.
create index if not exists wt_worker_earnings_range_idx
  on public.wallet_transactions (user_id, created_at desc)
  include (available_delta)
  where transaction_type = 'worker_reward_credit';

comment on index public.wt_worker_earnings_range_idx is
  'Phase 13 analytics: worker reward history filtered by owner and date; only reward-credit ledger entries.';

-- Worker completion trend. reviewed_at distinguishes review/completion time
-- from the already-indexed submitted_at timestamp.
create index if not exists ts_worker_reviewed_range_idx
  on public.task_submissions (worker_id, reviewed_at desc)
  include (status, reward_amount)
  where reviewed_at is not null;

comment on index public.ts_worker_reviewed_range_idx is
  'Phase 13 analytics: worker approved/rejected completion trends by review date.';

-- Advertiser campaign performance over time.
create index if not exists ts_campaign_submitted_range_idx
  on public.task_submissions (campaign_id, submitted_at desc)
  include (status, reward_amount);

comment on index public.ts_campaign_submitted_range_idx is
  'Phase 13 analytics: campaign submissions grouped by status over a submitted-at date range.';

-- Campaign rows by the advertiser's launch date. The existing advertiser index
-- is ordered by created_at, which is not interchangeable with launched_at.
create index if not exists campaigns_advertiser_launched_range_idx
  on public.campaigns (advertiser_id, launched_at desc)
  include (status, quantity_total, submitted_count, budget_total);

comment on index public.campaigns_advertiser_launched_range_idx is
  'Phase 13 analytics: advertiser campaign status, capacity, progress and budget by launch date.';

-- Network performance uses campaign.service_id -> services.network_id.
create index if not exists campaigns_service_launched_range_idx
  on public.campaigns (service_id, launched_at desc)
  include (status, quantity_total, submitted_count, budget_total)
  where service_id is not null;

comment on index public.campaigns_service_launched_range_idx is
  'Phase 13 analytics: service/network campaign performance over launch-date ranges.';

-- Platform time-based user registration reports.
create index if not exists profiles_created_range_idx
  on public.profiles (created_at desc);

comment on index public.profiles_created_range_idx is
  'Phase 13 analytics: platform user registration counts by creation date.';

-- Verification queue/reporting by request creation date and status.
create index if not exists navr_created_range_idx
  on public.network_account_verification_requests (created_at desc)
  include (status);

comment on index public.navr_created_range_idx is
  'Phase 13 analytics: account verification request counts by creation date and status.';
