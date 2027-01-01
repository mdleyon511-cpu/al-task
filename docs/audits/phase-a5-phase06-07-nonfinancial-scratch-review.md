# A.5 — Phase06/07 Finance-Excluded Application Schema Scratch Review

**Audit date:** 27 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Working branch:** `audit/phase-a5-phase06-07-nonfinancial-replay-2026-12-27`  
**Base:** `security/phase-a4-postgres-scratch-replay-2026-12-27`  
**Target:** Disposable GitHub Actions PostgreSQL 17.12 database `al_task_a5_scratch` only  
**Status:** **PASS — final-head GitHub Actions CI verified on 27 December 2026.** No Staging or Production migration is part of this gate.

## 1. Why this gate exists

A.4 proved the finance-excluded A3 dependency set on disposable PostgreSQL 17.12, but did not include the Phase06 task/campaign application schema or Phase07 support/helpdesk schema. A.5 is the next inferred technical gate following A.4; it was not a separately enumerated acceptance heading in Issue #72.

This replay extends the A4 scratch baseline with the reviewed Phase02 campaign/task and support/content tables, the selected non-financial Phase06 migration, the Phase06 canonical-identifier migration, and Phase07 helpdesk. It is not a hosted release rehearsal and it does not authorize a Staging or Production rollout.

## 2. Scope included

- Phase02 `20261105120600_campaigns_tasks.sql`: seven campaign/task tables, constraints, capacity rules and append-only review/report history.
- Phase02 `20261105120700_support_content_audit.sql`: support ticket/message foundation, notifications/content/catalogue tables and Admin activity log. The payment-method audit-trigger target is omitted because finance tables are not present in the scratch target.
- Phase02 `20261105120900_rls_policies_grants.sql`: only the exact campaign/task policy section (13 policies). Broad finance grants, support direct-table grants and base business-function RPC grants are not applied.
- Phase02 `20261105120800_business_functions.sql`: the all-in-one migration is skipped, but eight individually extracted non-financial task lifecycle functions are replayed: `private.close_campaign`, owner-scoped campaign cancel, Admin cancel, task listing, reserve, submit, report, and own-task listing. Narrow EXECUTE grants are appended only for the intended authenticated RPCs. The exact bodies are source-extracted; the source migration is not edited.
- Phase06 `20261124120000_phase06_tasks_campaigns_admin.sql`: non-financial verification pipeline, screenshots metadata, campaign events, task search/details/reservation cancellation, safe read/admin views and Pro campaign request creation.
- Phase06 `20261124120100_phase06_canonical_identifier.sql`.
- Phase07 `20261201120000_phase07_support_status_enum.sql`, committed separately before use.
- Phase07 `20261201120100_phase07_support_helpdesk.sql`, including internal notes, attachment metadata, append-only ticket events, status transitions, permission-scoped RPCs and direct-table access revocation.
- An explicit scratch-only RLS activation fixture for every new public base table. The A4 scratch harness does not install Supabase event triggers; this reproduces the intended RLS-on outcome for the disposable replay.

## 3. Finance exclusions and exact adaptations

The original repository migration files are never edited by the scratch runner. The following transformations exist only in memory during the local-only replay:

1. Phase02 campaign/task schema: remove only the two foreign keys to the absent wallet ledger:
   - `campaigns.charge_transaction_id` retains its column but is nullable and no longer references `wallet_transactions`.
   - `task_submissions.reward_transaction_id` retains its nullable column but no longer references `wallet_transactions`.
   - The `ts_paid_has_credit` constraint is preserved, so a submission cannot be marked paid without a non-null reward-transaction reference and review timestamp.
2. Phase02 support/content migration: remove only the single `payment_methods` audit-trigger target; every other non-financial target and support/content object is retained.
3. Phase02 migration 9: extract only the campaign/task grants and row policies between the exact Section 7 and Section 8 headings. No wallet/payment/deposit/withdrawal grants, broad support grants or public business-function EXECUTE grants are imported.
4. Phase06 main migration: remove the complete definitions and corresponding REVOKE/GRANT/COMMENT statements for:
   - `public.admin_review_queue_submission` — it calls the reward-crediting finalization path.
   - `public.admin_review_pro_campaign_request` — approval calls the wallet campaign-charge helper.
   - `public.admin_dashboard_stats` — it reads wallet, deposit and withdrawal aggregates.
   The remaining safe Phase06 objects and RPCs are kept.
5. Phase07 enum labels and helpdesk migration are run in separate psql invocations so the new enum values are committed before they are used.
6. A rollback-only functional SQL test runs the non-financial task lifecycle (reserve → submit pending/unpaid proof → own task listing → task issue report), confirms worker denial and Admin permission-gated campaign cancellation without a refund, and invokes Phase07 support-ticket create/reply RPCs. Owner-context assertions inspect protected audit/support tables only after resetting the API role.

Each adapter asserts the source shape and required omitted body marker. Source-contract tests verify the intended objects remain and the named finance paths do not remain in the adapted SQL.

