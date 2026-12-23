# Phase 16.4 — Cleanup, Report Processing & Analytics Refresh

## Scope delivered

Phase 16.4 extends the Phase 16.2 worker and Phase 16.3 delivery registry with four bounded, server-only handlers:

- `reservations.expire`: releases expired active task reservations in batches of at most 100 using `FOR UPDATE SKIP LOCKED`. The existing reservation lifecycle and status enum remain authoritative.
- `temporary_files.cleanup`: removes only object paths explicitly registered in the private cleanup queue, only from the new private `temporary-files` bucket and only under `tmp/<owner>/<filename>`. Existing `profile-avatars`, `account-appeals`, and `support-attachments` buckets are intentionally excluded.
- `reports.triage`: annotates open account and task reports with an age-only `new`, `aging`, or `overdue` hint (24-hour and 72-hour thresholds). It does not change report status, reviewer assignment, profile/account status, wallet balances, campaign state, or moderation decisions.
- `analytics.refresh`: runs PostgreSQL `ANALYZE` on the nine source tables used by analytics/reporting. The current Phase 13 RPCs calculate results live, and the live database has no materialized views; this job refreshes planner statistics, not user-visible metric snapshots.

## Recurrence and execution

The migration inserts one bootstrap run per job. After a successful bounded pass, each handler schedules its next run using the existing service-only `service_enqueue_background_job` RPC and an idempotency key derived from the parent run ID (so retries create at most one successor). The existing `/api/cron/background-jobs` route remains protected by `CRON_SECRET` and processes batches of 10.

No external Vercel/host schedule is configured by this phase. Jobs remain pending until the protected route is invoked by a trusted scheduler or operator. A recurring queue is not itself a scheduler.

## Storage safety

Only `tmp/<owner>/<filename>` keys in the new private `temporary-files` bucket can enter the cleanup queue. The queue uses lease tokens, bounded attempts, safe error codes and retry backoff. The migration does not scan or delete pre-existing storage buckets or unreferenced durable evidence. Upload code should call `registerTemporaryFileForCleanup` after a successful upload.

## Security and rollback

Private queue tables have RLS enabled and no direct client/service-role table grants. All public RPCs are SECURITY INVOKER wrappers granted only to `service_role`; private implementations use SECURITY DEFINER with an empty search path. No report triage path performs account enforcement.

The rollback is guarded. It refuses to run after any Phase 16.4 job has executed, any temporary cleanup queue history or stored temporary object exists, or report triage metadata has been persisted. It never deletes queued temporary data or report history as part of rollback.

## Verification notes

- Node contract tests cover handler registration, bounded/skip-locked processing, cleanup bucket allow-list, non-punitive report triage, idempotent recurring enqueue, and guarded rollback.
- The pgTAP database suite is committed at `supabase/tests/database/42_phase16_4_cleanup_report_analytics.test.sql`. As with earlier phases, run it only where pgTAP is installed; do not claim it ran on hosted Supabase if the extension is unavailable.
- The production migration should be applied only after the GitHub checks pass. Then verify the ledger version, enabled job definitions, RPC privileges, private bucket, RLS state, and zero retained temporary cleanup test rows.
