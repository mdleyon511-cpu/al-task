# AL Task — Release Approval & Operations Handover Record

> **Template only.** This document does not grant approval. Default status is NO-GO. Complete it only with evidence and signatures from the responsible owner and independent reviewer. Do not place secrets or private user data in this public repository.

## 1. Decision record

- **Decision:** NO-GO / GO (select one only after review)
- **Decision date and time zone:** [required]
- **Candidate `main` commit SHA:** [required full SHA]
- **Target:** [isolated staging / production]
- **Deployment URL:** [verified target URL; do not invent]
- **Supabase target reference:** [non-secret project identifier only]
- **Release scope:** [exact changes and workflows in scope]
- **Approval expiry/review date:** [required]
- **Release owner:** [adult accountable person]
- **Independent reviewer:** [different trusted reviewer]
- **Evidence record:** [links to private evidence and sanitized public records]

## 2. Mandatory evidence checklist

- [ ] Main branch protection verified; PR-only changes and required `validate`/`browser` checks enforced.
- [ ] Trusted second reviewer is available; production approval cannot be self-approved.
- [ ] Dedicated staging and production Vercel targets are separate and verified.
- [ ] Dedicated staging and production Supabase targets and credentials are separate and verified.
- [ ] Separate SMTP, CAPTCHA and cron test credentials verified for staging.
- [ ] Approved Terms of Service and Privacy Policy are published and reviewed.
- [ ] Service eligibility, age requirements, privacy obligations and prohibited-use policy reviewed by the responsible owner and qualified legal reviewer.
- [ ] Real support contact and responsible operator are configured.
- [ ] Database, Auth and Storage restore drill succeeded on a disposable non-production target.
- [ ] Migration precheck, rollback and operator rollback path reviewed and tested on a non-production target.
- [ ] Hosted staging errors/runtime logs, alerting, access and retention responsibility verified.
- [ ] Approved synthetic staging matrix executed; P0/P1 issues closed.
- [ ] Staging closeout and unresolved P2/P3 risks independently reviewed.
- [ ] Data minimisation, retention and incident reporting procedures approved.
- [ ] No production data, production secret or live financial/crypto activity is included in the staging test scope.

Any unchecked applicable item means **NO-GO**. An evidence URL alone is not proof unless the designated reviewer has inspected it.

## 3. Test and incident summary

- **Test matrix version:** [path and commit]
- **Tests passed / failed / blocked / not run:** [counts]
- **P0/P1 findings:** [IDs and closure evidence]
- **Accepted remaining risks:** [owner, reason, review date]
- **Monitoring and support coverage:** [verified coverage; do not invent SLA]
- **Rollback/stop authority:** [named accountable person and private contact route]

## 4. Operations handover acceptance

- **Receiving release owner:** [name/role]
- **Hosting operator:** [name/role]
- **Database/recovery operator:** [name/role]
- **Security/incident lead:** [name/role]
- **Support owner:** [name/role]
- **Legal/privacy reviewer:** [name/role]
- **Independent reviewer:** [name/role]

- [ ] Each responsible person has accepted the role and access needed for it.
- [ ] Access was granted using least privilege and recorded privately.
- [ ] Emergency escalation channel was tested without exposing secrets.
- [ ] Backup/recovery owner and next drill date are recorded.
- [ ] Open defects, known limitations and outstanding owner actions were transferred.
- [ ] Receiving owner confirms this handover packet has been read.

## 5. Final approvals

**Release owner decision and signature**

- Name/role: [required]
- Decision: [NO-GO / GO]
- Date/time and time zone: [required]
- Signature or approved repository identity: [required]

**Independent reviewer decision and signature**

- Name/role: [required; must be different from release owner]
- Decision: [NO-GO / GO]
- Date/time and time zone: [required]
- Signature or approved repository identity: [required]

Both approvals must match. Any disagreement, missing signature or incomplete critical evidence means **NO-GO**.

## 6. Current snapshot before this template is filled

As of 25 December 2026, AL Task is **NO-GO**:

- The repository-side Phase 20 work is merged and its recorded CI/CodeQL/browser checks passed.
- Dedicated AL Task staging hosting/database are not verified.
- Required governance, approved legal text, support ownership, restore drill and hosted monitoring remain outstanding.
- No owner/independent reviewer GO approval is recorded.

Do not change the current snapshot to GO without updating the evidence and decision records.
