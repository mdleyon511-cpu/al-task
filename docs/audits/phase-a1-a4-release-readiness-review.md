# A.1–A.4 Consolidated Release-Readiness Verification

**Audit date:** 27 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Main baseline:** `0c289737c3ffa3ba5291a68eee9b549eac460d44`  
**Staging Supabase:** `al-task-staging` (`hxidwconbmcspqvjxhti`)  
**Staging Vercel:** `al-task-staging` (`prj_tFYMOEdRHDvpW6o6GqGvkIqsK0ku`)  
**Decision:** **NO-GO — technical progress is verified, but owner, independent-review, full integration, recovery, and operational sign-off gates remain open.**

## 1. Scope and safety boundary

This is a consolidated read-only verification of the A.1–A.4 evidence, current PR/branch/check state, the active `main` ruleset, the connected Vercel staging-project metadata, and aggregate Staging database invariants. It supersedes stale point-in-time statements where the current live source differs.

No Production Supabase or Vercel resource was changed. No credentials were decrypted or copied. No migration, seed, restore, SMTP delivery, cron/job activation, file upload, wallet/payment/deposit/withdrawal operation, campaign charge, participant invitation, or real-money action was performed during this verification. The database queries were aggregate SELECTs only.

## 2. Current repository baseline and automated checks

