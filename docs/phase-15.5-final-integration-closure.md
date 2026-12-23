# Phase 15.5 — Final Integration Verification & Operational Handover

**Status:** Repository implementation and database migration checks are complete. Live provider delivery remains a deployment-owner sign-off because credentials and scheduler settings are intentionally not stored in Git.

## Purpose

Phase 15.5 closes the Email & External Integration work started in Phase 15.1. It does not create a second email system, add an unapproved provider, or duplicate the existing integration dashboard. It brings the five Phase 15 parts under one final verification gate and records the exact production steps that still require deployment access.

## Final scope

| Area | Completed implementation |
| --- | --- |
| Application SMTP | Server-only transport, strict TLS, verified sender configuration, bounded test-send |
| Supabase Auth email | Six-digit confirmation/recovery codes, security templates, existing Supabase Auth token handling |
| Transactional email | Preference-aware notifications, private outbox, support/campaign events, bounded dispatcher |
| External services | Fixed approved endpoints, live health view, bounded timeouts/retries, secret-safe diagnostics |
| Final closure | Cross-phase regression contract, live database audit snapshot and deployment handover |

## Verification snapshot — 23 December 2026

### Repository

- The final Phase 15.4 implementation is present on the main branch; the Phase 15.4 CI validation passed unit/regression tests, integration-helper tests, ESLint, TypeScript and production build.
- This part adds a cross-phase closure test under tests/admin/. The existing npm test command already includes tests/admin/*.test.mjs, so no separate test command or dependency is required.
- No new SQL migration is needed for Phase 15.5. Phase 15.1 owns the SMTP permission/cooldown table; Phase 15.3 owns the private email outbox and notification event wiring. Phase 15.2 is Auth configuration/templates, and Phase 15.4 uses the existing permission and integration adapters.

### Hosted Supabase database

The live al-task project was checked read-only. The migration ledger includes the Phase 15.1 SMTP foundation and both Phase 15.3 migrations. The SMTP management permission exists exactly once, is assigned to the existing super_admin role only, and the private SMTP cooldown table exists. The private email outbox exists with RLS enabled.

At the audit time, the outbox contained zero rows in pending, processing, failed, sent and skipped. This confirms there were no stuck or failed rows to recover; it does **not** prove that an actual email was delivered.

The Supabase Security Issues check returned no critical findings. Warning-level findings remain visible in the project advisor, including leaked-password protection being disabled and SECURITY DEFINER function checks. These are not silently rewritten by this email-integration closure: the app's existing database permission guards must be reviewed as a separate security-audit task before a broad production launch.

## Production configuration — owner sign-off required

Keep credentials in encrypted server-side environment settings only. Never paste them into GitHub, an issue, the Admin panel, a browser field or chat.

| Setting | Where it belongs | Requirement |
| --- | --- | --- |
| SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM_EMAIL, SMTP_FROM_NAME | AL Task hosting environment | Required for application transactional email. Port must be 465 or 587; sender domain must be verified. |
| Supabase Auth custom SMTP | Supabase Dashboard → Authentication → Emails → SMTP Settings | Separate from the six app-level SMTP settings. Keep email confirmation enabled. |
| CRON_SECRET | AL Task hosting environment and the approved scheduler's Authorization header | Required before queued transactional email can be dispatched. |
| YOUTUBE_API_KEY | AL Task hosting environment | Required only for automatic YouTube profile verification. Without it, YouTube remains on manual review. |
| GITHUB_TOKEN | AL Task hosting environment | Optional platform-owned token; anonymous public API quota is used when absent. Never use a worker's personal token. |
| SUPABASE_SERVICE_ROLE_KEY | AL Task hosting environment | Server-only; used by existing private Storage and outbox operations. Never prefix with NEXT_PUBLIC_. |
| TRUSTED_IP_HEADER | AL Task hosting environment | Optional. Set only to a header that the hosting platform overwrites and guarantees; otherwise leave blank. |

### Auth SMTP and application SMTP are different

Supabase Auth sends signup confirmation, recovery and Auth security notifications. The AL Task Nodemailer transport sends application messages such as support, campaign and in-app notification emails. Configuring one does not configure the other.

Do not disable email confirmation to work around delivery limits. Use the custom Auth SMTP setting, verify the sender domain, publish the provider's SPF/DKIM/DMARC records and disable click-tracking that rewrites Auth URLs. Hosted Supabase's built-in SMTP is for limited testing and is not a production mail service.

## Controlled end-to-end acceptance sequence

Run these checks only after the owner has configured the corresponding server-side credentials and allowed test recipients.

1. **Auth confirmation:** create a controlled test account, receive the six-digit confirmation code, enter it on /confirm-signup, and confirm the account becomes verified. Opening the template link alone must not consume or verify the code.
2. **Password recovery:** request a reset for the same controlled account, receive the six-digit recovery code, enter it at /recover-password, set a new password through the existing protected flow, and verify the new password works.
3. **Auth security notifications:** perform controlled password/email changes and confirm the configured Supabase Auth security templates arrive. Do not use another person's account or inbox.
4. **Application SMTP:** from the Super Admin-only Email Infrastructure section, run the controlled test-send to the signed-in Admin's verified address. A success response means the SMTP server accepted the message; it does not guarantee inbox placement.
5. **Transactional email:** trigger one harmless support-ticket event and one campaign-status event using a controlled test account. Confirm the corresponding in-app notification is present and its single outbox row reaches a terminal state after the scheduled dispatcher runs.
6. **Notification preferences:** repeat with the relevant email/in-app category disabled and verify no new notification/outbox row is created for that category.
7. **Integration health:** open Admin → Integration Health and run the read-only checks. Confirm the current Supabase session/database, private Storage, SMTP transport and configured approved public providers report the expected state. SMTP health is a non-sending TLS/authentication check.
8. **Failure handling:** use a controlled invalid/missing test credential only in a non-production deployment to confirm the UI reports a generic failure and logs contain fixed failure codes only. Restore the correct secret and redeploy afterwards.

Do not test by sending bulk mail. Use only controlled addresses and small, intentional test events.

## Dispatcher and Phase 16 boundary

The protected /api/cron/email-delivery endpoint accepts GET or POST with the CRON_SECRET bearer token and processes at most three outbox records per call. The route does not accept a recipient, message body or provider URL from the caller.

A scheduler is deliberately **not** committed to vercel.json: the hosting plan's cron allowance has not been confirmed. The owner must configure a plan-compatible scheduler and set the matching CRON_SECRET header. Until then, notifications remain in the private outbox and no automatic email delivery should be assumed.

Phase 15 records sent, failed and skipped outcomes. Automatic retry, stale processing recovery, dead-letter operations and delivery analytics remain Phase 16 work. A failed Phase 15 outbox row is terminal in this phase and is not silently retried.

## Rollback and recovery boundaries

- Phase 15.1 has its dedicated migration and rollback file for the SMTP permission/cooldown foundation.
- Phase 15.3 has separate enum and outbox/event migrations. The outbox rollback intentionally retains the additive campaign_status enum label because PostgreSQL enum removal is not safely reversible in that transaction.
- Phase 15.2 and Phase 15.4 do not add database migrations. Phase 15.5 adds no database objects.
- If an app SMTP credential is rotated incorrectly, restore the last known working value in the hosting dashboard, redeploy, and re-run the non-sending Integration Health check before another test-send.
- Do not roll back the Phase 15.3 outbox while pending/processing email rows exist without first planning how those records will be handled.

## Final completion criteria

Phase 15 is considered implementation-complete when the five parts are present, the cross-phase test suite passes, the live database migration/permission/outbox checks remain valid, and all secrets stay server-side.

Production delivery is considered owner-verified only after the controlled Auth, application SMTP, transactional email and approved API checks above succeed in the deployed environment. CI and a clean database migration ledger cannot substitute for those real-provider checks.
