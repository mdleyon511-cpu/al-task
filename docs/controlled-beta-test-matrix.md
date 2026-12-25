# Controlled Beta — Synthetic Test Matrix

**Environment:** isolated staging only, after explicit authorization  
**Data:** synthetic records and generated placeholder files only  
**Default status:** Not run. No hosted staging environment has been verified.

Run tests only after all prerequisites in [the operator runbook](controlled-beta-operator-runbook.md) are satisfied. Do not use production accounts, records, secrets, or real users.

| ID | Area | Scenario | Expected result | Evidence |
| --- | --- | --- | --- | --- |
| BETA-001 | Environment | Verify app URL and Supabase project reference | Both match the approved staging target; no production endpoint or credential is present | Sanitized environment-check output |
| BETA-002 | Release governance | Verify candidate commit and CI checks | Reviewed `main` SHA; required validation and security checks pass | Commit SHA and check links |
| BETA-003 | Authentication | Sign in with a synthetic test account | Valid session established only in staging | Test ID and pass/fail |
| BETA-004 | Authentication | Invalid credentials and rate-limit response | Generic safe failure; no secret or account enumeration detail exposed | Sanitized response |
| BETA-005 | Authentication | Password reset using test mailbox | Reset flow uses the test mail sink and stays in staging | Test mailbox event ID, not address |
| BETA-006 | Authorization | Worker and advertiser role boundary | Each test identity sees only its permitted route/actions | Role matrix result |
| BETA-007 | Profile | Edit non-sensitive synthetic profile fields | Validated fields persist for the synthetic identity only | Redacted before/after summary |
| BETA-008 | Task workflow | Browse seeded synthetic task fixtures | Only seeded test fixtures are visible; no live task is published | Fixture IDs |
| BETA-009 | Task workflow | Reserve and release a synthetic task slot | Reservation invariants hold; repeated action does not create duplicate reservations | Synthetic record IDs and assertions |
| BETA-010 | Proof workflow | Submit a generated placeholder proof fixture | File validation and authorization work; no real person or third-party account is involved | Fixture checksum and result |
| BETA-011 | Moderation | Reject or approve a synthetic proof fixture | Only an authorized staging reviewer can transition it; audit event is recorded | Synthetic audit ID |
| BETA-012 | Notifications | Trigger an in-app test notification | Correct synthetic recipient receives one notification; unread/read state is consistent | Notification fixture ID |
| BETA-013 | Support | Create and reply to a synthetic support ticket | Access is scoped to the test identity and authorized support role | Synthetic ticket ID |
| BETA-014 | Admin | Attempt a prohibited action with a non-admin fixture | Server-side authorization denies the action; UI hiding alone is not treated as sufficient | Sanitized denial result |
| BETA-015 | Privacy | Inspect test logs and feedback payloads | No password, token, cookie, raw proof, identity document or unnecessary personal data is exposed | Redacted log review |
| BETA-016 | Recovery | Confirm approved disposable-target restore evidence | Restore evidence is complete and target is explicitly non-production | Private evidence reference |
| BETA-017 | Accessibility | Keyboard-only navigation through selected public and staging flows | Focus is visible, controls have accessible names, and no keyboard trap is found | Checklist result |
| BETA-018 | Responsive UI | Check key pages at narrow and wide viewport sizes | No blocking overflow, clipped controls or unreadable layout | Redacted screenshots with no account data |
| BETA-019 | Performance | Run the approved local/staging smoke profile | No unexpected fatal errors; performance result is recorded against an agreed baseline | Sanitized metrics summary |
| BETA-020 | Cleanup | Revoke temporary access and remove fixtures | Temporary access is removed; staging-only data is cleaned up; production is untouched | Cleanup checklist |

## Explicit exclusions

The following are not part of this beta matrix and must not be performed as an improvised substitute:

- Real or simulated deposits/withdrawals, wallet top-ups, reward payouts, crypto transfers, payment settlement, or any transaction using funds.
- Publication of campaigns to real participants, paid engagement, real social-network actions, or collection of real proof.
- Use of real customer accounts, production Auth records, real profile details, private task proof, production balances or payment references.
- Production SMTP, production CAPTCHA, production cron, production service-role credentials, production storage buckets, or production database writes.
- Testing by minors or inviting under-age participants. Eligibility must be reviewed by the owner against applicable law before any future participant program.

A test that depends on an excluded action must be marked **Not run — out of scope**, not reported as passed.

## Result recording

For each ID, record:

- Status: `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN`.
- Candidate commit SHA, test timestamp with time zone, environment identifier and synthetic tester ID.
- Expected result and observed result.
- Sanitized evidence reference and linked defect ID, if any.
- Retest result and reviewer.

Do not include names, email addresses, phone numbers, passwords, one-time codes, tokens, cookies, identity documents, raw task proofs, wallet addresses, transaction hashes, or production data.