- `main` is at `0c289737c3ffa3ba5291a68eee9b549eac460d44`, the merge commit for A.2 PR #79.
- GitHub reports `main` as protected. The active repository ruleset is **Protect main**; it blocks branch deletion and non-fast-forward updates, requires PRs, and requires up-to-date status checks.
- On the current `main` commit, CodeQL run [51956467138](https://github.com/mdleyon511-cpu/al-task/actions/runs/51956467138) and Quality & Security run [51956467207](https://github.com/mdleyon511-cpu/al-task/actions/runs/51956467207) both completed successfully. The Vercel commit status is also success.
- Required status contexts are `validate`, `browser`, and `Analyze JavaScript and TypeScript` (CodeQL). No bypass actor is configured.

## 3. A.1 — Repository, deployment, and security controls

### Verified

- The active `Protect main` ruleset now requires **at least one approving review**. This corrects the earlier A.1 snapshot, which recorded zero required approvals.
- PR [#78 — A.1 repository/deployment/security audit](https://github.com/mdleyon511-cpu/al-task/pull/78) is open and no longer Draft. It has two APPROVED review submissions from a repository collaborator with write permission; it has no review threads.
- PR #78's CodeQL run [51944940811](https://github.com/mdleyon511-cpu/al-task/actions/runs/51944940811), Quality & Security run [51944940856](https://github.com/mdleyon511-cpu/al-task/actions/runs/51944940856), and Vercel status are successful.
- The dedicated Vercel project `al-task-staging` is Git-linked to this repository. Its latest deployment is **READY**, with SSO protection enabled for all deployment targets and function region `sin1`.
- The connected Vercel environment inventory contains entries for `NEXT_PUBLIC_SITE_URL`, the Staging Supabase URL and publishable key, `SUPABASE_SERVICE_ROLE_KEY`, `CAPTCHA_SECRET`, and `CRON_SECRET`. The service-role-key entry is present, but its encrypted value was not decrypted. Presence does not prove that it is the correct key for the dedicated Staging Supabase project or that runtime use is correct.
- The separate `al-task-staging` Supabase project exists and reports `ACTIVE_HEALTHY`. The production project has a different project reference. These are distinct Supabase project resources.
- The repository is public and allows forking. These are owner policy choices, not security settings this audit silently changes.

### Still open / not independently verifiable

The active ruleset currently has these gaps:
- `dismiss_stale_reviews_on_push = false`
- `required_review_thread_resolution = false`
- `require_code_owner_review = false`
- `required_reviewers = []`
- No repository `CODEOWNERS` file was found at the root or `.github/CODEOWNERS`.

Although PR #78 has approvals from a non-owner GitHub account, account separation alone does not establish trusted reviewer independence or qualification. The accountable owner must confirm that reviewer identity and independence. PR #78 is also **diverged** from current `main`: it is 3 commits ahead and 3 commits behind. It must be updated against current `main`, then its required checks and review state must be revalidated; a merge is not recommended as-is.

The connected integration cannot establish the current protection state of GitHub `staging`/`production` Environments, their deployment-ref/reviewer restrictions, secret scanning, push protection, or Dependabot alert/security-update settings. The classic branch-protection endpoint returned 403; this is distinct from the readable active ruleset.

Vercel masks sensitive environment values. The current inventory shows that the `SUPABASE_SERVICE_ROLE_KEY` entry exists, but an authorized owner must verify it in the Staging project without sharing it in chat. A protected runtime smoke test is still needed to prove that the app consumes the intended Staging URL/key pair. Supabase Auth Site URL and redirect allow-list remain unverified. No `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, or `SMTP_FROM_NAME` entries were present in the Staging Vercel environment inventory; SMTP remains unconfigured/deferred until an authorized operator has selected a sender domain and mailbox.

### Open dependency-update PRs

These Dependabot PRs remain open and their last recorded checks are not a current-main revalidation:

| PR | Change | Last observed validation |
| --- | --- | --- |
| [#64](https://github.com/mdleyon511-cpu/al-task/pull/64) | React DOM 19.3.1 | Quality & Security failed; CodeQL succeeded |
| [#65](https://github.com/mdleyon511-cpu/al-task/pull/65) | Supabase CLI 3.7.0 | Both checks succeeded, but branch is based on an older main |
| [#66](https://github.com/mdleyon511-cpu/al-task/pull/66) | Tailwind Turbopack 4.3.5 | Quality & Security was cancelled; CodeQL succeeded |
| [#67](https://github.com/mdleyon511-cpu/al-task/pull/67) | Next.js 16.5.3 | Quality & Security failed; CodeQL succeeded |
| [#68](https://github.com/mdleyon511-cpu/al-task/pull/68) | Node types 26.6.12 | Both checks succeeded, but branch is based on an older main |
| [#70](https://github.com/mdleyon511-cpu/al-task/pull/70) | TypeScript 7.1.2 | Quality & Security failed; CodeQL succeeded |

Do not merge these solely on partial or stale checks. Update/rebase each proposal to current `main`, inspect the package/lockfile diff, and obtain fresh full CI before any merge.

## 4. A.2 — Migration audit and safe schema preparation

### Verified

- [PR #79](https://github.com/mdleyon511-cpu/al-task/pull/79) is merged into `main` as `0c289737c3ffa3ba5291a68eee9b549eac460d44`.
- The A.2 source review inspected the then-unapplied migration set and 23 rollback files, screened finance/background-job/rollback risks, and recorded a safe migration plan.
- The five original Staging migration-history SQL statements were byte-compared with their repository sources (5/5 exact matches). A guarded Staging-only metadata repair aligned only their `schema_migrations.version` values; stored SQL and migration names were preserved.
- Current Staging `list_migrations` now returns 13 entries: the five base migrations plus eight A.3 migrations. The five base entries align to their repository filenames.
- Current aggregate Staging inventory confirms 19 public base tables, 19/19 with RLS enabled, 14 public policies, and zero policies on the six intentionally closed finance tables. It reports 4 Admin roles, 43 permissions, and 77 role-permission links.
- Aggregate counts remain zero for Auth users, profiles, persistent Admin assignments, wallets, wallet transactions, deposit requests, and withdrawal requests.

### Still open

The 13 live migration-history entries do not represent a complete AL Task application schema. Phase05 network-account lifecycle, Phase06 task/campaign application schema, Phase07 support/application dependencies, and later Phase13/19.2 prerequisites are not fully installed on this partial Staging database. A.4 replayed a limited non-financial dependency set only in disposable PostgreSQL; it did not apply those migrations to Staging.

The A.2 review identified finance-sensitive migration blocks, campaign-charge dependencies, Phase16 job activation and rollback gaps. Those require a reviewed finance-excluded plan and broader scratch rehearsal; do not apply the original mixed financial/business-function migrations unchanged. A.4 is not a full application migration rehearsal and is not a database/Auth/Storage backup-restore drill.

## 5. A.3 — Database security, RLS, and authorization

### Verified on the current partial Staging scope

The current Staging migration history includes:
- `20261226143850` — privilege hardening
- `20261226144301` — global function default ACL hardening
- `20261226150000` — non-financial RLS policies
- `20261226150500` — policy consolidation
- `20261226152000` — active-account Admin authorization enforcement
- `20261226153000` — Storage ownership/read policies
- `20261226155000` — service profile-status RPC
- `20261227035229` — Admin assigner FK index

The current read-only SQL inventory confirms 19/19 public tables have RLS, 14 public policies exist, no finance table has an API policy, and no reviewed `public`/`private` SECURITY DEFINER function is missing the expected pinned `search_path` configuration. Security Advisor reports six informational RLS-enabled/no-policy findings, all for the intentionally closed finance tables. Performance Advisor reports 38 unused-index informational notices; no index was removed. Health Advisor returned no findings.

The latest A.3 Quality & Security run [52053768597](https://github.com/mdleyon511-cpu/al-task/actions/runs/52053768597), CodeQL run [52053768568](https://github.com/mdleyon511-cpu/al-task/actions/runs/52053768568), and Vercel preview status succeeded. The recorded A.3 Staging SQL regression suite and rollback-only dependency tests passed.

### Still open

- [PR #80](https://github.com/mdleyon511-cpu/al-task/pull/80) is open, Draft, and unmerged. Current review query returned zero reviews and zero review threads.
- A.3.6 Admin RPC/data-exposure work is dependency-gated by Phase13/19.2 prerequisites and is not installed on the partial Staging schema.
- A.3.7.2 service verification RPCs and A.3.7.3 event-history table/read controls passed exact-source rollback-only dependency replay, but are not installed on the current partial Staging database.
- Physical file upload/download/expiry integration still depends on the Phase06/07 application tables and authorized hosted test coverage.
- Independent human security review remains outstanding. Passing source tests and CI do not replace an independent review of the SECURITY DEFINER bodies, permissions, and runtime Data API behavior.

## 6. A.4 — PostgreSQL 17.12 finance-excluded scratch replay

### Verified

- [PR #81](https://github.com/mdleyon511-cpu/al-task/pull/81) is open, Draft, and unmerged. It is stacked on the A.3 branch. Current review query returned zero reviews and zero review threads.
- The final A.4 head completed both the push workflow [52056014051](https://github.com/mdleyon511-cpu/al-task/actions/runs/52056014051) and Draft-PR workflow [52056028460](https://github.com/mdleyon511-cpu/al-task/actions/runs/52056028460) successfully. Vercel preview status succeeded.
- The disposable runner verified the exact PostgreSQL 17.12 scratch database target, used no hosted Supabase credentials, did not touch Staging or Production, did not execute seed, and did not run finance/wallet/campaign-charge operations.
- Final scratch invariants: 14/14 public base tables with RLS, 15 public policies, 3 private Storage SELECT policies, 4 Admin roles, 43 permissions, 77 role-permission links, zero API-executable Admin RPCs, exactly three intended authenticated private helper grants, and no finance tables or named finance/campaign-charge RPCs. Synthetic fixture rows were rolled back.
- The audit explicitly documents its two finance-excluded A.3.2 verification/test adaptations and the scratch-only ACL baseline; it does not claim that the full finance-dependent A.3.1 migration was replayed.

### Still open

A.4 does not cover the full Phase06 task/campaign/advertiser application schema, the broader Phase07 application integration, Phase13/19.2 prerequisites, real Storage object lifecycle, or a complete backup/restore exercise. The finance-excluded migration set still needs a broader disposable application-schema rehearsal before full hosted Staging integration.

## 7. Cross-phase release gate matrix

| Gate | Current evidence | Status |
| --- | --- | --- |
| G1 — Repository governance | Active protected-main ruleset and 1 required approval; stale-review dismissal, thread resolution, trusted reviewer identity, CODEOWNERS, and owner-side security settings incomplete/unverified | **PARTIAL / BLOCKING** |
| G2 — Environment separation | Dedicated Vercel and Supabase Staging projects exist; encrypted key correctness, runtime smoke, Auth redirect allow-list, and Environment protections unverified | **PARTIAL / BLOCKING** |
| G3 — Legal and eligibility | Owner-approved Terms/Privacy and qualified legal/eligibility review not evidenced | **OPEN / BLOCKING** |
| G4 — Recovery | A.4 scratch replay is not a database + Auth + Storage restore drill; tested restore/rollback evidence absent | **OPEN / BLOCKING** |
| G5 — Support and incident ownership | Real support contact and accountable adult operator/incident lead not evidenced | **OPEN / BLOCKING** |
| G6 — Observability | Hosted staging monitoring, alert routing, retention, and operator review not evidenced | **OPEN / BLOCKING** |
| G7 — Controlled test evidence | Local CI and finance-excluded scratch tests pass; full hosted synthetic matrix and reviewed P0/P1 closeout absent | **OPEN / BLOCKING** |
| G8 — Release approval | No dated owner approval for an exact candidate/target/scope with separate independent sign-off | **OPEN / BLOCKING** |

## 8. Recommended closure sequence

1. Owner confirms the trusted independent reviewer and that the A.1 approvals are genuinely independent; update PR #78 to current `main`, then rerun all required checks. Configure stale-review dismissal and required review-thread resolution; establish CODEOWNERS/reviewer policy where appropriate.
2. Owner verifies GitHub Environment protections, secret scanning, push protection and Dependabot security settings in the Dashboard. Do not put any credentials in chat.
3. Owner privately verifies the encrypted Staging Supabase service-role entry is the key from `hxidwconbmcspqvjxhti`, verifies the protected runtime URL/key wiring, and confirms Supabase Auth Site URL/redirect restrictions.
4. Keep SMTP deferred until an authorized adult operator has selected and controls the sender domain/mailbox and test credentials.
5. Complete the finance-excluded Phase06/07 and dependent Phase13/19.2 scratch integration plan; keep wallet, payment, deposit, withdrawal, campaign-charge and background-job activation excluded until a separately reviewed scope authorizes them.
6. Perform a disposable database + Auth + Storage restore/rollback drill, then execute the authorized hosted synthetic matrix and review monitoring/alerts.
7. Obtain owner/legal approval for terms, privacy, eligibility, support ownership and incident operations; record a dated release sign-off for an exact commit, deployment target and scope.
8. Update A.1/A.3/A.4 PRs only after the appropriate independent reviewer has reviewed their current heads. Rebase and rerun the open Dependabot PRs before considering any merge.

## 9. Final decision

**A.1–A.4 engineering evidence is materially improved and the current main/A.4 automated checks are green, but the release-readiness gates are not all closed. Keep public Production launch and any real-participant beta at NO-GO.**

This report does not merge any security PR, authorize Production deployment, approve legal materials, or assign an individual as the accountable operator. Issue [#72](https://github.com/mdleyon511-cpu/al-task/issues/72) remains the authoritative owner-action tracker and must stay open until the evidence above is independently accepted.