## 4. Migrations deliberately not imported

- `20261105120500_wallet_payments.sql` and the full `20261105120800_business_functions.sql`. Only the eight exact non-financial functions listed above are extracted; launch, automatic review, reward credit, deposit, withdrawal and wallet adjustment functions remain excluded.
- `20261105121000_analytics_views.sql`, because the reporting function reads finance tables and later application schemas.
- The full Phase02 migration 9; only the precise campaign/task policy section is extracted.
- `20261124120200_phase06_storage.sql`: it creates `deposit-proofs` and duplicates network-evidence/task-proofs read policy work already represented by A3.4.
- `20261201120200_phase07_support_storage.sql`: A3.4 already created the private `support-attachments` bucket and its owner/Admin read boundary. A5 does not recreate duplicate Storage policies.
- `supabase/seed.sql`, Phase06 service seeds and Phase07 seed data.
- All Phase08+ migrations, all background job activation, email delivery and cron operations.

## 5. Storage and participant-data boundary

A5 uses the same three private metadata-only buckets from A3.4: `network-evidence`, `task-proofs`, and `support-attachments`. It must not create `deposit-proofs`. No file bytes or physical Storage objects are uploaded. There are no synthetic Auth users, profiles, Admin assignments, campaigns, tasks, submissions, support tickets, messages, attachments or events persisted by the final invariants.

## 6. Verification

The workflow `.github/workflows/phase-a5-phase06-07-scratch.yml` runs against a disposable `postgres:17.12` service and database `al_task_a5_scratch`. The runner accepts only the local loopback URL and exact database name, verifies `server_version_num=170012`, and refuses hosted Supabase environment credentials.

### Final-head CI evidence

Candidate commit: `9474b2017db5a1300d76c9838922d7dcb498ae66`

- Push workflow [52069967718](https://github.com/mdleyon511-cpu/al-task/actions/runs/52069967718): **completed / success**.
- Draft PR workflow [52069972817](https://github.com/mdleyon511-cpu/al-task/actions/runs/52069972817): **completed / success**.
- A.5 finance-excluded PostgreSQL 17.12 runner: **success**. A4 baseline replay, A5 Phase02/Phase06/Phase07 additions, rollback-only task/Support functional test, and final A5 invariants all completed.
- A.5 source-contract tests: **9 passed, 0 failed**.
- Existing Phase06/07 app Node tests: **58 passed, 0 failed, 0 skipped**.
- Runner final contract: 40 public base tables with RLS, 38 expected public policies, no finance tables or named wallet/charge RPCs, 3 private A3.4 Storage buckets, no `deposit-proofs`, zero physical Storage objects, and no persistent synthetic identities, campaign/task rows, support rows or Admin audit rows.
- SQL regression list in the runner report: 8 A3 regression invocations (including the intentionally repeated Admin authorization gate), A4 final invariants, A5 rollback-only task/Support functional test, and A5 final invariants — all passed.
- The workflow's Vercel check reported a Hobby build-rate-limit failure (`upgradeToPro=build-rate-limit`). This did not affect the GitHub Actions SQL/source/app tests; no paid plan or Vercel setting was changed.

The workflow verifies:
- the full A4 base replay and A4 final invariants before A5 application-schema additions;
- exact-source extraction and narrow grants for the eight safe Phase02 task lifecycle functions, excluding launch and all wallet/payment/reward operations;
- rollback-only authenticated task lifecycle and Support create/reply RPC execution, with protected audit and support rows checked as the database owner;
- exact source-shape contracts for the two Phase02 adaptations, the 13-policy extraction and the three finance-sensitive Phase06 functions;
- 40 public base tables with RLS and the expected 38 public policies;
- finance tables and finance RPCs absent;
- Phase06 task/request and Phase07 support table/RPC surfaces present with narrow grants;
- no direct authenticated support-table reads/writes and no authenticated execution of private support helpers;
- pinned `search_path` for all reviewed SECURITY DEFINER functions;
- no Auth/profile/Admin/test business rows, no `deposit-proofs`, and zero physical Storage objects;
- relevant existing Phase06 and Phase07 Node application regression tests.

The Phase06/07 SQL files under `supabase/tests/database/` are pgTAP-style integration suites. A5 does not claim those entire suites ran; several depend on financial wallet behavior that is expressly excluded. The dedicated A5 final SQL invariant file and source-contract/app regression tests are the applicable verification for this narrowed replay.

## 7. Explicit non-goals

A5 does not validate reward-credit processing, campaign launch/charge/refund, Pro approval, deposit/withdrawal, live wallet state, live proof uploads, physical Storage downloads, SMTP/email, cron/jobs, hosted database restore, full Phase13/19.2 prerequisites or Production readiness.

**Release decision remains NO-GO** until independent security review and the owner-controlled A.1/A.2/G1–G8 gates are independently completed. No Production or Staging database action is included in this work.
