# Production Verification RPC Parity Repair

**Snapshot date:** 29 December 2026  
**Status:** Repair prepared on an isolated GitHub branch; not applied to any hosted database.  
**Release state:** Production remains NO-GO until this repair is independently reviewed, tested against a disposable local PostgreSQL 17 database, and scheduled through an owner-approved migration plan.

## Finding

A read-only comparison of the Phase 06 migration source with the hosted Production PostgreSQL catalog found that 12 function declarations present in `supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql` were absent from Production at the time of inspection.

Missing declarations:

- `public.consume_rate_limit`
- `public.issue_verification_code`
- `public.escalate_verification_to_manual_review`
- `public.is_screenshot_duplicate`
- `public.record_network_account_screenshot`
- `public.expire_verification_requests`
- `public.get_my_verification_state`
- `public.admin_list_verification_screenshots`
- `private.record_campaign_event`
- `public.admin_get_campaign`
- `private.worker_stats`
- `public.admin_get_worker_stats`

The Production catalog also lacked `public.network_account_screenshots`. The existing `public.admin_list_verification_queue` definition reads that table, so the missing relation is also a dependency of the Admin verification queue.

The active application call sites in `src/lib/verification/core/pipeline.ts` and the Worker verification page call the missing code issuance, state, duplicate-check, manual-review and screenshot metadata RPCs. The screenshot submission path also called the missing `consume_rate_limit` RPC before attempting the verification workflow.

## Production preflight (read-only)

The same inspection confirmed:

- `public.network_account_verification_requests` existed and contained 0 rows at the time of the query.
- No malformed or duplicate code hashes were present in that table.
- `public.network_account_screenshots` and `public.consume_rate_limit` were absent.
- The Phase 17.3 `public.service_hit_rate_limit` RPC was present.
- Existing attempt and network-evidence triggers were present.

These are point-in-time catalog/count checks, not an end-to-end live user test. No verification was started, no screenshot was uploaded, and no user data was changed.

## Repair scope

The proposed migration `20261229125300_phase20_5_verification_rpc_parity_repair.sql` is additive and scoped to the non-financial network-account verification feature:

1. Restore the globally unique verification code-hash index.
2. Restore the append-only `public.network_account_screenshots` metadata table, its owner/Admin read policies, and its mutation-blocking triggers. Screenshot bytes remain in the existing private Storage bucket.
3. Restore the service-role-only code issuance, manual-review escalation, duplicate-hash, screenshot-recording, and expiry functions.
4. Restore the authenticated owner-only verification-state function. Its result omits code hashes and reviewer details.
5. Restore the Admin screenshot metadata reader with a database-side `verification.view` permission check.
6. Explicitly revoke default function/table exposure and grant only the required roles. Security-definer functions pin an empty `search_path`.

The migration is compatible with a clean migration chain where Phase 06 already created these objects: it uses `CREATE TABLE IF NOT EXISTS`, idempotent index creation, and trigger/policy replacement, while `CREATE OR REPLACE FUNCTION` restores the intended function definitions.

## Application correction

The screenshot flow no longer calls the absent `consume_rate_limit`. It applies the existing HMAC-backed shared limiter with a 12-per-hour per-user budget, in addition to the existing per-user/per-IP gate. Raw limiter bucket keys are hashed by the existing shared limiter implementation.

A screenshot metadata RPC error or rejected request is now caught and logged as the safe marker `verification_screenshot_audit_write_failed`. The already-committed verification decision and private Storage file are preserved; an audit metadata failure is not misreported as a rollback.

## Deliberately excluded

These remaining missing functions are outside this narrow repair and require separate dependency analysis:

- `private.record_campaign_event`
- `public.admin_get_campaign`
- `private.worker_stats`
- `public.admin_get_worker_stats`

The missing legacy `public.consume_rate_limit` is intentionally not recreated because the application now uses the existing shared limiter.

The broad Phase 06 migration is not replayed. This repair contains no wallet, deposit, withdrawal, payout, crypto, or campaign-charge operation. No financial function was invoked.

## Verification still required

- Node test suite and CI for the isolated PR.
- Run the new 42-assertion pgTAP file and the existing Phase 06 verification regression against a disposable local PostgreSQL 17 Supabase database using the dependency-focused Phase 02–06 + Phase 17.3 + Phase 20.5 migration set. This does not close the separate full-history replay gap.
- Review the migration diff and privilege/RLS behavior independently.
- Obtain an approved, non-production deployment/restore plan before any hosted migration.

The current Staging project is not schema-equivalent to Production and must not be treated as a disposable restore target. No paid Supabase project/branch was created. This PR is not approval to run the migration against Production.


## Focused local migration verification and full-history limitation

The initial CI attempt tried a clean replay of every repository migration. It stopped before Phase 20.5 at `20261223075156_phase16_4_cleanup_report_processing_analytics_refresh.sql`, because that migration alters `public.account_reports`, which does not exist in the clean database created from the tracked migration files.

This is a pre-existing source-history limitation, not a Phase 20.5 migration error:

- The Phase 10 live database contract records that the original account-appeal / account-report base schema was already installed in Supabase and that its SQL source files were not present in the repository when the integration began.
- The older Phase 10 draft migration files were intentionally removed because they used different draft table and RPC names; the regression test explicitly asserts those stale filenames remain absent.
- Production has `account_reports`, `account_report_events` and `account_report_internal_notes`, including their RLS metadata, but the tracked migration history has no creation migration for those tables.
- The Phase 16.4 precheck itself expects `account_reports` to exist before applying that migration.

The CI database test therefore uses an explicit, disposable, dependency-focused set: Phase 02 base migrations, Phase 05 account management, Phase 06 verification/tasks, Phase 06 Storage, Phase 17.3 shared rate-limiter infrastructure, and this Phase 20.5 repair. It then runs only the existing Phase 06 verification regression (test 17) and this PR's 42-assertion parity test (test 47). The original repository migration and SQL test source trees are restored in the CI checkout before the Node regression suite runs.

**This focused database test is not a full migration-chain replay and is not a Production restore or migration approval.** The full-history replay remains blocked until the original Phase 10 live schema source or an independently validated canonical baseline artifact is recovered. No synthetic `account_reports` placeholder is created, no hosted schema is changed, and no user data is read or modified.
