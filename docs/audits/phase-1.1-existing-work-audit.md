# Phase 1.1 — Existing Work Audit

**Audit date:** 31 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Audited main:** `98fa99432e42791423273a4afbb379c89a6ec7f3`  
**Production Supabase:** `al-task` / `wcflyotjvxekzfwgrzmr`  
**Staging Supabase:** `al-task-staging` / `hxidwconbmcspqvjxhti`  
**Vercel project:** `al-task-staging`  
**Result:** Repository inventory completed; release and schema parity remain blocked.

## 1. Executive summary

The existing AL Task codebase is substantial; the remaining work is not a greenfield build. The audited `main` tree contains:

| Inventory | Count |
|---|---:|
| Git tree entries | 1,012 |
| TypeScript/TSX source files under `src/` | 290 |
| App Router page files | 80 |
| App Router route handlers | 10 |
| Tracked Supabase migration files | 50 |
| SQL rollback files | 23 |
| Supabase SQL test files | 51 |
| Node test files | 121 |
| Markdown documentation files under `docs/` | 99 |
| GitHub workflow files | 4 |

The main branch already contains the product foundation and code/documentation through Phase 20.4, plus the merged A.6.4 backup/restore-readiness foundation. However, many later engineering work packages are still isolated in open Draft PRs and are not part of `main`. Synthetic PostgreSQL/CI success does not mean that those changes are deployed to Staging or Production.

The most urgent verified issue is Staging parity: Production currently has 61 public tables and 50 migration-ledger entries; Staging has 23 public tables and 17 migration-ledger entries. Only 22 public RLS policies are present on Staging, versus 108 on Production. All 23 Staging public tables have RLS enabled, but RLS enablement alone does not provide the missing application schema or policies.

The current canonical Vercel Staging alias still points to the `main` deployment at `98fa994`. The recent dashboard work in PR #97 has a separate READY preview, but is not merged and is not the code currently served by the canonical Staging alias.

**Overall:** Phase 1.1 audit is complete. The site is not release-ready. The next work must consolidate existing work, resolve the CI dependency-audit blocker, establish a safe non-financial Staging schema plan, and then validate the actual pages against that schema.

## 2. What is already in main

The following are present in the audited `main` tree or evidenced by merged history:

