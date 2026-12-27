# A.5.5 — Email Outbox, SMTP Separation & Mock Delivery Validation

**Date:** 27 December 2026  
**Status:** Mock/source validation PASS; Draft PR pending independent review  
**Parent:** A.5.4 Draft PR #87 (which is itself stacked on A.5.3 PR #86)  
**Release tracker:** Issue #72 remains open; Production release remains NO-GO.

## Scope delivered

- Added `tests/security/phase-a5.5-email-outbox-mock.test.mjs` with 14 source and pure-function checks covering SMTP configuration, recipient validation, notification HTML safety, same-origin Admin SMTP control, Super Admin permission/cooldown, private outbox, service-role-only RPC wrappers, fencing leases, retry allowlist, Auth-verified recipients, CRON_SECRET gating, and Auth SMTP separation.
- Added `qa:phase-a5.5-email-outbox-mock` to `package.json`.
- Added `.github/workflows/phase-a5.5-email-outbox-mock.yml` with read-only repository permissions. It runs the mock/source checks, established SMTP/Auth/Phase 16.3 regression files, then the complete `npm test` suite.
- The workflow contains no GitHub secret references and does not inject SMTP, CRON_SECRET or Supabase service-role credentials.
- Reviewed the existing SMTP transport: server-only module, TLS 1.2 minimum, certificate validation, ports 465/587, bounded DNS/connection/greeting/socket/send timeouts, transport close in `finally`, and no Nodemailer debug/logger output.
- Reviewed the Admin test endpoint: same-origin/action-header validation, verified signed-in identity, dedicated `email.smtp_manage` permission, database five-minute cooldown, and recipient fixed to the verified Admin email (not request-body supplied).
- Reviewed the outbox and worker: private RLS-protected outbox, service-role-only invoker wrappers, notification-preference checks, Auth recipient lookup, fenced 60-second leases, durable recovery, bounded batches, capped transient retries and fixed safe failure codes.
- Verified app SMTP and Supabase Auth SMTP remain separate. The documented deployment schedule remains intentionally unset; the email/background-job endpoints require CRON_SECRET before bounded work.

## Validation evidence

- [A.5.5 GitHub Actions — Run #52090592456](https://github.com/mdleyon511-cpu/al-task/actions/runs/52090592456) — **SUCCESS**.
- Mock/source suite: **14 passed / 0 failed**.
- Focused existing SMTP, email delivery, Auth security and Phase 16.2/16.3 regression suite: **52 passed / 0 failed**.
- Full Node suite: **1,032 total; 902 passed; 0 failed; 130 skipped; 0 cancelled**. The skipped cases are existing environment-dependent tests (including tests that note TypeScript/React dependencies cannot be resolved in that isolated test context).
- All workflow steps completed successfully, including the full `npm test` step.

## Explicit limits

- No live SMTP connection verification or real test email was sent.
- No transactional outbox row was claimed from a hosted database and no real notification was delivered.
- No cron endpoint was called and no external scheduler was configured or activated.
- Test SMTP configuration values exist only as fake `example.invalid` / mock data inside pure-function tests; they are not credentials and were not used to connect to a network.
- No Supabase Auth email configuration was changed.
- No Staging or Production migration/data change, no hosted credentials, and no paid hosting/scheduler resource was created.
- No wallet, ledger, deposit, withdrawal, payment, campaign charge, reward settlement or real-money action occurred.

## Review and release gates still open

- This branch is stacked on A.5.4 branch `security/phase-a5.4-task-proof-storage-2026-12-27`; preserve PR review/merge dependency order (#86 → #87 → #88).
- Draft PR #88 must receive independent review before merge.
- Owner/operator still needs to configure real SMTP and CRON_SECRET in deployment secret settings directly, approve a controlled test recipient and provider, and verify delivery only in an explicitly approved test environment. Do not put secrets in GitHub source, Admin UI or chat.
- The deployment scheduler/plan allowance and operational ownership remain unconfirmed; do not add a Vercel schedule without that review.
- Issue #72 remains open. Independent review, environment/security settings, Staging runtime verification, seed decisions, legal/privacy/age and operational approval, backup/recovery approval, and final Go/No-Go remain open.
- These code/mock results do not mean email delivery is operational or the site is Production-ready.
