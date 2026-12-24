# Phase 17.3 — Shared Security Infrastructure & Error Tracking

**Status:** deployed and verified in Supabase. The migration ledger version is `20261223133925`, and the repository filename is aligned to that exact version.

## Existing infrastructure reused

- Phase 16 background jobs already use database-backed leases, unique idempotency keys, heartbeats and fencing tokens. This phase does not create a second job queue or a competing worker-coordination protocol.
- Authentication, admin permission checks, trusted-IP configuration and the existing CAPTCHA cookie design are retained.
- Rate-limit behavior remains a sliding window with the existing action-specific keys, ceilings and durations.

## Shared rate-limit store

Production limiter.hit() now calls a narrow service-role RPC backed by private.rate_limit_buckets. A per-bucket transaction advisory lock serializes concurrent hits across Vercel/server instances before the current sliding window is read and changed.

- Raw emails, IPs and user IDs never go to Postgres. The server calculates an HMAC-SHA-256 bucket key using the server-only Supabase service key.
- The private table has RLS enabled and no direct table grants, including for service_role; the service can invoke only the narrow RPC.
- Inputs are bounded (up to 1,000 hits and a seven-day window); stale bucket cleanup is opportunistic and bounded to 100 rows.
- If the shared store is unavailable, the limiter fails closed for that action and emits a safe operational event. Supabase Auth's own platform limits remain enabled as a separate control.

The pure in-memory limiter remains only as a deterministic helper for unit tests. Production src/lib/auth/limiter.ts no longer uses a process-local Map.

## Shared CAPTCHA one-use enforcement

The encrypted HttpOnly challenge cookie and server-only answer remain unchanged. A verified challenge now submits a SHA-256 digest of its random nonce to a private database table. The unique insert is atomic: only the first server instance can consume the nonce. Wrong answers also consume a challenge, preserving the existing one-attempt policy.

The browser never receives the answer, nonce, nonce digest or service-role credential. If the nonce service is unavailable, CAPTCHA verification fails closed with the existing temporary-unavailable result. Expired nonce rows are removed in bounded batches.

## Error tracking and privacy boundary

Next.js onRequestError instrumentation writes aggregated records to private.platform_error_events.

Stored fields are limited to route template (not requested URL/query string), route type and HTTP method, error class and optional framework digest, first/last seen times and occurrence count.

Raw error messages, stack traces, IP addresses, user IDs, emails, request headers, cookies and provider credentials are never persisted. Duplicate occurrences are aggregated by a SHA-256 event key. Old events are deleted in bounded batches after 30 days. If the database recorder is unavailable, a small redacted structured event is emitted to server logs.

This supplies central error trend visibility without introducing a third-party telemetry dependency or shipping user data to another vendor. It is metadata aggregation, not a full stack-trace/APM product.

## Validation

- Async limiter tests cover keyed hashing, allowed/blocked results, retry time and fail-closed behavior.
- CAPTCHA shared-store tests cover first consume, replay, wrong-answer consumption and outage behavior.
- Static contracts cover all action gates and direct Admin route limits using the shared async interface.
- pgTAP checks table isolation, RPC grants, wrapper execution modes, advisory-lock serialization and atomic nonce insert.
- Full GitHub Actions test, integration-helper, lint, typecheck and production build checks are required before merge.

## Deployment and operational notes

No additional environment variable is required. The server-only SUPABASE_SERVICE_ROLE_KEY supplies the HMAC key and executes the narrowly granted RPCs. Keep this key out of all browser bundles and Git history. The existing TRUSTED_IP_HEADER must still name only a header guaranteed to be overwritten by the hosting edge; without one, IP-based limits remain deliberately skipped.

Phase 16 background-job lease coordination remains the authoritative worker mechanism. A trusted scheduler must still invoke the existing protected worker route.

### Rollback

Revert the application code before running supabase/rollback/20261223133925_phase17_3_shared_security_infrastructure_rollback.sql. This drops transient rate-limit buckets, nonce records and aggregated error events; it does not alter users, balances, campaigns, reservations, jobs, roles or permissions.