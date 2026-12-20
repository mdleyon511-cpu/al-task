# Phase 13.1 — Analytics Foundation & Database Audit

## Scope

This phase prepares the database and shared application code for Worker, Advertiser, and Admin reporting. It does not implement the three reporting dashboards; those are Phase 13.2–13.4. CSV export and report filtering UI remain in Phase 13.5.

## Live database audit

Project: al-task (wcflyotjvxekzfwgrzmr)  
Database: PostgreSQL 17.12  
Audit date: 2026-12-20

The live migration ledger includes the Phase 02 analytics migration and the Phase 07–12 migrations. It does not include the Phase 06 migration family. The database currently has:

- public.admin_analytics_summary(): exists; SECURITY DEFINER; fixed empty search_path; executable by authenticated, not anon. Its body calls private.require_admin_permission('analytics.view') before returning platform-wide aggregate data. This intentional privileged boundary was inspected and left unchanged.
- public.get_my_worker_stats() and public.get_my_worker_progress(): exist as SECURITY INVOKER functions with fixed empty search_path and zero caller-supplied user arguments.
- public.admin_dashboard_stats(): absent, while the existing Admin dashboard page references it. This is a pre-existing Phase 06 integration gap, not introduced or silently repaired by Phase 13.1.
- public.search_available_tasks(): previously identified as absent from the live database although the Worker Find Tasks route references it. The Phase 06 migration is not present in the live ledger. Do not blindly replay the whole Phase 06 migration as part of analytics work.

## Source tables and access control

The reporting source tables already exist. RLS is enabled on the audited tables, including:

- profiles
- wallet_transactions
- task_submissions
- campaigns
- network_account_verification_requests
- support_tickets
- deposit_requests
- withdrawal_requests
- user_network_accounts

Owner-scoped policies remain in place for worker and advertiser data, and permission-scoped policies remain in place for admin access. No RLS policy, grant, or public view was changed in this phase.

## Existing index coverage reused

The audit confirmed that the schema already has useful indexes for:

- worker submission-date lookups: ts_worker_idx(worker_id, submitted_at DESC)
- campaign status and campaign/service lookup: campaigns_status_idx, campaigns_service_idx
- advertiser campaign creation history: campaigns_advertiser_idx(advertiser_id, created_at DESC)
- wallet owner/date and transaction type/date lookups: wt_user_created_idx, wt_type_idx
- support-ticket creation history: st7_created_idx
- deposit and withdrawal status/date and owner/date lookups.

These were not duplicated.

## Additive indexes

Migration 20261220114000_phase13_analytics_foundation.sql adds only the following indexes:

| Index | Purpose |
| --- | --- |
| wt_worker_earnings_range_idx | Worker reward-credit history by user and date |
| ts_worker_reviewed_range_idx | Worker completion/review trends by reviewed date |
| ts_campaign_submitted_range_idx | Campaign submission/status trends by submission date |
| campaigns_advertiser_launched_range_idx | Advertiser campaign status, capacity, progress and budget by launch date |
| campaigns_service_launched_range_idx | Service/network campaign trends by launch date |
| profiles_created_range_idx | Platform user registration trends |
| navr_created_range_idx | Account verification request trends by creation date |

All indexes are additive and use IF NOT EXISTS. No rows are inserted, updated, deleted, or backfilled. No table, view, RPC, or RLS policy is created or modified.

## Shared date-range contract

src/lib/analytics/core/date-range.ts strictly validates YYYY-MM-DD input and returns a UTC half-open interval: [startInclusive, endExclusive). The requested final calendar date is included by setting endExclusive to midnight UTC on the following day. Callers must use gte(startInclusive) and lt(endExclusive) against timestamp columns; do not wrap indexed timestamp columns in DATE() or timezone conversion expressions.

The helper deliberately does not choose a default range or impose a product-specific maximum date window. Those choices belong to the reporting endpoints/UI in later Phase 13 parts.

## Security advisor baseline

At audit time Supabase reported existing warnings:

- 109 authenticated-executable SECURITY DEFINER functions.
- Leaked-password protection disabled.
- 27 tables with multiple permissive policies.

These are project-wide pre-existing findings. Phase 13.1 does not bulk-revoke privileged RPCs or rewrite RLS policies because that would be unrelated and could break established workflows. The existing admin_analytics_summary() has a pinned empty search_path and checks analytics.view.

## Verification limits

- The live project was inspected through read-only SQL before applying the new migration.
- GitHub Actions runs Node tests, integration-helper tests, ESLint, TypeScript, and a production build; the workflow does not run pgTAP.
- Supabase lists pgTAP as available but not installed, so no claim is made that pgTAP ran.
- The reporting tables currently have little/no production history to benchmark. Index presence and definitions can be verified, but realistic query-plan/load benchmarks belong after data exists and will be revisited in Phase 13.5 / Phase 17.

## Phase 13.1 exit criteria

- Live schema, RLS, analytics RPCs and existing indexes audited.
- Missing report query indexes added without duplicating existing indexes.
- Shared strict UTC date-range parser and Node regression tests added.
- No public reporting endpoint or broader permissions introduced.
- Existing Phase 06 missing-RPC gap recorded separately for controlled remediation.
