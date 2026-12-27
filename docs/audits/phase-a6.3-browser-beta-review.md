# A.6.3 — Browser, Route, Performance & Synthetic Beta Validation

**Date:** 27 December 2026  
**Status:** Implementation and CI validation pending  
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

The report will be updated after GitHub Actions completes with the exact run URL, final workflow result, browser test count, route matrix result and bounded performance metrics. A failed or skipped browser/route check will be disclosed rather than reported as a pass.

## Release status

A.6.3 does not replace an independent human code review, hosted Staging verification, owner setup, legal/privacy approval, backup/restore evidence or the remaining Issue #72 release gates. Production remains NO-GO.
