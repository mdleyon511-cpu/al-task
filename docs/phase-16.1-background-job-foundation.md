# Phase 16.1 — Background Job Foundation & Architecture

**Status:** implementation foundation prepared for the Phase 16 worker engine  
**Database migration:** `20261223060037_phase16_1_background_job_foundation.sql`

## What this part establishes

Phase 16.1 introduces one private, allow-listed job registry and a durable run record. It creates the data contract needed by the worker engine without starting a worker, activating a schedule, changing existing customer workflows or creating a second copy of domain work.

The current Supabase project was checked before implementation. It is healthy on PostgreSQL 17.12. The `pgmq` and `pg_cron` extensions were not installed at the time of the audit. This part therefore uses standard PostgreSQL tables and narrow functions already compatible with the deployed Supabase setup. It does not install or expose a new queue extension.

## Database objects

### `private.background_job_definitions`

The registry contains only the reviewed job types:

| Job key | Purpose | Initial state |
| --- | --- | --- |
| `notifications.delivery` | Bounded notification delivery work | Disabled |
| `announcements.publish` | Scheduled announcement publication/delivery | Disabled |
| `email.outbox` | Existing transactional email outbox dispatch | Disabled |
| `reservations.expire` | Expired task reservation cleanup | Disabled |
| `temporary_files.cleanup` | Explicitly approved temporary-object cleanup | Disabled |
| `reports.triage` | Report-processing triage, never automatic punishment | Disabled |
| `analytics.refresh` | Derived analytics refresh only | Disabled |

A definition records a payload version, retry ceiling, timeout and bounded batch size. All seven entries remain disabled until their matching server-side handlers are implemented in later Phase 16 parts. A disabled definition cannot accept a new job.

### `private.background_job_runs`

Each run records its allow-listed job key, unique idempotency key, small JSON object payload, payload version, retry ceiling, timeout, next eligible time, state, lease/fencing metadata and a safe error code.

Allowed states are `pending`, `running`, `succeeded`, `failed`, `dead_letter` and `cancelled`. The database rejects malformed job keys, large/non-object payloads, invalid idempotency keys, unbounded retry/time values, inconsistent lease state and inconsistent terminal state.

The unique pair `(job_key, idempotency_key)` makes duplicate enqueue attempts converge on the same run record. Duplicate requests return the existing run state rather than creating another action.

## Security model

- Both tables are in the non-exposed `private` schema and have RLS enabled.
- No client-facing RLS policies exist. Direct table privileges are revoked from `public`, `anon`, `authenticated` and `service_role`.
- The private enqueue implementation is `SECURITY DEFINER` with an empty `search_path`, fully qualified table references, payload validation and a fixed registry lookup.
- The public RPC wrapper is `SECURITY INVOKER`. Execute is revoked from `PUBLIC`, `anon` and `authenticated`; only `service_role` can call it.
- There is no caller-provided handler name, arbitrary URL, SQL, shell command, raw exception text, provider response or secret field in the run contract.
- Error records accept only short, machine-readable codes. Full stack traces and personal data are not stored in this job foundation.

## Existing systems intentionally preserved

The existing private email outbox remains authoritative. The existing `private.email_outbox` table is the source of truth for each transactional email record. The existing announcement delivery records remain authoritative and are the source of truth for announcement recipients. The job registry will orchestrate bounded handlers in later parts; it must not duplicate email or announcement delivery rows.

Task reservation expiry must retain the established campaign-then-reservation locking order. Cleanup must never target avatars, task proofs, deposit proofs, network evidence, appeal evidence or support attachments. Reports remain human-reviewed: the report job may prepare and notify reviewers, but must not automatically restrict or ban an account. Analytics refresh may only update derived data if a later audit proves it is needed.

## Precheck, migration and verification

1. Run the read-only SQL in `supabase/prechecks/phase16_1_background_jobs_precheck.sql`. The private schema must exist, both new tables and both functions must be absent, and `service_role` must already have private-schema usage.
2. Apply the one additive migration in `supabase/migrations/20261223060037_phase16_1_background_job_foundation.sql`.
3. Run `supabase/tests/database/39_phase16_1_background_job_foundation.test.sql` on a test/scratch database. It checks RLS, table/function privileges, the wrapper's invoker mode, the fixed registry and bounded defaults inside a rollback-only transaction.
4. Verify the live objects using read-only catalog queries after applying the migration. No live worker or scheduler should be triggered by this part.
5. The standard Node test suite includes `tests/phase16/background-job-foundation.test.mjs`.

The `pgmq` and `pg_cron` extension checks in the precheck are informational only. Phase 16.1 does not require either extension.

## Rollback

Use `supabase/rollback/20261223060037_phase16_1_background_job_foundation_rollback.sql` only before any run record has been enqueued. It deliberately stops with an error if any run exists, rather than silently discarding job history. Export and reconcile run records before planning a later rollback.

## Phase boundary

This part is the schema and enqueue foundation only. It does not claim that jobs are already executing, retrying, scheduled, monitored or automatically delivered.

**Phase 16.2** adds atomic claims, leases, concurrency control, retries, stale-lease recovery, dead-letter handling and guarded manual retry. Phase 16.3 connects the existing notification, announcement and email workflows. Cleanup, report triage, analytics refresh and operations monitoring follow in Phase 16.4 and 16.5.

No cron schedule is activated in Phase 16.1. In particular, no Vercel or Supabase Cron schedule is configured here. Production scheduling must be chosen only after the deployed hosting plan's limits and the worker's safe execution path are confirmed.
