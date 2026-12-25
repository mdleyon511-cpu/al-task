# Controlled Beta — Operator Runbook

This runbook is for a future owner-authorized, isolated staging exercise. It is not permission to deploy, recruit testers, use production data, or accept real transactions.

## Before scheduling

The release owner must verify the open owner-controlled actions in [Issue #72](https://github.com/mdleyon511-cpu/al-task/issues/72) and every applicable gate in [Phase 20.3 readiness](phase-20.3-controlled-beta-readiness.md).

Required before a test window:

- Dedicated, isolated staging Vercel and Supabase targets are confirmed.
- Staging has distinct credentials and cannot reach production data or storage.
- Main governance, independent review, legal/eligibility review, support ownership, recovery drill and monitoring evidence are complete.
- The candidate commit is on `main`, reviewed, and has green required CI, browser, and security checks.
- A private incident contact and an adult operator are available for the entire window. Do not invite minors or under-age participants; eligibility must be approved before any participant program.
- Test scope is written down and excludes live campaigns, real social actions, money, wallet, deposits, withdrawals, crypto and payment activity.

Do not schedule while any gate is unknown or blocked.

## Roles

| Role | Responsibility |
| --- | --- |
| Release owner | Approves scope, environment and test window; owns the final decision |
| Staging operator | Confirms target isolation, deploy status, test accounts and cleanup |
| Test lead | Assigns test IDs, tracks pass/fail/not-run and coordinates retests |
| Incident lead | Owns P0/P1 escalation, access restriction and incident closeout |
| Independent reviewer | Verifies readiness evidence and reviews the final outcome |

One person may hold more than one operational role only where policy allows, but the release decision and any required independent review must not be self-approved.

## Start-of-window checklist

- [ ] Confirm the approved commit SHA and review links.
- [ ] Confirm the selected deployment hostname and Supabase project reference are staging-only.
- [ ] Confirm no production secrets, data, buckets, users or integrations are configured.
- [ ] Confirm test-only email, CAPTCHA and cron credentials are in use.
- [ ] Confirm staging error logs are visible to the incident lead and redact secrets/personal data.
- [ ] Confirm backup/restore evidence belongs to a disposable non-production target.
- [ ] Confirm only eligible adult internal reviewers have approved access.
- [ ] Confirm synthetic test identities and generated proof fixtures are ready.
- [ ] Confirm all money-related functions and real campaign publication are out of scope and disabled.
- [ ] Record start timestamp, time zone, candidate SHA, operator and test window.

If any item cannot be verified, do not begin.

## Test execution

1. Run the approved non-mutating staging release preflight.
2. Verify the app points only to the designated staging Supabase instance.
3. Execute the test IDs in [the controlled-beta test matrix](controlled-beta-test-matrix.md) in the documented order.
4. Store results in the approved private release record. Use synthetic tester IDs.
5. Capture only redacted, minimal evidence. Never attach a real proof image, personal document, credential, or real account screenshot.
6. Report failures through the approved private channel. Public GitHub issues may contain only a sanitized technical summary with no sensitive details.
7. Stop for any P0 finding, environment-crossing signal, secret leak, real transaction, or unexpected production mutation.

## Stop and incident procedure

1. Stop the affected test immediately; do not retry through another account or route.
2. Notify the incident lead in the approved private channel.
3. Restrict or revoke affected staging access when safe and authorized.
4. Preserve only the minimum safe audit evidence required to investigate; do not copy sensitive payloads into tickets.
5. Classify the issue, assign an owner, and link a sanitized tracking issue if appropriate.
6. Resume only after a verified fix, regression coverage, and explicit incident-lead clearance.

For suspected production impact, treat the exercise as a P0 incident. Stop all beta activity and use the production incident procedure; do not attempt self-directed production repair from the staging runbook.

## End-of-window checklist

- [ ] Mark each matrix test pass, fail, blocked or not run.
- [ ] Resolve or formally accept only non-critical findings; P0/P1 must be closed before any wider test.
- [ ] Revoke temporary tester/operator access that is no longer needed.
- [ ] Disable test-only accounts and remove synthetic fixtures using the approved staging cleanup process.
- [ ] Check that logs and feedback contain no secrets or unnecessary personal data.
- [ ] Record unresolved risks, owners and next review date.
- [ ] Publish a sanitized closeout report with commit SHA and test totals.
- [ ] Obtain independent review of the closeout and record the separate next-step decision.

A passed staging window does not authorize production deployment or a public beta. Phase 20.4 must make a separate release decision.
