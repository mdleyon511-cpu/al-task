# A.6.1 — Full QA Baseline Review

**Date:** 27 December 2026  
**Status:** Full read-only CI baseline PASS; Draft PR pending independent review  
**Parent:** A.5.6 branch `security/phase-a5.6-cron-observability-2026-12-27` (Draft PR #89)  
**Release tracker:** Issue #72 remains open; Production release remains NO-GO.

## Validation evidence

- [A.6.1 GitHub Actions — Run #52091409899](https://github.com/mdleyon511-cpu/al-task/actions/runs/52091409899) — **SUCCESS**.
- Dependency audit: `npm audit --audit-level=high` — **0 vulnerabilities**.
- Dedicated A.6.1 workflow/smoke safety contracts: **5 passed / 0 failed / 0 skipped**.
- Complete Node regression suite: **1,050 total; 976 passed; 0 failed; 74 skipped; 0 cancelled**.
- Integration-helper suite: **211 total; 172 passed; 0 failed; 39 skipped; 0 cancelled**.
- ESLint: **0 errors / 30 warnings**. Warnings are existing repository lint debt and do not fail the current lint command; they remain visible and are not represented as clean.
- TypeScript: `tsc --noEmit` — **PASS**.
- Next.js production build: **PASS** using only local fake Supabase URL/key values. Next.js generated 96 static/partial-prerender routes.
- Local production-route smoke: **PASS**:
  - `/login` — HTTP 200, HTML.
  - `/signup` — HTTP 200, HTML.
  - `/api/cron/background-jobs` — HTTP 503 with no-store, because CRON_SECRET was deliberately absent.
  - `/api/cron/email-delivery` — HTTP 503 with no-store, because CRON_SECRET was deliberately absent.
- Bounded loopback GET load profile: **40/40 successful requests, 0 errors**, concurrency 2, p95 **40.27 ms**, p99 **42.72 ms**, max **44.28 ms**, 74.83 requests/second. These are measurements from the disposable GitHub runner against its own loopback Next.js server, not a hosted-production benchmark or user-experience guarantee.
- Production release workflow safety audit: **PASS**. Manual dispatch only, main-only execution, selected GitHub Environment, exact commit checkout, read-only contents permission, and no automatic deployment/database migration operation.

## Scope and safety controls

- The workflow installs the lockfile with `npm ci`, audits dependencies, runs all Node and integration-helper tests, ESLint, TypeScript, production build, loopback smoke/performance checks, and the read-only production release workflow audit.
- The smoke server binds only to `127.0.0.1` and uses a local fake Supabase HTTP stub. It strips `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_ACCESS_TOKEN` from the child server environment.
- Workload is GET-only, constrained to `/login` and `/signup`, concurrency 2, 15 seconds, a maximum of 40 requests, and a 1 MiB per-response limit. It records only aggregate metadata, never response bodies, cookies, headers or production data.
- The unauthenticated background-job and email cron entry points are explicitly expected to fail closed with HTTP 503 when CRON_SECRET is absent.
- The release safety audit reads source/configuration only. It does not dispatch a release, deploy to Vercel, connect to Supabase, or execute a migration.
- No Production or Staging database, auth user, Storage object, scheduler, email, or external service was changed or invoked.

## Skips and lint debt

- The 74 skipped Node tests and 39 skipped integration-helper tests are environment-dependent cases. They are not counted as passes; the workflow reports zero failures.
- ESLint currently reports 30 warnings and zero errors. A.6.1 records this accurately rather than claiming the repository is warning-free. Warning cleanup can be targeted during later QA remediation without broad mechanical edits.
- Live browser interactions, real Staging Data API/RLS/Storage behavior, hosted SMTP delivery, cron scheduling, production performance, and backup restore remain outside this local baseline and are reserved for the following A.6 work items / authorized operator gates.

## Explicit exclusions

- No real Supabase URL, publishable key, service-role key, database password, SMTP credential, or CRON_SECRET was injected into the workflow.
- No staging/production deployment, migration, seed, backup export, or restore was run.
- No real email, notification, announcement publication, background job, or cron worker was triggered.
- No wallet, ledger, payment, campaign charge, reward settlement, deposit, withdrawal, crypto, or real-money operation occurred.
- No paid resource was created.

## Remaining gates

- Draft PR #90 requires an independent review; preserve dependency order after #86 → #87 → #88 → #89.
- A.6.2 still needs disposable PostgreSQL/RLS/Admin/Storage regression and rollback evidence.
- A.6.3 still needs the planned browser, route, performance and synthetic-beta matrix.
- A.6.4 still needs restore-drill evidence (if an authorised disposable target is available), final report consolidation, and Issue #72 update.
- Owner-controlled environment/reviewer settings, legal/privacy/age/operations approval, seed decisions, and final Go/No-Go remain open.

**Conclusion:** A.6.1 full local/CI quality baseline passes with 0 test failures, while the recorded skips and 30 ESLint warnings remain explicit. This is not a Staging integration sign-off or Production release approval.
