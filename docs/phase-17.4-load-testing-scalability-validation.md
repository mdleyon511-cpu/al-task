# Phase 17.4 — Load Testing & Scalability Validation

**Status:** The controlled load-test harness and concurrency-contract regression checks are implemented. End-to-end write-path stress testing remains an operational gate and has not been run against the production project.

## What this part adds

- A Node.js-only load runner in scripts/load-test/run.mjs; no new package or runtime dependency is added.
- Loopback-only local mode by default.
- Remote mode only for an explicitly labelled staging host with HTTPS, an exact hostname allow-list and a separate confirmation value.
- GET-only requests. The runner cannot submit forms, launch or cancel campaigns, reserve tasks, trigger delivery jobs or mutate wallet balances.
- Hard ceilings: local runs are limited to 20 concurrent requests, 60 seconds and 2,000 total requests; remote staging runs are limited to 5 concurrent requests, 20 seconds and 300 total requests.
- Per-request timeouts and response-size caps.
- A metadata-only report with throughput, status counts, error rate, response bytes and p50/p95/p99 latency. Response bodies, cookies, request headers and raw network errors are not included in the report.
- Optional p95 and error-rate budgets, so a team can record a measured baseline before setting a project-specific threshold.
- A loopback HTTP test server proves the runner actually sends concurrent GET requests and records failures without retaining response bodies.

## Concurrency and capacity contracts reviewed

The regression suite protects critical serialization mechanisms already present in AL Task:

1. **Concurrent login throttling:** the auth flow awaits the shared limiter; Phase 17.3 stores keyed buckets in Postgres and serializes each bucket with a transaction advisory lock. A deterministic concurrent unit test verifies that a burst against one atomic RPC bucket has one shared ceiling. This models the RPC contract; it is not a live multi-session Supabase stress run.
2. **Concurrent task reservations:** reserve_task locks the target campaign row (and any stale-reservation campaign) in deterministic ID order before releasing stale reservations, checking held capacity and inserting a reservation.
3. **Concurrent campaign launch:** launch_campaign preserves request-ID replay handling and uses campaign_charge plus the request ID as the wallet transaction idempotency key. A real concurrent financial write test is intentionally excluded from the GET-only runner.
4. **Concurrent notification delivery:** the Phase 16 worker claims enabled jobs with FOR UPDATE SKIP LOCKED, creates a fresh lease token and completes through the matching fenced service RPC.
5. **High-volume reads:** task search requests 20 rows per page; worker submission history is capped at 50 and advertiser campaign history at 100.

These are source/database contract checks plus existing unit and database tests. They do not substitute for observing simultaneous database sessions under a representative workload.

## Local run (PowerShell)

Start the local application first. Then, from the repository root:

    $env:AL_TASK_LOAD_ENV = "local"
    $env:AL_TASK_LOAD_BASE_URL = "http://127.0.0.1:3000"
    $env:AL_TASK_LOAD_PATHS = "/,/login"
    $env:AL_TASK_LOAD_CONCURRENCY = "2"
    $env:AL_TASK_LOAD_DURATION_SECONDS = "10"
    $env:AL_TASK_LOAD_MAX_REQUESTS = "100"
    node .\scripts\load-test\run.mjs

The default is deliberately small. Increase concurrency only on a local machine or isolated staging environment under your control. A path can be an authenticated read page when a dedicated QA session is supplied through AL_TASK_LOAD_COOKIE; the value is sent as a cookie header but is never printed. Use only a disposable staging account and do not put cookies in source control, screenshots or issue comments.

## Isolated staging run

A remote test requires all safeguards below. Replace the sample hostname with the exact host of a separate staging deployment:

    $env:AL_TASK_LOAD_ENV = "staging"
    $env:AL_TASK_LOAD_BASE_URL = "https://preview.example.test"
    $env:AL_TASK_LOAD_ALLOWED_HOSTS = "preview.example.test"
    $env:AL_TASK_LOAD_CONFIRM_STAGING = "I_CONFIRM_THIS_IS_AN_ISOLATED_STAGING_TARGET"
    $env:AL_TASK_LOAD_PATHS = "/,/login"
    $env:AL_TASK_LOAD_CONCURRENCY = "2"
    $env:AL_TASK_LOAD_DURATION_SECONDS = "10"
    $env:AL_TASK_LOAD_MAX_REQUESTS = "100"
    node .\scripts\load-test\run.mjs

Never allow-list the production site or a production Supabase URL. The runner rejects the production environment, rejects direct Supabase hosts and rejects remote hosts that are not explicitly allow-listed. Do not set the confirmation variable for a production target. Remote hard limits are intentionally lower than local limits.

Optional budgets:

    $env:AL_TASK_LOAD_P95_BUDGET_MS = "1200"
    $env:AL_TASK_LOAD_MAX_ERROR_RATE_PERCENT = "1"

Choose these values only after measuring a repeatable staging baseline. They are not asserted as AL Task's current SLO.

## Explicitly not load-tested by this runner

The following operations write to business or security state and must not be stress-tested using the production project:

- Signup/login submission and CAPTCHA consumption.
- Task reservation, cancellation and proof submission.
- Campaign launch/cancellation and wallet charging.
- Notification delivery, email delivery and background-job cron routes.
- Admin or account-security mutations.

To test those concurrently, a separate isolated Supabase database, dedicated disposable Worker and Advertiser accounts, test-only wallet funding and deterministic cleanup are required. Those fixtures must be created and destroyed only in that isolated database. The current project workflow does not have a separate staging database configured, so no production write test, database migration or live stress run is claimed here.

## Validation boundary

- The tests/phase17/load-testing.test.mjs tests exercise the runner against a local in-process HTTP server and check the concurrency contracts above.
- The standard npm test script already includes tests/phase17/*.test.mjs; no package or lockfile edit is needed.
- No Supabase migration is required. No production data, wallet balance, role, permission or job state is changed by this phase.
- A representative staging run should record the deployment version, region, test path set, concurrency, duration, request count, p50/p95/p99, error rate and date before any caching or capacity decision is made.

**Phase 17.4 code deliverable:** implemented.

**Phase 17 load-execution gate:** still open until the non-production write-path concurrency and read-load scenarios are run with isolated fixtures.
