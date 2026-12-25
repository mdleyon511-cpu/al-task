# Phase 20.3 — Controlled Beta & Operational Readiness

**Review date:** 25 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Base commit:** `6957cfcc7f40abe84b0ce041178850ebf76c65e8`  
**Implementation status:** Repository-side beta-readiness material and automated checks prepared.  
**Beta authorization:** **NO-GO — no staging environment or owner approvals are verified.**

## 1. Purpose and scope

This phase prepares a safe, small, controlled validation process. It does not authorize a public launch, create beta accounts, recruit participants, deploy the app, or run tests against production.

The repository is public. Do not use public GitHub issues or pull-request comments for raw tester reports, personal information, credentials, screenshots containing personal data, or production incident details. Use an owner-approved private support channel for sensitive reports and publish only sanitized, reproducible technical summaries in GitHub.

## 2. Verified starting point

The Phase 20.2 review and open [release-readiness issue #72](https://github.com/mdleyon511-cpu/al-task/issues/72) record these outstanding items:

- No AL Task Vercel project or deployment is connected in the inspected Vercel team.
- The connected production Supabase project has only its `main` branch; a dedicated staging database/project has not been verified.
- Main-branch protection and independent review are not verified. The GitHub integration could not read the branch-protection endpoint.
- Terms of Service and Privacy Policy have not been supplied and approved.
- Official support email and support website are not configured.
- A full database, Auth and Storage restore drill has not been completed on a disposable non-production target.
- Hosted error monitoring cannot be verified before a real, approved staging deployment exists.

These are gates, not tasks that this documentation can mark complete. Re-check issue #72 immediately before any later beta decision.

## 3. Beta authorization gates

Every gate below must have an owner, evidence link stored in an approved private location where appropriate, verification date, and independent reviewer. An unchecked item is a blocker.

| Gate | Required evidence | Current status |
| --- | --- | --- |
| G1 — Repository governance | Main protection requires PRs and successful `validate` and `browser` checks; force-push and branch deletion blocked; trusted second reviewer available | **Blocked — owner action** |
| G2 — Environment separation | Dedicated staging Supabase and Vercel targets; distinct public URLs, credentials, CAPTCHA, SMTP and cron secrets; staging cannot access production data | **Blocked — staging not verified** |
| G3 — Legal and eligibility | Owner-approved Terms and Privacy Policy; legal review of jurisdiction, operator authority, service eligibility/age restrictions, data handling and prohibited activities | **Blocked — approved text/policy absent** |
| G4 — Recovery | Successful disposable-target database + Auth + Storage restore drill, evidence retained, migration rollback reviewed | **Blocked — drill not performed** |
| G5 — Support and incident ownership | Real support contact configured; named adult operator and incident lead; private escalation channel and response coverage approved | **Blocked — contact/operator evidence absent** |
| G6 — Observability | Staging application errors and host logs verified without secrets or unnecessary personal data; alerts and retention owner documented | **Pending — hosted collection unverified** |
| G7 — Test readiness | Matrix in `controlled-beta-test-matrix.md` completed on isolated staging with synthetic records; all P0/P1 issues closed; remaining risks accepted | **Prepared, not executed** |
| G8 — Release approval | Written owner approval plus independent reviewer sign-off for a defined test window, participant eligibility, scope and rollback plan | **Blocked — no approval recorded** |

**Decision rule:** beta remains **NO-GO** while any applicable gate is blocked, unknown, or supported only by an unverified claim.

## 4. Safe test boundary

Until legal review and the required infrastructure are complete, limit work to automated CI, local development, and synthetic fixtures.

When a future isolated staging environment is approved:

- Use synthetic accounts, synthetic campaign/task content, generated placeholder proof files, and test-only email/CAPTCHA/cron credentials.
- Use adult internal reviewers only until an owner-approved eligibility policy has been reviewed against applicable law. Do not invite minors or enable under-age participation.
- Do not publish real campaigns, contact real social-network users, ask testers to perform paid/social engagement tasks, or collect real task proof.
- Do not enable or test real deposits, withdrawals, wallet funding, rewards, crypto transfers, payment settlement, or transactions. Keep all money-related paths disabled and use non-financial fixtures only.
- Never copy production user, profile, Auth, proof, support, wallet, or payment data into staging.
- Never use production service-role keys, SMTP credentials, CAPTCHA secrets, cron secrets, or production storage buckets in staging.
- Never run `supabase db reset`, destructive SQL, restore tooling, or migration execution against the linked production project as part of beta preparation.
- Do not place secrets, access tokens, session cookies, email addresses, identity documents, private screenshots, wallet addresses, transaction hashes, or raw proof media in GitHub issues, PR comments, or CI logs.

If a test appears to require a real transaction, a real social action, or real personal data, mark it **not testable in this beta scope** and escalate for separate legal/security approval. Do not improvise a live test.

## 5. Controlled beta operating sequence

1. **Authorize the environment.** Verify G1–G6 and the open owner checklist in issue #72. Record exact staging project and deployment identifiers in the approved private release record; do not publish secrets.
2. **Freeze the candidate.** Select a reviewed commit on `main`, confirm required CI/CodeQL/browser checks, and record the SHA. Do not test an unreviewed working branch.
3. **Run preflight.** Execute the manual staging release preflight only after a dedicated staging GitHub Environment and isolated variables exist. The preflight is a validation step, not a deployment or permission to mutate the database.
4. **Apply reviewed changes deliberately.** If a future candidate needs migrations, require an independently reviewed precheck and rollback pair, a disposable restore-tested target, and explicit approval. No migration is introduced by Phase 20.3.
5. **Seed synthetic data.** Create deterministic test-only identities and fixture records. Keep all test data separate from production and remove it through the approved staging cleanup process after the test window.
6. **Execute the matrix.** Follow the test IDs in `controlled-beta-test-matrix.md`; record pass/fail/not-run, build SHA, timestamp with timezone, tester role, and sanitized evidence.
7. **Triage continuously.** Stop immediately for a suspected privacy/security incident or any P0 issue. Do not continue testing around an unresolved access-control, isolation, data-loss, or secret-exposure problem.
8. **Close the window.** Revoke temporary access, disable test-only accounts/fixtures, review logs for accidental sensitive data, close or redact private reports, and publish a sanitized summary.
9. **Make a separate decision.** A successful staging beta does not authorize production. Production remains subject to the separate Phase 20.4 decision and owner/legal approvals.

## 6. Severity and response handling

| Severity | Examples | Required handling |
| --- | --- | --- |
| P0 — Stop | Cross-environment access; data exposure; unauthorized admin access; credential leak; destructive data loss; any production mutation during staging test | Stop the test window, restrict access, preserve safe audit evidence, notify the incident lead privately, and do not resume until independently cleared |
| P1 — Critical | Core auth or permission boundary broken; account takeover risk; severe isolation failure; major workflow unusable | Pause affected scope; assign an owner; require a verified fix and regression test before resuming |
| P2 — Major | A key workflow fails with a safe workaround; repeated server error; notifications/support materially unreliable | Record sanitized reproduction, prioritize before broader testing, retest after fix |
| P3 — Minor | Cosmetic issue, copy, spacing, non-blocking usability/accessibility defect | Log and schedule; do not expose sensitive data in screenshots |

These are internal triage categories, not public service-level commitments.

## 7. Feedback and incident data handling

Use `docs/templates/controlled-beta-feedback.md`. Reports must include only the minimum information needed to reproduce the issue. Use synthetic identifiers rather than names or email addresses.

- Keep unredacted incident information in the approved private channel with access limited to the response team.
- Redact screenshots before sharing; use generated fixtures rather than real account pages or proof images.
- Never ask testers to send passwords, one-time codes, recovery links, session tokens, ID documents, private keys, wallet seed phrases, or payment records.
- If a credential or private record is exposed, do not quote it in a ticket. Escalate privately and rotate/revoke it through the owner-controlled process.
- Record the test environment and commit SHA so reports can be traced without identifying the tester publicly.
- Agree retention and deletion with the data controller before collecting any participant data. No retention period is invented here.

## 8. Exit criteria for Phase 20.3

The repository implementation is complete when the runbook, matrix, feedback template, and regression checks are merged and green.

A real controlled beta is complete only after G1–G8 are independently evidenced, the approved staging-only test matrix is executed, P0/P1 issues are closed, temporary access is revoked, and the operator publishes a sanitized closeout report. That operational work is **not completed by this PR**.

## 9. What this phase changed

- Added a controlled-beta readiness gate and explicit authorization rule.
- Added a staging-only operator runbook, test matrix, and privacy-safe feedback template.
- Added automated documentation/guardrail regression tests to `npm test`.
- Did not alter application routes, authentication, admin permissions, database schema, RLS, wallet behavior, payment integrations, or runtime configuration.
- Did not create a staging environment, invite participants, deploy, send email, run migrations, export production data, or alter any production account or record.

**Phase 20.3 implementation conclusion:** readiness materials and automated guardrail tests are prepared. A real beta remains **NO-GO** until owner-controlled gates are independently completed.
