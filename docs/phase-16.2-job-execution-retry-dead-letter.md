# Phase 16.2 — Job Execution, Retry & Dead Letter Engine

**Status:** execution engine implementation  
**Database migrations:** `20261223061640_phase16_2_job_execution_retry_dead_letter.sql` and `20261223061729_phase16_2_claim_output_ambiguity_fix.sql`

## What changed

Phase 16.2 builds on the Phase 16.1 registry. It adds a private attempt-history table, atomic worker claiming, fenced leases, heartbeat, safe completion, retry scheduling, expired-lease recovery, dead-letter transitions and reason-bearing manual retry. Each attempt has its own durable row; its outcome fields are finalized once for that lease.

## Worker execution model

1. A server-side worker supplies its random worker ID and the exact job keys for which it has an implementation.
2. The database verifies those keys against the fixed registry and claims only enabled, pending, due work.
3. Claims use `FOR UPDATE SKIP LOCKED`, so concurrent worker requests do not claim the same run.
4. Every claim increments the bounded attempt counter, creates a fresh UUID fencing token and inserts one attempt-history row.
5. The worker must present the current run ID and lease token for heartbeats and completion. An expired or replaced token cannot complete a run.
6. Leases cannot extend past the configured per-job timeout.

The worker only claims keys present in the server-side handler registry. That registry is intentionally empty in Phase 16.2; Phase 16.3 wires the approved notification, announcement and email adapters. Until then, the protected worker endpoint can recover expired leases but does not claim unwired work.

## Retry and dead-letter policy

- Retryable failures use exponential delay: 5, 10, 20, 40 seconds and so on, capped at 300 seconds.
- The job definition's `max_attempts` is snapshotted on enqueue and remains the hard automatic retry ceiling.
- Non-retryable failures become `failed`.
- Retryable failures at the attempt ceiling become `dead_letter`.
- An expired lease is recovered in a bounded batch. If attempts remain, the run returns to pending; otherwise it is dead-lettered.
- There is no infinite retry loop.
- A manual retry can only requeue a `failed` or `dead_letter` run, only while its handler is enabled, and at most three times. Each manual retry requires an 8–500 character reason, a dedicated permission and an Admin activity log entry. The reason does not change the payload or bypass the attempt cap within a retry cycle.

## Security boundaries

- All run/attempt tables stay in the non-exposed `private` schema with RLS enabled and no direct table access for API roles.
- Service worker RPCs are SECURITY INVOKER wrappers; only `service_role` may execute them.
- Private database implementations are SECURITY DEFINER with an empty search path and fully qualified relation names.
- Human Admin retry is a separate SECURITY INVOKER wrapper whose private implementation rechecks `background_jobs.retry` through the authenticated session. Only the existing Super Admin role receives this new permission.
- Error data is an opaque lower-case code only. Provider response text, secrets, payload copies and stack traces are never written into attempt logs.
- Rollback refuses to remove attempt history or manually retried runs.

## New protected endpoint

`GET/POST /api/cron/background-jobs` uses the existing constant-time `CRON_SECRET` check. The endpoint is not added to a schedule yet. Production scheduling remains separate until the hosting plan's cron limits and the Phase 16.3 handlers are confirmed.

## Test coverage

- `supabase/tests/database/40_phase16_2_job_execution_engine.test.sql` verifies privileges, RLS, atomic claiming, attempt logging, heartbeat, success, retry, terminal failure, dead-letter and stale-lease recovery in a rollback-only transaction.
- `tests/phase16/job-execution-engine.test.mjs` checks the database and server contracts as part of `npm test`.
- CI runs the full existing test suite, integration helpers, lint, TypeScript and production build.

## Phase boundary

Phase 16.2 supplies the execution machinery, not application handlers. Phase 16.3 connects existing notification, announcement and email systems to it. Cleanup, report triage and analytics work are reserved for Phase 16.4. Operations dashboard, monitoring, backup verification and recovery guides remain Phase 16.5.


### Live SQL correction

PostgreSQL treats `attempt_number` as ambiguous inside the claim function because it is also a `RETURNS TABLE` output name. The follow-up migration uses the explicit insert target alias `attempt_row` in the `RETURNING` clause. Both migrations are present in the live Supabase ledger. The claim-return correction is included in the base rollback because it replaces the claim function introduced by the Phase 16.2 base migration. The full transactional smoke test passed after the correction.

### Timeout control

The server worker races every handler against its timeout/lease-loss signal. This ensures the batch regains control promptly even if a future handler is slow to observe its AbortSignal. Lease fencing still prevents a late worker from completing a run after its lease has expired or been replaced.
