# A.6.3 — Browser, Route, Performance & Synthetic Beta Validation

**Date:** 27 December 2026  
**Status:** CI SUCCESS — implementation and automated validation complete  
**Parent:** A.6.2 Draft PR #91  
**Release tracker:** Issue #72 remains open; Production remains NO-GO.

## Scope

- Run the existing mobile dashboard navigation and network-account UI suites in a real Chromium browser in GitHub Actions.
- Extend the local production-build smoke across the public entry points, auth recovery, support/maintenance and metadata routes.
- Verify signed-out access to Account, Profile, Worker, Advertiser and Admin routes redirects to sign-in while preserving the intended path.
- Verify background-job, email-delivery and announcement Cron entry points fail closed when no `CRON_SECRET` is present.
- Re-run the bounded GET-only performance profile against the local production build.
- Document the synthetic beta persona matrix and the limits of each test.

## Implementation

- Browser-only `esbuild` and `playwright` packages are installed in the ephemeral GitHub Actions runner with `--no-save --no-package-lock`; they are not added to the project dependency manifest.
- Chromium is installed in CI so the optional browser suites do not silently skip due to a missing browser.
- The route smoke starts Next.js on loopback and uses only a local Supabase HTTP stub.
- The fake Auth endpoint returns HTTP 401, making protected-route checks verify signed-out behavior.
- The browser harness uses synthetic in-memory network-account records and stubbed actions.
- The load runner is GET-only, redirect-manual, localhost-only in this workflow, capped at 40 requests and concurrency 2, with a 15-second duration and 1 MiB response ceiling.

## Safety boundary

- No credentials or GitHub secrets are injected into the workflow.
- The local app server strips `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_ACCESS_TOKEN`.
- No hosted Supabase, Staging or Production URL is contacted.
- No database migration, DDL, seed, Auth user creation, Storage upload, SMTP connection, email send, Cron invocation, scheduled job, background worker or deployment is performed.
- No wallet, balance, deposit, withdrawal, campaign charge, reward settlement, crypto or real-money path is run.
- All browser interactions use synthetic fixtures; no persistent account changes are sent.

## CI evidence

**Final GitHub Actions run:** [#52097358405](https://github.com/mdleyon511-cpu/al-task/actions/runs/52097358405) — SUCCESS. All workflow steps completed successfully.

| Validation | Result |
|---|---:|
| A.6.3 focused contracts | 7 passed, 0 failed |
| Full Node regression suite | 987 passed, 0 failed, 74 skipped (1,061 total) |
| Integration-helper suite | 172 passed, 0 failed, 39 skipped (211 total) |
| Chromium browser suite | 21 passed, 0 failed, 0 skipped |
| Dependency audit | 0 vulnerabilities |
| ESLint | 0 errors, 30 warnings |
| TypeScript | Passed |
| Production build | Passed |
| Local route/auth/Cron smoke | 19/19 checks passed |
| Production safety audit | Passed |

### Local route coverage

Nine public routes returned HTTP 200: `/`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/support`, `/maintenance`, `/robots.txt` and `/sitemap.xml`.

Seven signed-out protected routes redirected to `/login` with their original `next` path preserved: `/account`, `/profile`, `/worker`, `/worker/tasks`, `/advertiser`, `/advertiser/campaigns` and `/admin`.

The three Cron routes (`/api/cron/background-jobs`, `/api/cron/email-delivery`, `/api/cron/announcements`) failed closed with HTTP 503 when no Cron secret was configured.

### Bounded local performance result

The local production build completed 40/40 GET requests across `/`, `/login`, `/signup` and `/support`, using concurrency 2. Error count was 0, throughput 74.6 requests/second, mean latency 26.77 ms, p95 37.79 ms, p99 41.24 ms and maximum latency 41.57 ms. The configured p95 and zero-error thresholds passed. These are isolated CI-loopback measurements, not Production capacity claims.

The full Node suite includes 74 skipped tests (mostly environment-specific OCR/integration-helper cases); the dedicated Chromium suite ran all 21 browser tests with no skips. ESLint completed with no errors and 30 warnings across the repository.

A failed run before this successful run exposed three old hard-coded test expectations for the route list. Those historical test contracts were updated to match the expanded loop-based route matrix; the final full suite then passed with zero failures.

## Release status

A.6.3 does not replace an independent human code review, hosted Staging verification, owner setup, legal/privacy approval, backup/restore evidence or the remaining Issue #72 release gates. Production remains NO-GO.
