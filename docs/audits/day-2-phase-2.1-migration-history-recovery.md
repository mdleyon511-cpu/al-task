# Day 2 — Phase 2.1: Migration History Recovery

**Audit date:** 1 January 2027  
**Repository baseline:** `main` at `335875edb74d6c3b503e842db86685aa88e0fb1b`  
**Production project:** `al-task` (`wcflyotjvxekzfwgrzmr`)  
**Staging project:** `al-task-staging` (`hxidwconbmcspqvjxhti`)

## Status

**Repository source recovery: completed in this branch. Hosted Phase 05/06 ledger reconciliation: blocked pending object-by-object compatibility review and owner approval.**

All Supabase inspection in this phase was read-only. No migration was applied, no migration ledger row was changed, no user rows or Storage paths were exported, and no Production or Staging schema was modified.

## Live environment ledger comparison

| Environment | State / engine | Applied ledger rows | `public.account_reports` |
|---|---|---:|---|
| Production | ACTIVE_HEALTHY, PostgreSQL 17.12.0.002 | 50 | Present; 16 columns, 12 constraints, 2 RLS policies and 8 indexes |
| Staging | ACTIVE_HEALTHY, PostgreSQL 17.12.0.012 | 17 | Absent |

Staging is a deliberately partial environment, not a blank recovery target and not a schema-equivalent copy of Production. Its lower migration count must not be treated as an instruction to replay every Production migration.

### Recorded migrations whose source was missing from the repository

The four Production-recorded Phase 10 migrations were missing from `main`. The files below have now been restored from the SQL statement arrays recorded in Production's `supabase_migrations.schema_migrations` table. The PostgreSQL MD5 of the restored file equals the MD5 of the stored statement text:

| Version | Name | Production-ledger MD5 |
|---|---|---|
| `20261219055922` | `phase10_account_appeals_trust` | `11cb55eef97fbcda3ae2f16a586a755d` |
| `20261219071843` | `phase10_trust_user_read_api` | `fba08b9f900f9cd1fad5a432b0202d06` |
| `20261219072030` | `phase10_evidence_path_hardening` | `8256626ebea25546422dc452234c6f37` |
| `20261219072908` | `phase10_restriction_state_safety` | `4bdbef09c23b8ed6989d4b39bacd91ac` |

The original SQL is preserved; none of these migrations was reconstructed or rewritten. They are already recorded as applied in Production and must not be replayed there.

Two additional versions recorded in Staging were also absent from `main`. Their exact SQL was restored from Staging's ledger rather than copied from PR #97, because the same-version files on PR #97 had different MD5 values from the applied statements:

| Version | Name | Staging-ledger MD5 |
|---|---|---|
| `20261231122250` | `phase_dashboard_public_read_compatibility` | `574f96488521d4c8de27bfb95dfe78e5` |
| `20261231122559` | `phase_dashboard_network_history` | `e7df7701c4c18708e72bdbe25c08f8e1` |

This preserves the actual SQL represented by the Staging ledger. Any additional SQL intended by the PR #97 branch must be delivered as a separately reviewed, newly timestamped migration; an already-applied migration version must not be silently rewritten.

## Phase 05/06 Production mismatch

The following four repository migration versions are not recorded in Production:

- `20261117120000` — Phase 05 network-account management
- `20261124120000` — Phase 06 tasks/campaigns/admin
- `20261124120100` — Phase 06 canonical identifier
- `20261124120200` — Phase 06 Storage

A read-only Production object precheck confirmed a **partially provisioned schema**, not a clean all-applied or all-absent state:

| Object / prerequisite | Production result |
|---|---|
| `public.network_account_events` | Absent |
| `public.network_account_screenshots` | Absent |
| `public.campaign_events` | Absent |
| `public.pro_campaign_requests` | Present |
| `private.rate_limit_buckets` | Present |
| `private.rate_limits` | Absent |
| Legacy `public.consume_rate_limit` | Absent |
| `private.identifier_backfill_log` | Absent |
| Matching legacy Storage buckets checked | 1 of 3 present |

Why a blanket replay or ledger repair is unsafe:

