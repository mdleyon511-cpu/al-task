# A.6.2 — Database, RLS, Admin Authorization & Storage Regression

**Date:** 27 December 2026  
**Status:** Full PostgreSQL 17.12 scratch regression PASS; Draft PR pending independent review  
**Parent:** A.6.1 Draft PR #90  
**Release tracker:** Issue #72 remains open; Production release remains NO-GO.

## Scope

- Rebuild the established finance-excluded PostgreSQL 17.12 baseline and replay A.4 → A.5.1 → A.5.2 → A.5.3 → A.5.4 in dependency order.
- Add a read-only cross-phase SQL regression: 39 public tables with RLS enabled, the expected 36 public policies, intact Admin catalog, and no default Admin/Super Admin user assignment.
- Verify authenticated-only Worker reservation/submission/report RPC execution; private active-account and campaign-close helpers remain API-inaccessible; Admin-prefixed routines remain unavailable to API roles.
- Verify finance tables and charge/settlement routines remain excluded.
- Verify three private Storage buckets, five expected authenticated read policies, no anonymous task-proof policy, no task-proof browser write policy, and no persisted fixture object metadata.

## Safety boundary

- CI creates a disposable PostgreSQL 17.12 service on the GitHub runner at 127.0.0.1, database `al_task_a4_scratch`.
- The runner reuses the A.4 URL validator and refuses hosted Supabase credentials and hosted database URL environment variables.
- The final A.6.2 SQL test opens a READ ONLY transaction and ends with ROLLBACK. It performs no INSERT, UPDATE, DELETE, DDL, seed, migration or persistent data mutation.
- Earlier A.4–A.5.4 replay scripts run only against the disposable local PostgreSQL service. Synthetic fixtures are transaction-scoped and rolled back by the existing suites.
- No Staging or Production project is contacted or modified. No Storage API, SMTP, cron, background worker or real provider is invoked.
- No wallet, ledger, campaign charge, reward settlement, deposit, withdrawal, crypto or real-money action is performed.

## CI evidence

- [GitHub Actions run #52092465041](https://github.com/mdleyon511-cpu/al-task/actions/runs/52092465041) — **SUCCESS** on the corrected implementation/test commit `9a4dcbfb8055aea510650e44870ec7b479473857`.
- All 21 workflow steps, including setup/cleanup, completed successfully.
- The complete A.4 → A.5.1 → A.5.2 → A.5.3 → A.5.4 replay and their source-contract/regression suites passed on a fresh ephemeral PostgreSQL 17.12 database.
- A.6.2 cross-phase SQL result: baseline `al_task_a4_scratch|170012|39|36|39|3`; post-test state `al_task_a4_scratch|170012|39|0|0|0`.
- The A.6.2 source-safety suite passed **4/4** tests. Existing Worker submission and Admin evidence tests passed.
- The post-test state confirms 39 public tables still have RLS enabled, while Admin assignments, Auth test users and Storage objects are all zero after rollback.

## CI sequence

1. A.4 non-financial schema, RLS, Admin and Storage replay.
2. A.5.1 Phase07 Support schema and policies.
3. A.5.2 finance-excluded Phase06 campaign/task schema.
4. A.5.3 non-financial Worker task lifecycle RPCs.
5. A.5.4 private Worker task-proof Storage lifecycle.
6. A.6.2 cross-phase database security invariants and source safety tests.
7. Existing Worker submission and Admin evidence regression contracts.

## Pass criteria

- Exact PostgreSQL 17.12 loopback scratch target only.
- 39/39 public tables retain RLS; the 36-policy public baseline is retained.
- Four Admin roles and the baseline permission catalog remain; `admin_user_roles` remains empty by default.
- Worker lifecycle RPCs are executable only by authenticated users.
- Internal helpers and Admin-prefixed routines are not API-executable.
- Finance/settlement schema remains absent.
- Private Storage bucket and access-policy matrix remains intact with no public proof access.
- All synthetic fixtures from earlier regression tests are rolled back.

## Review status

- Draft PR #91: [A.6.2 Database Security & Storage Scratch Regression](https://github.com/mdleyon511-cpu/al-task/pull/91).
- Independent human review is still pending. This branch is intentionally not merged and remains stacked on A.6.1 Draft PR #90.

## Remaining limits

This is a PostgreSQL schema/ACL/RLS regression using a minimal Auth/Storage metadata bootstrap. It does not prove hosted Supabase JWT behavior, real Storage object API behavior, CDN delivery, hosted staging configuration, or Production data correctness. Independent review, A.6.3 browser/synthetic beta coverage, A.6.4 recovery/reporting, and Issue #72 owner-controlled release gates remain open.
