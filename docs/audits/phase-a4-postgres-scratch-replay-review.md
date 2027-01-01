# Phase A.4 — PostgreSQL 17.12 finance-excluded scratch replay

**Verification date:** 27 December 2026  
**Scope:** isolated, disposable PostgreSQL 17.12 scratch environment  
**Result:** PASS  
**Workflow:** [AL Task — A.4 PostgreSQL 17.12 Finance-Excluded Scratch Replay](https://github.com/mdleyon511-cpu/al-task/actions/runs/52055810736)

## 1. Purpose and boundary

The A.3 release-readiness review identified a need to rehearse the non-financial base schema, A.3 security policies, Storage ownership, Phase05 account lifecycle, and the A.3.7.2/A.3.7.3 dependency paths together on an exact PostgreSQL version before any wider schema integration.

This A.4 implementation adds a reproducible GitHub Actions workflow that starts a disposable `postgres:17.12` service with database `al_task_a4_scratch`, installs the reviewed finance-excluded dependency set, runs the SQL regression tests and asserts final catalog/data invariants.

**The scratch workflow never connects to Supabase.** The runner accepts only `postgresql://postgres@127.0.0.1:5432/al_task_a4_scratch`, refuses other hosts, ports, database names or users, refuses hosted Supabase environment credentials, and checks both the database name and exact `server_version_num=170012` before running SQL.

No Staging or Production database migration was applied by A.4. The disposable Postgres container is removed by GitHub Actions after the job.

## 2. Successful execution

- Workflow run: **52055810736 — completed / success**.
- Job: `PostgreSQL 17.12 non-financial migration and RLS replay` — **success**.
- Step `Verify exact isolated target and replay non-financial migrations` — **success**.
- Step `Verify A.4 runner source contracts` — **success**.
- Vercel Staging preview commit status — **success** (preview only; no DB changes).

The successful runner report confirmed:
- Database: `al_task_a4_scratch`
- Server version: `17.12`
- Finance excluded: `true`
- Seed executed: `false`
- Hosted Supabase credentials used: `false`
- Staging touched: `false`
- Production touched: `false`
- Real-money or wallet operations: `false`

## 3. Replayed non-financial migrations and dependencies

The following reviewed migrations/dependencies passed in the scratch database:

1. `20261105120100_foundation_schemas_enums.sql`
2. `20261226144301_phase_a3_global_function_default_acl.sql`
3. `20261105120200_profiles_roles_admin.sql`
4. `20261105120300_networks_services.sql`
5. `20261105120400_network_accounts.sql`
6. `tests/fixtures/phase-a4/nonfinancial-acl-baseline.sql`
7. `20261226150000_phase_a3_nonfinancial_rls_policies.sql` — finance-excluded verification adaptation described below
8. `20261226150500_phase_a3_policy_consolidation.sql`
9. `20261226152000_phase_a3_admin_account_status_enforcement.sql`
10. `20261226153000_phase_a3_storage_ownership_policies.sql`
11. `20261226155000_phase_a3_service_profile_status_rpc.sql`
12. `20261117120000_phase05_network_account_management.sql`
13. Exact extraction of `private.verification_attempt_before_insert()` from `20261105120800_business_functions.sql`, plus the `navat_before_insert` trigger. The all-in-one business-functions migration was not run.
14. `20261226156000_phase_a3_service_verification_rpcs.sql`
15. `20261226157000_phase_a3_network_event_read_policy.sql`
16. `20261227035229_phase_a3_admin_assigner_fk_index.sql`

The source SHA-256 and applied-SQL SHA-256 for the A.3.2 adaptation are recorded in the workflow log; all other migration files were applied byte-for-byte as checked out from the A.4 branch.

## 4. Explicit finance-excluded adaptations

Two original A.3.2 verification sections assume the finance tables exist. A.4 deliberately does not create those tables just to satisfy the checks.

### A.3.2 migration verification

The original non-financial grant and policy SQL, including the 21-policy stage before consolidation, is executed unchanged. Only the final finance-object verification block is replaced in-memory by `adaptA32MigrationForFinanceExcludedScratch()`.

The replacement independently checks:
- all 13 approved non-financial base tables have RLS enabled;
- anon/service_role have no direct table grants;
- authenticated has no unexpected table-level write/structural grants;
- the narrow profiles UPDATE-column allow-list;
- service pricing/commission, service-template creator and verification `code_hash` columns remain hidden;
- the finance tables remain absent; and
- no selected financial/account mutation RPC becomes API-executable.

The original migration file in the repository and in the prior Staging history is not edited.

### A.3.2 RLS regression test

The original synthetic owner, stranger and Moderator fixtures and all owner/stranger/Admin RLS assertions are preserved. Only the finance-table direct-read checks in the ACL fixture are adapted to verify finance-table absence. This keeps the core row-isolation and permission regression behavior while not fabricating a wallet schema.

### A.3.1 ACL baseline

The full A.3.1 privilege-hardening migration has a preflight dependency on the wallet ledger helper and was not imported. The scratch-only baseline instead revokes table/sequence/function access in the scratch public/private schemas and restores exactly the three caller-scoped private identity/permission predicates required by the non-financial policies.

The baseline explicitly enables RLS on the 13 non-financial base tables to reproduce the safe non-financial outcome of the production A.3.1 `rls_auto_enable` trigger. It does not create the wallet helper, finance tables, or finance RPCs. This is a finance-excluded test fixture, not a claim that the complete A.3.1 migration was replayed.

## 5. Regression tests

All tests below passed:

- `supabase/tests/phase_a3_admin_authorization_test.sql`
- `supabase/tests/phase_a3_nonfinancial_rls_test.sql` (finance-excluded adaptation above)
- `supabase/tests/phase_a3_storage_ownership_test.sql`
- `supabase/tests/phase_a3_service_profile_status_rpc_test.sql`
- `supabase/tests/phase_a3_service_verification_rpcs_test.sql`
- `supabase/tests/phase_a3_network_event_read_policy_test.sql`
- `supabase/tests/phase_a3_admin_assigner_fk_index_test.sql`
- `tests/fixtures/phase-a4/final-invariants.sql`

The Admin authorization test is invoked twice by the runner (once as the initial authorization gate and once via the regression plan). Both invocations passed. The runner source-contract suite also passed, covering loopback-only URL validation, finance-exclusion lists, exact trigger extraction, and both A.3.2 finance-excluded adapters.

## 6. Final scratch invariants

The final invariant SQL passed and confirmed:

| Control | Scratch result |
|---|---:|
| PostgreSQL version | 17.12 |
| Public base tables | 14 |
| Public tables with RLS | 14 / 14 |
| Public RLS policies after consolidation and event-history policy | 15 |
| Private Storage SELECT policies | 3 |
| Admin roles catalogue | 4 |
| Admin permission catalogue | 43 |
| Admin role-permission links | 77 |
| API-executable Admin RPCs | 0 |
| Authenticated-executable private helper allow-list | exactly 3 |
| Service-role direct profile/verification/event table access | 0 |
| Persistent Auth users / profiles / Admin assignments | 0 / 0 / 0 |
| Persistent account/event rows / Storage object metadata | 0 / 0 / 0 |
| Private metadata-only evidence buckets | 3 |
| Finance tables and named finance/campaign-charge RPCs | absent |

The foundation migration contains shared enum/catalogue definitions used by the non-financial foundation; A.4's explicit exclusion contract concerns finance tables, wallet/ledger/payment/withdrawal functions and operations, finance seed data, and campaign-charge execution paths. The final invariant test specifically asserts that the finance tables and named finance RPCs are absent.

## 7. Excluded work and remaining gates

Not replayed:
- `20261105120500_wallet_payments.sql` (wallet/payment tables and ledger).
- The full `20261105120800_business_functions.sql` (only the exact Phase02 verification-attempt trigger function was extracted).
- Phase06 task/campaign/advertiser billing schema.
- Phase19.2 wallet/database-integrity restore migration.
- Full A.3.1 migration (finance ledger preflight dependency).
- A.3.6 Admin RPC/data-exposure migration (Phase13/19.2 and wallet-charge prerequisites).
- Seed fixtures and all SMTP/email, cron/job activation, payment, deposit, withdrawal, wallet or real-money execution.

The scratch replay validates the reviewed non-financial migration/dependency set. It does not convert the partial Staging database into a full application schema, and it does not constitute a Production release rehearsal. Before broader integration, the finance-excluded migration set must be reconciled with the remaining Phase06/07/13/19.2 application prerequisites on a separate disposable environment. Independent security review and the A.1/A.2 owner-controlled release gates remain open.

## 8. A.4 completion decision

**A.4 — finance-excluded PostgreSQL 17.12 scratch replay is complete and CI-verified.**

The successful replay is evidence for the non-financial schema/security dependency set only. PR #81 is kept Draft and unmerged; PR #80 remains the underlying A.3 Draft security change. No Production release or public-launch approval is granted by this A.4 result.
