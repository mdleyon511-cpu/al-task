# A.6.3 — Synthetic Beta Scenario Matrix

**Scope:** isolated validation only. This matrix uses synthetic fixtures and an ephemeral local Next.js production server. It does not create or invite real accounts.

| Scenario | Expected behavior | Evidence / execution status | Boundary |
|---|---|---|---|
| Signed-out visitor | Public landing, sign-in, sign-up, recovery, support and maintenance pages render successfully. | Executed by the local production route smoke in A.6.3 CI. | Local fake Supabase endpoint only. |
| Signed-out protected-route visitor | Account, profile, Worker, Advertiser and Admin pages redirect to `/login` with the exact requested path preserved. | Executed by the local production route smoke in A.6.3 CI. | Supabase Auth mock returns 401; no real identity is used. |
| Synthetic Worker network-account user | Network list/search, account details, validation, modal focus behavior, unlink confirmation and responsive layouts work with a synthetic in-memory fixture. | Executed by the Playwright Chromium component suite. | Action calls are stubbed in the browser harness; no account is linked or unlinked in a database. |
| Worker task lifecycle authorization | `reserve_task`, `submit_task` and `report_task_issue` remain authenticated-only and internal helpers remain API-inaccessible. | Covered by the A.5.3 source/scratch regressions and A.6.2 cross-phase PostgreSQL scratch regression. | Disposable PostgreSQL only; no live user or task record is used. |
| Advertiser dashboard authorization | Signed-out dashboard access is denied; existing mode-guard tests remain part of the full regression suite. | Signed-out route check executed; authenticated role behavior covered by existing code-level tests, not a live session. | No advertiser account, campaign charge or campaign settlement is created. |
| Admin without a role assignment | Admin access is not granted by default; protected admin entry does not expose the dashboard to a signed-out visitor. | Signed-out route check and A.6.2 empty Admin-assignment / permission baseline. | No default Super Admin assignment and no privileged test identity. |
| Cron caller without a secret | Protected background-job, email-delivery and announcement cron routes fail closed with HTTP 503 and `no-store`. | Executed by local production route smoke and the existing A.5.6 guardrail suite. | No cron secret is configured; no job, announcement or email is processed. |
| Bounded public-page performance | At most 40 same-origin GET requests, concurrency 2, 15-second cap, 1 MiB response cap, p95 budget 5 seconds, zero-error target. | Executed on the local production build in A.6.3 CI. | Not a capacity benchmark and not a Production performance claim. |
| Financial and settlement paths | Wallet, balance, deposit, withdrawal, campaign charge, reward settlement and crypto paths are excluded from A.6.3 execution. | Explicitly not tested or enabled. | No real-money or redeemable activity. |

## Browser viewports

The existing Chromium component tests exercise the responsive network-account UI at 320, 390, 768 and 1280 CSS pixels, including dialog-open states. Mobile navigation tests cover keyboard focus entry, focus trapping, focus restoration and accessible state.

## Identity and data boundary

- No authenticated test users are created.
- No signup, invitation, real email, SMTP, remote Auth, Storage upload, cron invocation or background worker is activated.
- Browser tests use in-memory synthetic records and stubbed client actions.
- The production route smoke binds only to `127.0.0.1` and a local Supabase HTTP stub.
- This is not a hosted Supabase or Production test.
- The matrix does not clear Issue #72 owner-controlled gates or independent review.
- Production remains NO-GO until independent review and all required owner-controlled release gates are completed.
