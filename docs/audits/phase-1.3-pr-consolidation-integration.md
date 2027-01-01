# Phase 1.3 — PR Consolidation & Review-Ready Integration

**Date:** 1 January 2027  
**Repository:** `mdleyon511-cpu/al-task`  
**Current main baseline:** `16c98057778660d965aa30309b66ce669b21627b`  
**Integration branch:** `security/phase-a6.4-backup-restore-readiness-2026-12-27`  
**Primary review PR:** [#93](https://github.com/mdleyon511-cpu/al-task/pull/93) — being retargeted to current `main` as the consolidated A.3–A.6.3 review chain.  
**Status:** Consolidation edits prepared; exact-head CI and independent review remain required before merge.

## 1. Goal and consolidation method

Phase 1.3 consolidates the older A.3–A.6 implementation stack without merging stale branches or duplicating the already-merged A.6.4 work. The candidate chain is based on the protected current `main`, keeps the focused work packages reviewable in one dependency order, and runs their PostgreSQL/browser/security workflows against a PR targeting `main`.

No Production database operation, hosted migration, backup export, restore, SMTP activation, cron activation, financial operation or Production deployment is part of this consolidation.

## 2. Selected implementation chain

| Source PR | Work preserved in the consolidated branch |
| --- | --- |
| #80 | A.3 database privilege hardening, non-financial RLS policies, Admin RPC authorization, Storage ownership, supporting SQL/Node tests and review reports |
| #81 | A.4 PostgreSQL 17.12 finance-excluded scratch replay, fixtures, source-policy tests and CI workflow |
| #83 | Unique combined Phase 06/07 scratch integration, rollback/invariant fixtures, source regression test and combined CI workflow |
| #84 | A.5.1 Phase 07 Support scratch integration |
| #85 | A.5.2 Phase 06 campaign/task schema scratch replay |
| #86 | A.5.3 non-financial Worker task lifecycle RPC scratch replay |
| #87 | A.5.4 private task-proof Storage lifecycle and path binding |
| #88 | A.5.5 email outbox with mock-only delivery validation; SMTP activation is excluded |
| #89 | A.5.6 cron operations and safe observability guardrails; no hosted cron activation |
| #90 | A.6.1 QA baseline and local build smoke |
| #91 | A.6.2 database/RLS/Admin/Storage scratch regression |
| #92 | A.6.3 browser, route, performance and synthetic beta validation |

The older A.1–A.4 consolidated report from PR #82 is retained at `docs/audits/phase-a1-a4-release-readiness-review.md` as a dated 27 December 2026 historical snapshot. It is not the live status source; the newer `docs/audits/phase-1.1-existing-work-audit.md` on `main` remains authoritative for current environment counts and release blockers.

## 3. A.6.4 duplicate handling

PR #94 already merged the standalone A.6.4 backup/restore-readiness foundation into `main`. The older A.6.4 files carried by PR #93 had the same paths but stale contents. The integration branch therefore keeps the current `main` versions of:

- `.github/workflows/phase-a6.4-backup-restore-readiness.yml`
- `docs/audits/phase-a6.4-backup-restore-readiness.md`
- `docs/audits/phase19.2-migration-recovery-matrix.md`
- `docs/phase-a6.4-backup-restore-runbook.md`
- `tests/security/phase-a6.4-backup-restore-readiness.test.mjs`

This preserves the verified fact that Phase 19.2 is recorded as applied in Production and is not in the Staging migration ledger. The obsolete stack version incorrectly described it as not applied. No attempt was made to replay that migration.

The stacked `package.json` scripts were merged with the current `main` package metadata. The Phase 1.2 security overrides were retained exactly: `js-yaml@4.3.3`, `minimatch@11.0.25`, and `@isaacs/nonrecursive-glob-match@1.1.14`. The additional A.3–A.6 scripts and combined `qa:phase-a5-scratch` command were preserved; no dependency downgrade or lockfile rewrite was introduced.

## 4. Workflow integration

The A.4, A.5.1–A.5.6 and A.6.1–A.6.3 PostgreSQL/security/browser workflows were originally configured to run only when their individual child PRs targeted an older feature branch. Their `pull_request` target was changed to `main`, so the consolidated PR can execute the intended checks as one review candidate. The A.6.4 workflow remains the current merged-main version.

A Phase 1.3 regression test checks that the selected package scripts exist and these workflows target `main`.

## 5. Separate review candidates retained

These changes are deliberately not folded into the A.3–A.6 chain because they have separate operational or migration review boundaries:

| PR | Scope | Treatment |
| --- | --- | --- |
| #95 | Phase 20.5 verification RPC parity repair | Retain as a separate main-based migration/code review candidate |
| #96 | Recovered Phase 10 source and recovery tooling | Retain separately; hosted recovery, private-key custody and Production export/restore remain owner-gated |
| #97 | Dashboard public-read compatibility and network history | Retain separately; the two dashboard migrations are already present on Staging and must not be manually re-run |
| #64–#70 | Dependabot package-update candidates | Leave separate; do not batch-merge unrelated framework/toolchain upgrades |

The old PR #78 audit is superseded by the more complete Phase 1.1 audit merged in PR #99. The original source PRs #80–#92 and #83 remain linked as the source history until the consolidated PR #93 reaches a successful exact-head CI run and is reviewed.

## 6. Required verification before merge

1. The consolidated PR must target current `main` and show all unique A.3–A.6.3 files in one reviewable diff.
2. The dependency audit, Node regression, lint, TypeScript and Production build checks must pass on the exact final head.
3. The A.4/A.5/A.6 scratch workflows must pass using disposable PostgreSQL 17.12 and synthetic data only.
4. Chromium/browser and CodeQL checks must pass.
5. The independent reviewer must inspect the final diff and submit an approval from an authorized write collaborator. No approval is fabricated or bypassed.
6. The separate #95–#97 changes remain open until their own scope-specific review and evidence are complete.

A green synthetic drill is not a hosted Supabase backup/restore, and CI success is not Production approval.

## 7. Explicit exclusions

- No Production or Staging migration was executed during Phase 1.3 consolidation.
- No Supabase policy/grant was relaxed to make a dashboard request succeed.
- No Production user data, Auth data, Storage objects or database backup was exported.
- No real email was sent; SMTP credentials/provider activation were not configured.
- No hosted cron/job was enabled.
- No wallet, balance, deposit, withdrawal, campaign charge, payout or settlement path was invoked.
- No Vercel Production or canonical Staging alias was changed.

**Phase 1.3 completion is conditional on final-head CI and independent review. Production remains NO-GO under the Phase 1.1 audit until the separate schema, security, hosted-recovery and owner-controlled release gates are resolved.**
