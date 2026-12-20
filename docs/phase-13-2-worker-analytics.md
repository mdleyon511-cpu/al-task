# Phase 13.2 — Worker Analytics

## Scope

Add a dedicated authenticated Worker Analytics page at /worker/analytics, backed by a read-only database RPC. Existing Phase 12 progress and achievement milestone behavior remains separate and unchanged.

## Metric definitions

- **Tasks submitted**: worker submissions whose submitted_at falls within the selected inclusive UTC date range.
- **Approved reviews**: submissions with status paid whose reviewed_at falls within the range.
- **Rejected reviews**: submissions with status rejected whose reviewed_at falls within the range.
- **Awaiting review**: submissions still in in_queue or pending whose submitted_at falls within the range.
- **Approval rate**: approved reviews divided by approved plus rejected reviews in the range. Pending work is excluded from the denominator. The rate is null when the range contains no completed review decisions.
- **Task rewards earned**: the sum of wallet_transactions.available_delta for worker_reward_credit entries whose created_at falls within the range. Deposits, withdrawals, admin adjustments, and other wallet movements are excluded.
- **Earnings history**: the latest 20 individual worker reward-credit entries for the selected range.

Submitted counts use submission time; approved/rejected counts use review time; credited rewards use ledger transaction time. The UI labels all reporting dates as UTC so those event-date definitions are consistent.

## Date filters and grouping

The UI supports daily, weekly (Monday-start), and monthly buckets. Input dates are inclusive calendar days and timestamp queries use UTC half-open boundaries. The RPC rejects invalid or reversed dates, ranges longer than 366 inclusive days, and unsupported grouping values. Empty time buckets are returned so charts do not silently skip days or months.

## Security

- RPC: public.get_my_worker_analytics(date,date,text).
- SECURITY INVOKER, STABLE, and fixed empty search_path.
- The owner is derived only from auth.uid(); callers cannot provide a worker ID.
- Execute is granted to authenticated only; public, anon, and service_role grants are revoked.
- Existing RLS policies on task_submissions and wallet_transactions remain the row-level security boundary.
- No table, write API, or achievement unlock logic is introduced.

## Live source baseline

At the pre-implementation audit the live database had three wallets and zero task submissions / wallet transaction rows. The function therefore correctly returns empty/zero metrics for accounts without history. Realistic performance benchmarks require representative transaction history and are not claimed here.

## Verification limits

GitHub Actions runs Node regression tests, integration-helper tests, ESLint, TypeScript, and production build. A pgTAP database suite is included for future execution, but the project currently lists pgTAP as available and not installed; no pgTAP execution is claimed.

The live Phase 06 missing RPC issue (search_available_tasks() and admin_dashboard_stats()) remains out of scope; no historical Phase 06 migrations are replayed in this phase.
