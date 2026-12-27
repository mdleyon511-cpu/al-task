# A.6.3 — Browser, Local Performance & Synthetic Beta Readiness

**Date:** 27 December 2026
**Status:** Implemented; full Chromium and local smoke CI evidence pending
**Parent:** A.6.2 Draft PR #91
**Release tracker:** Issue #72 remains open; Production release remains NO-GO.

## Scope

- Execute the two existing isolated Chromium component harnesses with pinned Playwright 1.66.1 and esbuild 0.28.2.
- Require browser prerequisites to exist before running tests, preventing an all-skipped browser suite from passing CI.
- Cover 21 real Chromium interactions for mobile navigation, keyboard focus management, Escape/backdrop close behavior, navigation, Add Account dialogs, client-side validation, allow-listed form submission, details/unlink flows, network search and responsive overflow.
- Recheck the 20 documented controlled-beta matrix cases and preserve the NO-GO status until owner-controlled environment, legal/eligibility, recovery, support, observability and release approvals are complete.
- Rebuild the production app with local fake Supabase values, then rerun route and bounded performance smoke only against the local loopback Next.js server.

## CI evidence

Run IDs and exact totals are added after the complete workflow finishes. No browser or smoke test is reported as passed before GitHub Actions confirms the result.

## Safety boundary

- Browser automation renders actual React components into local harness pages with local router/navigation and action stubs. It does not navigate to the live AL Task website or connect to Supabase.
- Chromium is installed as ephemeral CI tooling only. The project package lock and production dependencies are unchanged.
- Build/runtime use only fake Supabase values and a local HTTP stub bound to 127.0.0.1:54321.
- The local production smoke binds to 127.0.0.1, checks /login, /signup and fail-closed unauthenticated cron endpoints, then performs at most 40 GETs with concurrency 2, a 15-second duration ceiling, a 10-second request timeout, a 1 MiB response cap, 0% error budget and 5-second local p95 ceiling.
- The local load runner rejects production mode and refuses non-loopback hosts in local mode. No remote staging load test is configured or executed.
- The controlled beta matrix remains documentation/readiness validation only. No participant, tester, real profile, campaign, task proof or external social action is involved. Minors are explicitly excluded from any future participant program.
- No Staging/Production deployment, database, Auth user, Storage object, migration, seed, SMTP, cron, background worker, or provider operation is invoked.
- No wallet, ledger, payment, campaign charge, reward settlement, deposit, withdrawal, crypto or real-money action is performed.

## Pass criteria

- Browser prerequisites confirmed and all 21 Chromium tests pass with zero skips/failures.
- All 20 BETA matrix entries and the owner authorization NO-GO gate are present and consistent.
- TypeScript, ESLint, local production build, local route smoke and production-safety audit pass.
- Local performance smoke remains within its bounded request and zero-error constraints. Metrics are CI-local only, not a deployed-site SLO.

## Remaining limits

- This is not a hosted-site browser test, authenticated end-to-end Supabase test, hosted-staging performance benchmark, live beta, or production launch approval.
- The BETA-001–020 matrix remains Not run until all applicable owner gates and isolated staging setup are approved.
- A.6.4 still requires backup/recovery evidence, final report consolidation and Issue #72 evidence refresh. Owner/legal/independent-review and final Go/No-Go remain open.
