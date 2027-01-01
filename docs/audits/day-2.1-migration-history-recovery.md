# Day 2.1 — Migration History Recovery & Reconciliation

**Date:** 1 January 2027  
**Repository baseline:** `main` at `335875edb74d6c3b503e842db86685aa88e0fb1b`  
**Status:** Canonical source recovery and read-only reconciliation completed in this PR. Hosted migration-ledger repair and schema changes were deliberately not executed.

## Executive result

- Production migration ledger: **50** rows. Staging migration ledger: **17** rows.
- The starting `main` tree contained **62** migration SQL files. Four Phase 10 migrations already recorded in Production were missing from Git. Their original SQL has now been restored, bringing the tracked total to **66**.
- Each recovered file was compared byte-for-byte by MD5 with the matching Production `supabase_migrations.schema_migrations.statements` payload. **4/4 matched.** No Phase 10 SQL was reconstructed or rewritten.
- Four Phase 05/06 migration files are present in Git but their versions are absent from both hosted ledgers. The current live schema is only partially aligned with those migrations, so none was marked applied or replayed.
- Production has `public.account_reports` with RLS, two policies and the Phase 16.4 triage column/constraint. Staging does not have `public.account_reports`; applying Phase 16.4 there before its prerequisite schema exists would fail.
- No Production or Staging migration, migration repair, data update, backup/export, seed, Storage change or deployment was run.

## Read-only environment comparison

The migration lists came from the connected Production and Staging projects. Catalog checks returned object names, existence flags, RLS state and aggregate metadata only; no user rows, IDs, usernames, network identifiers, file paths or object contents were read.

| Object / condition | Production | Staging |
|---|---:|---:|
| Migration ledger rows | 50 | 17 |
| `public.account_reports` | Present, RLS on | Absent |
| Phase 16.4 `triage_priority` column and check constraint | Present | Absent |
| `public.network_account_events` | Absent | Present, RLS on (partial Phase 05 history only) |
| `public.network_account_screenshots` | Absent | Absent |
| `public.campaign_events` | Absent | Absent |
| `public.pro_campaign_requests` | Present | Absent |
| `private.rate_limits` (legacy Phase 06) | Absent | Absent |
| `private.rate_limit_buckets` (Phase 17.3 shared limiter) | Present | Present |
| `private.identifier_backfill_log` | Absent | Absent |
| `public.task_reservations` | Present | Absent |
| `public.task_issue_reports` | Present | Absent |

The four Phase 05/06 versions below are absent from both hosted migration ledgers:

| Version | File | Production ledger | Staging ledger |
|---|---|---|---|
| `20261117120000` | Phase 05 network-account management | Missing | Missing |
| `20261124120000` | Phase 06 tasks/campaigns/admin | Missing | Missing |
| `20261124120100` | Phase 06 canonical identifier | Missing | Missing |
| `20261124120200` | Phase 06 Storage | Missing | Missing |

A missing ledger row does **not** prove that every object from the file is absent. Staging already has `network_account_events` from an earlier isolated compatibility change, but it does not have the full Phase 05 migration recorded. Production already has `pro_campaign_requests`, while other Phase 06 objects are absent. This is partial schema drift, not a valid basis for blanket replay or ledger repair.

## Phase 10 source recovery — checksum evidence

Production already records these four migrations as applied. Before this PR, their SQL source files were missing from `main`. They have been restored from the branch that extracted the stored Production migration statements.

| Version | Recovered file | Production statement MD5 | Result |
|---|---|---|---|
| `20261219055922` | `phase10_account_appeals_trust.sql` | `11cb55eef97fbcda3ae2f16a586a755d` | Match |
| `20261219071843` | `phase10_trust_user_read_api.sql` | `fba08b9f900f9cd1fad5a432b0202d06` | Match |
| `20261219072030` | `phase10_evidence_path_hardening.sql` | `8256626ebea25546422dc452234c6f37` | Match |
| `20261219072908` | `phase10_restriction_state_safety.sql` | `4bdbef09c23b8ed6989d4b39bacd91ac` | Match |

The live ledger contains one stored statement for each of these versions and **zero stored rollback statements** for each. Their presence in the repository is source recovery only; it does not authorize re-running them in Production or applying them blindly to Staging.

The existing `20261219084556_phase10_restricted_support_review.sql` remains the next Phase 10 migration in timestamp order.

## Phase 16.4 — `account_reports` dependency

`20261219055922_phase10_account_appeals_trust.sql` creates `public.account_reports`.  
`20261223075156_phase16_4_cleanup_report_processing_analytics_refresh.sql` later alters that table to add triage metadata and uses it in the report-processing job.

The restored Phase 10 source therefore repairs the **repository/clean replay dependency chain**: the table creator sorts before the Phase 16.4 consumer. The same dependency is confirmed in live Production: the table, RLS, two policies, `triage_priority` column and its check constraint all exist.

Staging remains blocked for Phase 16.4: `account_reports` and its prerequisite Phase 10 schema are absent there. This PR does not create a placeholder table or apply the Phase 16.4 migration to Staging. The missing Staging schema belongs to Day 2.2's object-by-object reconciliation.

## Why Phase 05/06 is not repaired by replaying the old files

