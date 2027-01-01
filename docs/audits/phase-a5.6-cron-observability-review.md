# A.5.6 — Cron Operations, Safe Observability & Monitoring Guardrails

**Date:** 27 December 2026  
**Status:** Source/mock validation PASS; Draft PR pending independent review  
**Parent:** A.5.5 Draft PR #88 (stacked chain #86 → #87 → #88)  
**Release tracker:** Issue #72 remains open; Production release remains NO-GO.

## Change delivered

- Hardened `src/app/api/cron/announcements/route.ts`: removed direct logging of a thrown exception's `message`. Scheduler failures now emit the allow-listed `announcement_scheduler_failed` event with a fixed `scheduler_failed` code, safe route/method metadata and no exception details.
- Added `tests/security/phase-a5.6-cron-observability.test.mjs` with 13 checks for cron authorization, safe structured logging, all three protected cron routes, Admin integration health protection/rate limits, fixed GET-only provider probes, request-error persistence, Node/Edge instrumentation, aggregate monitor output and release/scheduler boundaries.
- Registered `qa:phase-a5.6-cron-observability` and added a read-only GitHub Actions workflow.
- Reused the existing operational logger's allow-list; no new telemetry payload, table, secret or permission was introduced.

## Controls verified

- Missing or short CRON_SECRET fails closed with 503; missing/wrong bearer values fail with 401; exact matching bearer values are accepted by the pure helper test.
- Announcement, email and background-job routes validate CRON_SECRET before work, use bounded processing and return no-store responses.
- The three cron routes do not accept caller-supplied work payloads.
- Announcements failure logging no longer includes exception messages, stacks or provider response text.
- Operational logging includes only allow-listed route/type/method/outcome/failure-code fields. Request-error persistence stores safe route/type/method/error-name/digest metadata only; messages, stacks, headers, cookies and query strings are excluded.
- Request-error instrumentation dynamically loads Node-only persistence only for the Node runtime; Edge runtime returns without importing it.
- Admin integration health is same-origin, requires a verified Admin and `email.smtp_manage`, applies account/IP rate limits, and never accepts browser-supplied provider URLs or credentials.
- Provider probes use fixed authored GET URLs, reject redirects, use no-store fetches, and enforce per-request/outer timeouts. Provider bodies are validated structurally; raw responses are not returned.
- Phase 16.5 monitoring reports aggregate queue health and safe failure codes without job payloads, worker IDs, lease tokens or Storage object paths. Admin recovery stays separately permission-checked and reason-bearing.
- Existing runbook correctly labels backup export as checksum-verified but restore-unverified; no restore drill is claimed.
- Scheduler activation remains a separate operator action. No Vercel cron schedule, GitHub scheduled workflow, deployment cron, or CRON_SECRET was created/activated by this phase.

## Validation evidence

- [A.5.6 GitHub Actions — Run #52091028214](https://github.com/mdleyon511-cpu/al-task/actions/runs/52091028214) — **SUCCESS**.
- A.5.6 focused contracts: **13 passed / 0 failed / 0 skipped**.
- Existing monitoring, announcement email and job execution focused suites: **56 passed / 0 failed / 0 skipped**.
- Full Node suite: **1,045 total; 915 passed; 0 failed; 130 skipped; 0 cancelled**. The 130 skips are existing environment-dependent tests, including cases that explicitly skip when TypeScript/React test dependencies cannot be resolved in the isolated Node test context.
- All workflow steps completed successfully, including the full Node suite.

## Explicit limits

- No cron endpoint was invoked; no worker, announcement publication, notification fan-out, email delivery or retry was executed against a hosted project.
- No live provider health probe or SMTP connection test was run; integration-health checks are source/contract reviewed, not represented as live provider status.
- No Vercel cron schedule or external scheduler was created, enabled or activated.
- No CRON_SECRET, SMTP credential, Supabase service-role key or other deployment secret was read or changed.
- No Supabase migration, Staging/Production database or data was changed.
- No backup was created and no restore drill was performed. The existing documentation still accurately marks restore verification as open.
- No wallet/payment/crypto/deposit/withdrawal/campaign-charge/reward-settlement activity occurred and no paid resource was created.

## Review and release gates still open

- This branch is stacked on A.5.5 `security/phase-a5.5-email-outbox-mock-2026-12-27`; preserve review/merge dependency order (#86 → #87 → #88 → #89).
- Draft PR #89 requires independent review before merge.
- A responsible operator must separately approve whether/where to configure the trusted scheduler and add CRON_SECRET directly in the hosting secret store. Do not put the secret in source control, browser variables or chat.
- Production backup/restore readiness remains unverified until a disposable non-production restore drill is completed and documented by the responsible operator.
- Issue #72 remains open for independent review, owner-controlled security/environment settings, Staging runtime verification, seed decisions, legal/privacy/age and operational approval, backup/recovery approval, and final Go/No-Go.
- These source and Node test results do not mean cron jobs are live, providers are healthy, backups are restorable or the site is Production-ready.
