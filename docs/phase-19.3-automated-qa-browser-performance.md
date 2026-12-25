# Phase 19.3 — Automated QA, Browser & Performance Validation

**Status:** merged to `main` in PR #59 (merge commit `b26b981489e26057aaa377545325d0b8209f9edd`). Full CI validation passed on the PR head. The validation targets are isolated local harnesses and a locally started production build only. No production website, production account, or live user data is used.

## Automated QA baseline

The normal quality workflow continues to run:
- locked dependency installation and high-severity npm audit;
- the full Node regression suite and integration-helper suite;
- ESLint, TypeScript and production build;
- Phase 19.3 static safety contracts.

Two previously optional Chromium suites are now executed by a dedicated CI job after the main validation job. The browser job installs pinned test-only tooling (`playwright@1.66.1`, `esbuild@0.28.2`), installs Chromium, checks that the browser executable exists, and then runs `npm run test:browser`. The dependency preflight prevents missing Playwright/Chromium from turning the browser suite into a successful all-skipped run.

Browser tests exercise the actual React components in local harness pages:
- mobile navigation: focus entry/return, Tab/Shift+Tab trap, Escape/backdrop close, expanded state and desktop behavior;
- add-account screen: dialog semantics, keyboard navigation, client validation, allow-listed submit fields, search behavior and no horizontal overflow at 320/390/768/1280 CSS-pixel widths.

These are real Chromium interactions. The CI run completed **21 browser tests: 21 passed, 0 failed, 0 skipped**. They are not a full authenticated end-to-end run against the hosted Supabase project.

## Production-build route smoke

After `next build`, CI starts the built Next.js application on `127.0.0.1` and checks:
- `GET /login` and `GET /signup` return HTML successfully;
- unauthenticated `GET /api/cron/background-jobs` and `GET /api/cron/email-delivery` fail closed with HTTP 503 because the smoke job deliberately provides no `CRON_SECRET`;
- protected cron responses retain `Cache-Control: no-store`.

The CI build/runtime use a lightweight Supabase HTTP stub on `127.0.0.1:54321`: public site settings return an empty list and Auth returns a signed-out response. The stub is local, read-only and does not proxy requests. No Supabase project is contacted and no secret, cookie, production user, or business mutation is involved.

## Bounded local performance smoke

The production-build smoke then runs the existing `scripts/load-test/run.mjs` against only `/login` and `/signup` on loopback:
- GET only;
- 2 concurrent workers;
- maximum 40 requests;
- 8-second duration ceiling;
- 10-second per-request timeout;
- 1 MiB response cap;
- zero-error budget and 5,000 ms p95 ceiling.

The output is metadata-only: request count, throughput, status/error counts, p50/p95/p99, response bytes and threshold result. It never records response bodies, cookies or raw request headers. The 5-second p95 is a CI smoke ceiling for this isolated local process, **not** an advertised user-facing SLO or a measurement of the deployed host. The latest verified CI run completed 40/40 requests with 0 errors, p50 27.08 ms, p95 42.71 ms, p99 45.25 ms and 69.41 requests/second.

The load runner's separate remote mode remains locked to an explicitly confirmed HTTPS staging hostname and bounded workload. Production mode is rejected. No staging URL is allow-listed or contacted in this phase.

## Commands

Install the browser-only test tools locally when you need to run Chromium coverage:

```powershell
npm ci
npm install --no-save --package-lock=false esbuild@0.28.2 playwright@1.66.1
npx playwright install chromium
node scripts/qa/assert-browser-dependencies.mjs
npm run test:browser
```

For the production smoke, first build using non-production/local placeholder Supabase settings, then run the script:

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321"
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "example-publishable-key"
npm run build
npm run qa:production-smoke
Remove-Item Env:NEXT_PUBLIC_SUPABASE_URL
Remove-Item Env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
```

The production smoke script starts and stops its own local Supabase stub on port 54321 and Next.js process on port 4179. It does not need a database migration, service-role key, cron secret or browser cookie.

## Boundaries and deferred validation

- No live browser check against the production website was performed.
- No production load test, authenticated user journey, wallet write, task reservation write or campaign launch write was performed.
- No separate staging Supabase database or staging hostname was provided/configured, so authenticated staging E2E and real multi-session write-path stress remain out of scope.
- No database migration is required for Phase 19.3.
- A clean CI result proves the tested local contracts and harnesses. It does not certify deployed-site latency, visual rendering on every device, or hosted Supabase availability.

## Official browser-runner reference

The browser job follows Playwright's CI guidance to install browser dependencies and run the tests in CI, and installs only Chromium because the existing harnesses use Chromium:
- https://playwright.dev/docs/ci
- https://playwright.dev/docs/browsers

## CI result (25 December 2026)

- GitHub Actions runners: updated to Node 24-compatible `actions/checkout@v7` and `actions/setup-node@v7`.
- Dependency audit: passed.
- Node regression suite: 915 total; 841 passed, 0 failed, 74 skipped.
- Integration-helper suite: 211 total; 172 passed, 0 failed, 39 skipped.
- ESLint: 0 errors, 28 existing warnings.
- TypeScript and production build: passed.
- Production route/performance smoke: passed (40/40 GETs, zero errors, p50 27.08 ms, p95 42.71 ms, p99 45.25 ms, 69.41 requests/second in isolated CI).
- Chromium browser suites: 21 passed, 0 failed, 0 skipped.
- Supabase Preview job: skipped because database branching is not enabled; Phase 19.3 does not require a database migration.

**Phase 19.3 completion gate:** passed in PR #59. The GitHub merge commit is `b26b981489e26057aaa377545325d0b8209f9edd`.