- The core Next.js App Router, TypeScript, Tailwind and Supabase application.
- Authentication and profile routes, Worker and Advertiser route groups, Admin sections, support/account pages, SEO endpoints, and server API/cron routes.
- Phase 01–20.4 implementation/documentation history. Phase 20.1 landing-page review, 20.2 launch preparation, 20.3 controlled-beta preparation, and 20.4 final release decision/operations handover are recorded in the recent main commit history.
- The A.2 migration audit (PR #79) is merged. It records the original five Staging foundation migration rows as byte-matching their repository sources and documents that the later schema rollout must be staged rather than blindly pushed.
- PR #94 merged into main at `98fa994`. This is the standalone A.6.4 synthetic PostgreSQL backup/restore-readiness foundation.
- Core regression, integration-helper, browser, SQL and release-preflight test infrastructure is present in the repository.
- Phase 19.3 automated browser/route/performance QA and Phase 19.4/19.5 release-governance code are present in main history.

**Important interpretation:** the merged A.6.4 work proves a disposable synthetic PostgreSQL archive/restore drill and source-level safeguards. It does not prove a hosted AL Task Production Database + Auth + Storage backup/restore.

## 3. Open PR inventory and consolidation decisions

The following PRs were Open when this audit was performed. An open PR is not part of `main`, even when its description says its tests passed.

### 3.1 Main-based current work

| PR | Scope | Current state | Audit decision |
|---|---|---|---|
| [#95](https://github.com/mdleyon511-cpu/al-task/pull/95) | Phase 20.5 non-financial verification RPC parity | Open, Ready for review; head `41ee770` | Retain as a separate reviewable change. Its focused CI was green on the recorded head, but it has no independent approval and no hosted migration has been applied. |
| [#96](https://github.com/mdleyon511-cpu/al-task/pull/96) | Full Supabase recovery tooling, canonical Phase 10 source recovery, guarded backup/restore, synthetic drill | Open, Draft; head `932b94e` | Retain as the current recovery implementation candidate. It proves synthetic tests only; do not call hosted Production backup/restore complete. Needs a fresh full CI run and independent review. |
| [#97](https://github.com/mdleyon511-cpu/al-task/pull/97) | Dashboard public reads, notification count, network-account history and Worker request-time rendering | Open, Draft; head `beaeb0a` | Retain as the dashboard/Staging compatibility candidate. Its Vercel Preview reached READY, but canonical Staging still serves main. The current Quality/Recovery CI attempt failed at dependency audit; CodeQL passed. |

PR #95 and #96 both touch `tests/content/security.test.mjs`; the consolidation must resolve this shared-file overlap and rerun checks against one exact final head. PR #97 has separate dashboard files and two dashboard-specific migrations. Its Staging compatibility migrations were applied to Staging during the incident repair, so repository migration files and Staging ledger must remain aligned before any later database rollout.

### 3.2 Older stacked A.3–A.6 work

| PR | Scope | Dependency relationship | Current state |
|---|---|---|---|
| #78 | A.1 repository/deployment/security audit | Main-based older audit | Open, Ready for review; based on `b99b756`, behind current main |
| #80 | A.3 DB privileges, RLS, Admin authorization, Storage ownership | A.2-era base | Open, Draft |
| #81 | A.4 PostgreSQL 17.12 non-financial scratch replay | Stacked on #80 | Open, Draft |
| #82 | A.1–A.4 consolidated documentation | Older main/A.2 base | Open, Draft |
| #83 | A.5 combined Phase 06/07 finance-excluded scratch replay | Older A.4 base | Open, Draft |
| #84 | A.5.1 Phase 07 Support scratch integration | Stacked on #81 | Open, Draft |
| #85 | A.5.2 Phase 06 campaign/task schema scratch replay | Stacked on #84 | Open, Draft |
| #86 | A.5.3 Worker task lifecycle RPC scratch replay | Stacked on #85 | Open, Draft |
| #87 | A.5.4 private task-proof Storage lifecycle | Stacked on #86 | Open, Draft |
| #88 | A.5.5 email outbox/mock delivery validation | Stacked on #87 | Open, Draft |
| #89 | A.5.6 cron/observability guardrails | Stacked on #88 | Open, Draft |
| #90 | A.6.1 QA baseline | Stacked on #89 | Open, Draft |
| #91 | A.6.2 DB/RLS/Admin/Storage regression | Stacked on #90 | Open, Draft |
| #92 | A.6.3 browser/route/performance synthetic beta validation | Stacked on #91 | Open, Draft |
| #93 | A.6.4 earlier backup/restore-readiness branch | Stacked on #92 | Open, Draft; superseded in part by merged #94 |

**Consolidation rule:** do not merge every stacked PR independently or blindly. Compare each branch against main and its successors, preserve unique code/tests/docs, select one authoritative implementation for each A.3/A.4/A.5/A.6 work item, remove duplicate aggregate work, then rebase the chosen chain onto current main. PR #94 already integrated the standalone A.6.4 foundation; #93 must not reintroduce an older copy without a unique-change review.

### 3.3 Open dependency updates

Dependabot PRs #64–#70 are also Open and based on the current main commit. They cover React DOM, Supabase CLI, Tailwind Turbopack, Next.js, Node types and TypeScript. Do not merge them as a batch. Compare their package-lock changes with the current dependency audit, verify Node/Next/React/TypeScript compatibility, and run full checks on a single resolved dependency set.

## 4. Supabase Production/Staging parity — current read-only inventory

The current catalog and migration-ledger queries returned:

| Item | Production `al-task` | Staging `al-task-staging` |
|---|---:|---:|
| Applied migration-ledger entries | 50 | 17 |
| Public base tables | 61 | 23 |
| Public RLS policies | 108 | 22 |
| Public tables with RLS enabled | 61 | 23 |
| Public SECURITY DEFINER functions executable by authenticated | 126 | 0 |
| Public SECURITY DEFINER functions executable by anon | 0 | 0 |

The table and policy differences are not proof that Staging should simply be made identical by applying every Production migration. Several repository migrations mix non-financial application structures with financial RPCs, sensitive grants, Storage buckets, or automation activation. The safe path is an object-by-object, dependency-aware, finance-excluded scratch replay followed by individually reviewed Staging migrations.

### 4.1 Public tables present in Production but missing from Staging

The following 38 Production tables are currently absent from Staging:

- Campaign/task: `campaigns`, `campaign_targeting`, `pro_campaign_details`, `task_reservations`, `task_submissions`, `task_reviews`, `task_issue_reports`, `pro_campaign_requests`.
- Support: `support_tickets`, `support_messages`, `support_internal_notes`, `support_attachments`, `support_ticket_events`.
- Announcements/notifications: `announcements`, `announcement_reads`, `notification_categories`, `notification_preferences`, `notification_user_groups`, `notification_user_group_members`, `announcement_target_groups`, `announcement_deliveries`, `announcement_events`.
- Guides/rules/achievements: `guide_categories`, `guides`, `platform_rules`, `platform_rule_versions`, `achievement_definitions`, `user_achievements`, `guide_versions`, `rule_acknowledgements`.
- Trust/appeals: `account_restrictions`, `account_appeals`, `account_appeal_evidence`, `account_appeal_events`, `account_appeal_internal_notes`, `account_reports`, `account_report_events`, `account_report_internal_notes`.
- Admin audit: `admin_activity_logs`.

Staging has one extra table, `network_account_events`, which is absent from Production. This is a Staging-only compatibility addition created during the recent dashboard repair; it must be reconciled with the canonical Phase 05/production history before any parity claim.

### 4.2 Dashboard-specific evidence

Read-only Staging catalog checks confirm:

- `site_settings`, `user_preferences`, and `network_account_events` now exist on Staging.
- `task_submissions` and `get_my_worker_progress()` do not exist on Staging, although both exist on Production.
- The Staging `wallets` and `wallet_transactions` tables remain RLS-protected without API-role read policy/grants. Their 403 response is an intentional security boundary, not a missing table to open casually.
- The recent PR #97 changes have a READY Preview; they have not replaced the canonical Staging alias. Canonical `al-task-staging.vercel.app` still resolves to the `main` deployment at `98fa994`.

This precisely explains why a user can sign in while the dashboard's application data cards still fail. Do not invent empty task/earnings records or weaken RLS to make cards appear populated.

## 5. Migration and recovery history

- Main tracks 50 migration files and 23 rollback SQL files.
- Production records 50 migrations through Phase 19.2, but the ledger alone is not equivalent to an exact repository replay. Four Phase 05/06 repository migration versions are absent from the Production ledger and the live schema contains a mixture of historical/manual objects.
- The live Phase 10 Trust baseline has four canonical base migrations that were applied to hosted Supabase but are absent from main. The Phase 10 live-database contract documents the exact table/RPC names. PR #96 adds the recovered canonical source files; those files are not in main until that PR is reviewed and merged.
- A previous clean full-chain replay stopped at Phase 16.4 because `public.account_reports` had no creating migration in tracked main sources. PR #96 now includes the four recovered Phase 10 sources and reports a 54/54 synthetic local replay; the current PR head still needs a fresh complete CI verification.
- Production already records `20261224164549_phase19_2_db_integrity_restore`. Do not rerun or propagate it to Staging. Its rollback is not paired; its object-by-object recovery matrix is planning documentation, not an executable rollback.
- A.6.4 synthetic tests are not a hosted Supabase backup. No verified Production DB/Auth/Storage restore event, RPO, or RTO is recorded.

## 6. Security, release and operations gaps found

1. **Production function review:** 126 public SECURITY DEFINER functions are executable by authenticated; none are executable by anon, and all are pinned to an empty search_path. A pinned path is necessary but does not prove correct authorization. Per-function body/call-site/permission review remains required.
2. **Production Advisor:** the last recorded review reports 28 multiple-permissive-policy findings and leaked-password protection disabled. These need an owner/reviewer-backed disposition.
3. **Staging security:** all 23 public tables have RLS, but only 22 public policies exist. A table without an appropriate policy/grant remains unavailable; do not grant broad access as a shortcut.
4. **Dependency security:** the current PR #97 Quality & Recovery workflows fail at `npm audit --audit-level=high` due a high `js-yaml` advisory and additional moderate advisories (including minimatch chain findings). CodeQL passed on that PR head. Fix the dependency graph and rerun all checks.
5. **Independent review:** PR #95 has no recorded review approval. PRs #96 and #97 are Draft. Older #80–#93 technical stack also remains Draft. Review approval must not be self-created or bypassed.
6. **Vercel alias:** canonical Staging is on main, not the PR #97 preview. Build-ready preview and the canonical website alias are separate states.
7. **Owner-controlled gates:** Issue #72 remains open. These include trusted reviewer/governance verification, Staging secret runtime verification, Supabase Auth Site URL/redirect allow-list, SMTP sender/provider setup, and approved hosted recovery target/key custody.
8. **Documentation drift:** `README.md` still says the current status is Phase 01. The database architecture document contains scratch-schema counts and should not be interpreted as current hosted Production/Staging measurements. The Phase A.2/A.6.4 audit documents and Issue #72 are more authoritative for environment-specific release gates.

## 7. Consolidated work plan for the next phases

This inventory feeds the 7-day roadmap. It avoids duplicate PRs and groups work by dependencies rather than by the historical order of every old draft.

| Order | Work package | Inputs to reuse | Completion evidence |
|---|---|---|---|
| 1.2 | Dependency security + CI stabilization | PR #95–#97 current lockfile/CI; #64–#70 Dependabot candidates | Zero high-severity audit findings; tests/build/CodeQL pass on exact consolidated head |
| 1.3 | PR consolidation and review-ready integration | #80–#93, #95–#97, merged #94 | One current-main-based chain, unique work preserved, conflicts resolved, independent review requested |
| 2.1 | Canonical migration baseline and environment diff | #96 Phase 10 recovered sources; main's 50 migrations; current Prod/Staging ledgers | Exact byte-level source/ledger report and finance-excluded dependency plan |
| 2.2 | Non-financial schema integration | #80–#89 scratch replays | PG17.12 replay passes; required non-financial schema/policies applied to Staging only in reviewed increments |
| 3.x | Authentication, profile and dashboard repair | #95 and #97; Staging route/log evidence | Browser-confirmed signup/login/profile/dashboard against the canonical Staging alias; no false data or weakened permissions |
| 4.x | Worker workflow integration | #84–#87 and app route contracts | Non-financial task, proof metadata and account history integration pass; storage lifecycle tested with synthetic objects |
| 5.x | Advertiser/Admin application integration | existing routes and permission contracts; #80, #85 and analytics source review | Route-by-route authorization and data contract tests; no unsafe financial action enabled |
| 6.x | Content, notifications, email, automation and UI | #88–#89, Phase 08–18 source/tests | Mock-only email/cron tests, responsive/accessibility and UI validation; owner setup separated |
| 7.x | QA, backup/recovery and release readiness | #90–#97, #94 merged, #96 recovery tooling | Full exact-head CI, hosted staging verification, private owner-approved recovery drill and final Go/No-Go report |

### Seven-day planning constraint

Seven days is the target window, not a guarantee that owner-gated external tasks or a verified hosted restore can be completed without the authorized operator. Engineering work can progress directly in GitHub and Staging where access is authorized. Billable infrastructure, production data export/restore, private-key custody, email-provider setup, and final Production approval remain owner-controlled.

No real payments, deposits, withdrawals, payouts, crypto transfers, campaign charges or reward-settlement operations are part of this implementation/verification plan.

## 8. Work explicitly not repeated

The next phases should not redo these items without a newly demonstrated failure:

- Phase 01–20.4 core code/docs already on main.
- Merged A.2 migration-history metadata alignment (PR #79).
- Merged #94 A.6.4 standalone synthetic backup/restore-readiness foundation.
- Existing Phase 19.3 Chromium/route/performance automation.
- Existing Phase A.3/A.4/A.5 scratch scripts and tests in old branches; reuse their unique source/test material after consolidation rather than rebuilding from scratch.
- Phase 17.3 shared-security migration already recorded on Production and recently applied to Staging; do not reapply it.
- Phase 11.2 user-settings migration already present on main and applied to Staging.
- PR #97's two Staging dashboard compatibility migrations are already applied to Staging. They still need main-branch review/merge and clean replay coverage; do not re-run them manually on Staging.

## 9. Audit boundary

This was a read-only repository/environment inventory except for the creation of the audit branch and report. It did not run a Production migration, modify Production data, access raw user data, execute wallet/payment/payout operations, send emails, run hosted cron/jobs, create a paid Supabase resource, export a Production backup, or change the canonical Vercel Staging alias.

The status labels in this report distinguish:
- **On main** — present in the audited main commit.
- **Open PR** — code is not in main.
- **Synthetic validated** — only the documented local disposable test passed.
- **Applied to Staging** — database change is present only on Staging.
- **Owner-gated** — requires an authorized project owner/adult operator or independent reviewer.
- **Not verified** — no reliable evidence of successful hosted execution exists.

## 10. Phase 1.1 completion

**Phase 1.1 — Existing Work Audit: COMPLETE.**

The canonical audit source is this file. Phase 1.2 — Dependency Security & CI Stabilization has since been implemented and validated on PR #99; its final-head CI is green, and it is pending the required independent approval and merge. The next work package after that merge is Phase 1.3 — PR consolidation and review-ready integration, followed by the controlled non-financial schema integration plan.

Production remains **NO-GO** until the open review, schema/security, hosted recovery, and owner-controlled release gates are closed.


## 11. Post-audit update — 31 December 2026

### Phase 1.2 dependency remediation

The dependency-audit blocker described in Sections 3 and 6 was addressed in PR [#99](https://github.com/mdleyon511-cpu/al-task/pull/99). The npm lockfile is generated by npm's resolver and now records:

| Package | Previous locked version | Remediated version |
|---|---:|---:|
| `js-yaml` | 4.3.2 | 4.3.3 |
| `minimatch` (under `@typescript-eslint/typescript-estree`) | 11.0.21 | 11.0.25 |
| `@isaacs/nonrecursive-glob-match` | 1.1.10 | 1.1.14 |

The matcher library is pinned at 1.1.14 because `minimatch@11.0.25` declares `@isaacs/nonrecursive-glob-match ^1.1.13`; using a fixed but lower version would not satisfy that declared dependency range. The lockfile resolver confirmed this relationship and `npm audit --audit-level=moderate` returned zero vulnerabilities. A regression test now checks both patched versions and the package's declared matcher range. Next.js 16.4.5, React 19.3.0 and react-dom 19.3.0 were not upgraded.

### Final-head CI evidence for PR #99

The final dependency-fix head `47a276bb852137360c71f6bc0a70550020a25dec` passed the following checks:

- `npm ci` and the repository's dependency vulnerability audit.
- Full Node regression and integration-helper regression suites.
- ESLint, TypeScript and the production build.
- Production route smoke and bounded local GET performance checks.
- CodeQL security analysis.
- Disposable PostgreSQL 17.12 logical backup/restore drill and production-release source safety audit.
- Chromium browser interaction suite, with browser dependencies installed and skip protection enabled.

These are CI and synthetic recovery results. They are not a hosted Supabase backup/restore, Production deployment, hosted Staging schema rollout, SMTP activation, or financial workflow test. No Production migration, user-data export, wallet/payment/payout operation, or paid resource creation was performed.

### Review and merge gate

PR #99 contains both this Phase 1.1 audit report and the Phase 1.2 dependency remediation so the two related deliverables can be reviewed together. An independent review was requested from `mdleyon711-gif`; no review had been submitted at the time of this update. GitHub rejected the merge attempt because the repository rule requires at least one approving review from a reviewer with write access. That gate was not bypassed.

The original audit-only PR #98 remains a separate open reference until the consolidated PR #99 is approved and merged. Phase 1.1 and Phase 1.2 are complete as audited/implemented work on the review branch, but neither is represented as merged into `main` until GitHub confirms that merge.