1. Phase 05 creates append-only network-account events, triggers, a baseline backfill, and changes grants/RPCs. The event table is absent in Production, so marking the version as applied would falsely certify missing objects.
2. Phase 06 contains non-idempotent table creation. `public.pro_campaign_requests` already exists, so blindly running the whole migration can stop on an existing relation after earlier statements have run, depending on transaction boundaries.
3. The canonical-identifier migration changes existing normalized identifiers, performs collision checks, and records old/new values in `private.identifier_backfill_log`. This is a data migration, not a harmless history-row fix.
4. The historical Phase 06 limiter uses `private.rate_limits` / `public.consume_rate_limit`, while Production already has the newer Phase 17.3 `private.rate_limit_buckets`. Reintroducing the legacy limiter without a compatibility review could regress the current design.
5. The Phase 06 Storage migration changes bucket configuration and object policies. Only one of the three checked legacy buckets currently exists, so a full replay is not a safe substitute for a bucket-by-bucket comparison.

A SELECT-only operator precheck is included at `supabase/prechecks/phase05_06_reconciliation_precheck.sql`. It reports migration flags, prerequisite/object presence, function/trigger inventory, bucket settings, aggregate collision indicators and grants without returning user IDs, identifiers, object paths or row contents.

## Phase 16.4 — `account_reports` dependency

The original Phase 10 migration `20261219055922` creates `public.account_reports`. The subsequent Phase 10 read-API migration checks that the table exists and has RLS enabled. Phase 16.4 later alters that table to add age-based triage fields and an index.

Production currently has the Phase 10 source versions recorded, the table exists, and the Phase 16.4 migration is recorded. Staging does not have `account_reports`, consistent with its partial migration history.

Restoring the four exact Phase 10 source files makes the prerequisite visible in repository history and fixes the missing-source dependency in a clean migration replay. It does **not** apply Phase 10 to Staging or claim that Staging is now schema-equivalent.

## Reconciliation order

1. Keep the restored Phase 10 and Staging migration files immutable and hash-guarded.
2. Keep the four Phase 05/06 versions flagged as **not reconciled** in Production; do not mark them applied or reverted yet.
3. Review the SELECT-only precheck against exact Production definitions, constraints, indexes, triggers, policies, function definitions, grants and Storage bucket state.
4. Design additive forward migrations for only the verified missing objects. Preserve existing definitions where they differ intentionally; do not reintroduce the legacy limiter.
5. Test each proposed forward migration on clean PostgreSQL 17 and a disposable synthetic schema representing the observed partial state. Include collision and duplicate-object cases.
6. Prepare a separate rollback file for each new additive repair. Data-transforming steps require an explicit before-image/restore strategy and a verified backup before they run.
7. Only after independent review, approved backup and an authorized maintenance window may an owner consider a hosted Production change.

## Rollback and forward-recovery plan

- **This branch itself:** only restores source files, a read-only SQL precheck, a test and documentation. Reverting this Git branch has no database effect.
- **Restored Phase 10 versions:** already applied in Production. Do not re-run or mark them reverted. Any future correction must be a new additive migration with a new timestamp.
- **Missing Phase 05/06 versions:** do not use `migration repair --status applied` while their required objects are absent. Do not use `--status reverted` to conceal schema drift. First reconcile object definitions and dependencies; prefer reviewed additive forward repairs over replaying historic multi-purpose migrations.
- **Identifier backfill:** no update is authorized. If later approved, it needs a collision report, an exact before-image, a verified restore path and a tested reverse transformation before any values are changed.
- **Storage:** no bucket or policy was changed. A future repair must capture prior bucket settings and policy definitions and have a per-object rollback plan.
- **Staging dashboard versions:** their SQL is restored from the Staging ledger. Any PR #97 changes beyond those applied statements need a new migration version, then a fresh Staging test.

Supabase documents that `migration repair` changes the history table only: `applied` inserts a history row and `reverted` deletes one; neither operation runs nor undoes the migration SQL. Therefore it is not a substitute for schema reconciliation.

## Verification evidence and limitations

- Production and Staging project status and PostgreSQL versions were checked.
- Both live migration ledgers were read and compared with the repository migration filenames.
- All four recovered Phase 10 files match the Production-ledger MD5 values.
- Both recovered Staging dashboard files are sourced directly from Staging's ledger statement arrays; the PR #97 source copies were confirmed non-identical.
- `account_reports` presence and aggregate schema metadata were checked without reading any report rows.
- The Phase 05/06 precheck is SELECT-only.
- A regression test guards all six recovered migration hashes, the Phase 10-to-Phase 16.4 dependency ordering, and the precheck's read-only contract.

**Not claimed:** hosted migration application, Production/ Staging parity, a hosted backup/restore drill, or Production release readiness. Production remains **NO-GO** for schema repair until the owner and independent-review gates are satisfied.