| Migration | Observed hazard | Required treatment |
|---|---|---|
| Phase 05 network-account management | Creates `network_account_events`, adds append-only event triggers, backfills existing linked accounts, and changes grants/guards/RPCs. Staging has only a partial matching object; Production does not. | Compare exact table, trigger, policy, function, grant and backfill state. Use narrowly scoped forward migrations after review; preserve event history. |
| Phase 06 tasks/campaigns/admin | Contains a plain `CREATE TABLE public.pro_campaign_requests`; that table already exists in Production. It also creates screenshot/campaign-event objects and changes RPCs and campaign column grants. | Do not batch replay. Compare each object and exact definition; add only missing compatible objects after review. |
| Phase 06 canonical identifier | Updates existing `user_network_accounts.normalized_identifier`, checks for collisions and writes prior values to `private.identifier_backfill_log`. That log table is currently absent in both environments. | Treat as a data migration. Re-run only after a fresh collision preflight, a verified before-image and a tested recovery route. Never mark it applied just because the file exists. |
| Phase 06 Storage | Upserts bucket settings and drops/recreates six Storage policies. | Snapshot bucket settings and policy expressions first; verify object ownership/availability. Restore exact prior metadata only if needed; never delete Storage objects as rollback. |

Production and Staging both have the Phase 17.3 `private.rate_limit_buckets` table. The legacy Phase 06 `private.rate_limits` / `public.consume_rate_limit` path must not be reintroduced blindly.

A SELECT-only precheck is included at `supabase/prechecks/phase05_06_reconciliation_precheck.sql`. It reports ledger flags, object/function presence, triggers, bucket settings, aggregate-only collision counts, grants and function-definition fingerprints. It intentionally returns no user IDs, account names, identifiers, data hashes, Storage object paths or row contents.

## Ordering and recovery decision

The intended chronological dependency sequence is preserved by the 14-digit migration prefixes:

1. Phase 02 baseline (November 5).
2. Phase 05 network-account management (November 17).
3. Phase 06 tasks/campaigns/admin, identifier normalization, then Storage (November 24; in that order).
4. Phase 07–09 support, notifications, guides/rules.
5. Phase 10 canonical account/trust migrations (December 19).
6. Phase 16.4 report processing (December 23), after its Phase 10 `account_reports` prerequisite.
7. Later Phase 16–20 and A.3/A.5 migrations in their existing timestamp order.

A regression test checks unique/chronological migration versions, all four recovered Phase 10 digests, the `account_reports` creator-before-consumer dependency, and the read-only character of the Phase 05/06 precheck.

### Ledger repair policy

Supabase documents that `migration repair` changes the `supabase_migrations.schema_migrations` tracking table only; it neither executes nor reverses migration SQL. Therefore:

- Do not mark the four Phase 05/06 migrations as applied: current schema evidence does not demonstrate that their complete effects are present.
- Do not mark them reverted: the hosted ledgers already omit them.
- Do not remove the four Phase 10 Production entries: their schema is live and the original statements are stored.
- Do not add Phase 10 applied records to Staging until its prerequisites and schema state are reconciled and tested.
- Any future repair requires object-by-object evidence, independent technical review, a verified pre-change backup and explicit owner approval.

References: [Supabase — Deploy database migrations and diagnose sync errors](https://supabase.com/docs/guides/deployment/database-migrations), [Supabase CLI — migration repair](https://supabase.com/docs/reference/cli/supabase-migration-repair).

## Rollback / forward-recovery plan

| Area | Recovery boundary |
|---|---|
| Recovered Phase 10 sources | Production already applied them; no rollback statements are stored. Prefer forward-only fixes. A true historical rollback requires a verified pre-change restore point and the exact prior function, grant, policy, trigger and table state. |
| Phase 05 event history | Preserve all event rows and prior account state. Do not drop the table or append-only triggers as a generic rollback. Restore only from a validated before-image or make a reviewed forward correction. |
| Phase 06 tables/functions/grants | Preserve existing records and shared function callers. Recreate previous definitions/ACLs only from an exact snapshot; do not use guessed `DROP` statements. |
| Phase 06 identifier backfill | Forward-only unless the exact old values are available and validated. The missing backfill log means no safe automatic reverse can be assumed. |
| Phase 06 Storage | Keep buckets and object bytes. Restore exact bucket metadata and policy expressions from a before-state snapshot; do not delete buckets or objects. |
| Phase 16.4 report triage | Production has no stored rollback SQL for this migration. Preserve reports; correct forward. Staging must wait for prerequisite schema parity. |

## Execution record and remaining work

Completed in this Day 2.1 PR:
- Four canonical Phase 10 migration sources recovered and MD5-verified against Production ledger statements.
- Production/Staging migration ledgers and selected schema prerequisites compared read-only.
- Phase 05/06 SELECT-only reconciliation precheck added.
- Phase 16.4 `account_reports` source dependency restored and guarded by regression tests.
- Migration ordering and forward-recovery decisions documented.

Not performed:
- No `supabase migration repair`, `db push`, `apply_migration`, schema DDL/DML or seed operation.
- No Production or Staging data export, Auth/Storage export, backup/restore, or deployment.
- No wallet, balance, deposit, withdrawal, payout, campaign-charge, crypto or real-money operation.

**Day 2.1 result:** Git source recovery and migration-history evidence are ready for independent review. Production remains **NO-GO**; Staging schema compatibility is not complete. Day 2.2 must handle missing non-financial objects separately, without blindly replaying Phase 05/06 history.
