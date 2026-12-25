# Controlled Beta Feedback Report

> Use only in the owner-approved private reporting channel. The repository is public: never submit an unredacted report, personal data, credentials, or private incident evidence as a GitHub issue or PR comment.

## Report metadata

- **Report ID:** [synthetic identifier]
- **Date/time and time zone:** [YYYY-MM-DD HH:mm UTC±HH:MM]
- **Environment:** [staging identifier only; never include a secret]
- **Candidate commit SHA:** [full commit SHA]
- **Matrix test ID:** [BETA-xxx, or N/A]
- **Synthetic tester ID:** [non-identifying fixture ID]
- **Severity:** [P0 / P1 / P2 / P3]

## Summary

[One sentence describing the observed behavior without identifying a person.]

## Expected behavior

[What should have happened.]

## Actual behavior

[What happened. Exclude personal data, credentials and raw response bodies.]

## Reproduction

1. [Use synthetic fixtures and generic route names.]
2. [Describe only steps safe to share.]
3. [State whether the result is repeatable.]

## Evidence

- **Sanitized evidence reference:** [private reference or redacted screenshot]
- **Related defect:** [private issue/reference, if any]
- **Retest result:** [not run / pass / fail]

Do not attach real proof images, account screenshots, identity documents, email content, access tokens, cookies, passwords, one-time codes, recovery links, wallet addresses, private keys, seed phrases, transaction hashes, or real customer records.

## Immediate handling

- [ ] Test stopped if P0 or suspected privacy/security incident
- [ ] Incident lead notified through the private channel, if required
- [ ] Sensitive evidence restricted and redacted
- [ ] No production account, record, credential, or environment was modified

## Triage and closure

- **Assigned owner:** [role or internal identifier]
- **Root cause:** [sanitized technical summary]
- **Fix commit:** [commit SHA, when available]
- **Regression test:** [test path and test name]
- **Independent reviewer:** [role or internal identifier]
- **Closed at:** [timestamp and time zone]

Never paste the report into a public tracker until all identifying and sensitive information has been removed and the release owner approves the sanitized summary.
