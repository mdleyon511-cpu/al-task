# AL Task — Operations Handover Packet

**Prepared:** 25 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Reviewed baseline:** `b58b27775c6e770f5a61ec6b00de9cdddd98d70a`  
**Operational state:** Documentation prepared; accountable operator has not yet accepted handover.  
**Release state:** **NO-GO** — see [Phase 20.4 final release decision](phase-20.4-final-release-decision.md).

## 1. Handover purpose

This packet consolidates what is in the repository, which checks have passed, what remains unverified, and who must accept each operational responsibility.

It is not a deployment guide, not a substitute for owner/legal approval, and not evidence that an operator has accepted responsibility. No operator name, support contact, legal entity, jurisdiction, response-time commitment or retention period is invented here.

## 2. Repository and delivery inventory

| Item | Current record |
| --- | --- |
| GitHub repository | `mdleyon511-cpu/al-task` |
| Default branch | `main` |
| Handover baseline | `b58b27775c6e770f5a61ec6b00de9cdddd98d70a` |
| Phase 20.1 | PR #73 merged |
| Phase 20.2 | PR #74 merged |
| Phase 20.3 | PR #75 merged |
| Quality CI | Post-merge run #51736246198 succeeded |
| CodeQL | Post-merge run #51736246199 succeeded |
| Browser coverage | 21/21 Chromium tests passed |
| Current release decision | NO-GO |
| Owner release checklist | [Issue #72](https://github.com/mdleyon511-cpu/al-task/issues/72) |

Read these records first:

- [Final release decision](phase-20.4-final-release-decision.md)
- [Phase 20.2 production launch preparation](phase-20.2-production-launch-preparation.md)
- [Phase 20.3 controlled beta readiness](phase-20.3-controlled-beta-readiness.md)
- [Controlled beta operator runbook](controlled-beta-operator-runbook.md)
- [Controlled beta test matrix](controlled-beta-test-matrix.md)
- [Open owner release gates](https://github.com/mdleyon511-cpu/al-task/issues/72)

## 3. Responsibility assignment — acceptance required

The following are required roles, not names or assignments already made. The owner must record the actual adult responsible person and obtain acceptance before any operational event.

| Responsibility | Required accountable role | Current assignment |
| --- | --- | --- |
| Product and release decision | Platform owner/release owner | **Unassigned in this handover** |
| Hosting and application configuration | Adult platform operator | **Unassigned** |
| Supabase database, backup and recovery | Authorized database operator | **Unassigned** |
| Security and incident coordination | Named incident lead | **Unassigned** |
| Support inbox and customer communications | Support owner | **Unassigned; contact not configured** |
| Legal, privacy and eligibility approval | Qualified legal/privacy reviewer and platform owner | **Not accepted / not evidenced** |
| Independent release review | Trusted second reviewer | **Not verified** |

One person may perform several technical duties only where the owner’s governance policy permits. The production decision and any required independent review must remain separately approved.

## 4. Current infrastructure and operational readiness

| System | Verified state | Handover note |
| --- | --- | --- |
| GitHub | PR-based Phase 20 changes merged; CI and CodeQL green | Repository protection/required checks still need owner verification |
| Vercel | No AL Task project/deployment verified in the connected team during Phase 20.2 inspection | No deployment or hosted runtime evidence exists |
| Supabase | Production project is recorded in the prior review; dedicated staging not verified | Never treat production as staging; do not reset or restore it |
| Email/SMTP | Application code and tests exist | Real provider delivery requires dedicated staging credentials and a test mailbox |
| CAPTCHA/cron | Application configuration/preflight checks exist | Staging-only test credentials have not been verified |
| Error monitoring | Privacy-minimised error persistence exists in code | Hosted collection/alerts are not verified |
| Backup and recovery | Export/Storage helper scripts exist | Full restore drill has not been performed |
| Support | Public `/support` route exists | Actual email/site contact values still need owner configuration |
| Legal pages | No approved Terms/Privacy text | Do not publish invented legal statements |

## 5. Safe repository verification commands

Run these from a reviewed checkout of the exact candidate commit. These commands validate source/build/test artifacts; they do not prove production readiness.

```bash
npm ci
npm test
npm run test:integration-helper
npm run lint
npm run typecheck
npm run build
npm run qa:production-safety
```

The release preflight is configuration validation only. It must not be mistaken for deployment:

```bash
npm run qa:release-preflight -- --target staging
```

Run that preflight only after an isolated staging GitHub Environment and its stage-specific configuration exist. It prints validation results, does not contact Vercel/Supabase, and does not deploy or execute SQL.

The CI Chromium suite is run by the repository workflow. A local or CI browser pass is not a hosted user journey or a live-site check.

## 6. Stop conditions and incident ownership

Stop the affected work immediately if any of the following is observed:

- A staging action reaches production host, database, credentials, storage or user records.
- An access-control boundary permits an unauthorized user or role.
- A secret, session token, private account data or real proof media is exposed.
- Unexpected destructive data change or loss occurs.
- A test attempts to create a real transaction, financial obligation, wallet movement, payment or live social action.
- Do not use or copy production data, production credentials, production SMTP, CAPTCHA, cron secrets or production storage in a staging exercise.
- Do not invite minors or under-age participants to any future participant program; eligibility must be established and reviewed before any program is considered.
- A serious legal, privacy, eligibility or user-safety concern is identified.

The operator must stop, notify the privately designated incident lead, restrict affected test access when authorized, preserve only the minimum safe audit evidence and avoid copying sensitive payloads into GitHub. Resume only after an independently reviewed correction and explicit clearance. For suspected production impact, use the separate production incident authority; this staging packet does not authorize self-directed production repair.

Severity handling, synthetic test boundaries and feedback redaction rules are in the [controlled beta runbook](controlled-beta-operator-runbook.md) and [feedback template](templates/controlled-beta-feedback.md).

## 7. Recovery and change-control boundary

- A backup script is not proof of recoverability. Keep G4 blocked until database, Auth and Storage are restored and verified on a disposable non-production target.
- Do not execute `supabase db reset`, restore tooling, destructive SQL or unreviewed migrations against production.
- Migrations require a separate review of the migration, precheck, rollback, disposable-target test and the applicable owner approval.
- Application changes must continue through a reviewed pull request and green required checks. Do not bypass governance with force-push.
- No Vercel project exists in the verified environment record; therefore no hosted deployment rollback target or deployment history has been handed over.
- Database rollback and application rollback are separate procedures. Neither is certified by the documentation in this packet.

## 8. Data and communications rules

The repository is public. Public issues, pull requests, commit messages and CI logs must not contain credentials, private tester information, email addresses, identity documents, raw task proofs, session cookies, wallet addresses, transaction references or private incident payloads.

Use an owner-approved private channel for sensitive support and incident information. Collect only data necessary for an approved purpose. Retention and deletion rules must be supplied and approved by the data controller; this packet does not set them.

## 9. Acceptance checklist

The receiving owner/operator must complete and sign [the release approval and handover record](templates/production-release-approval.md). At minimum:

- [ ] Named adult release owner accepts accountability.
- [ ] Hosting, database, security, support and incident roles are assigned and accepted.
- [ ] Main protection, required checks and independent reviewer are verified in GitHub settings.
- [ ] Dedicated staging hosting and database are verified and separated from production.
- [ ] Legal/Privacy content, service eligibility and support contacts are owner-approved.
- [ ] Backup/restore and rollback evidence is retained.
- [ ] Hosted staging monitoring is verified.
- [ ] Controlled beta matrix has been executed on authorized isolated staging with synthetic data.
- [ ] All P0/P1 defects are closed and the closeout is independently reviewed.
- [ ] The release owner and independent reviewer record a separate dated decision.

Until the applicable items are independently evidenced, the handover remains **prepared but unaccepted**, and the release remains **NO-GO**.
