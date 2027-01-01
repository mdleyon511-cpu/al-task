# Phase 05/06 Production schema reconciliation gate

**Status: BLOCKED — read-only discovery completed; no Production DDL or data was changed.**

This is a separate release blocker from the Full Supabase Recovery implementation. The Phase 05/06 SQL sources are present in the repository. The problem is that Production's migration ledger and current object definitions do not match a clean replay of those sources.

## Read-only Production check (31 December 2026)

The connected Supabase metadata tools reported:

- Production `al-task`: `ACTIVE_HEALTHY`, PostgreSQL 17.12.0.002, 50 recorded migrations; latest recorded migration is `20261224164549 phase19_2_db_integrity_restore`.
- The four Phase 05/06 migration versions are not in the Production ledger:
  - `20261117120000` — Phase 05 network-account management
  - `20261124120000` — Phase 06 tasks/campaigns/admin
  - `20261124120100` — Phase 06 canonical identifier
  - `20261124120200` — Phase 06 Storage buckets/policies
- Staging `al-task-staging`: `ACTIVE_HEALTHY`, PostgreSQL 17.12.0.012, 13 recorded migrations; latest is `20261227035229 phase_a3_admin_assigner_fk_index`. It is not a blank restore target or a schema-equivalent Production clone.
- Production's table inventory confirms that `public.pro_campaign_requests` already exists. The Phase 06 migration contains a plain `CREATE TABLE public.pro_campaign_requests`, so replaying that migration blindly would stop with an already-existing relation.
- Production has `private.rate_limit_buckets` from Phase 17.3, whereas the legacy Phase 06 migration creates `private.rate_limits` and `public.consume_rate_limit`. PR #95 replaces the old verification screenshot rate-limit call with the existing Phase 17.3 HMAC-backed shared limiter. Do not reintroduce the legacy rate limiter without a reviewed compatibility decision.
- The committed Production fingerprint also showed 4 missing, 188 extra and 5 changed objects compared with the clean repository replay. The known absent tables include `public.network_account_events`, `public.network_account_screenshots`, `public.campaign_events`, `private.rate_limits`, and `private.identifier_backfill_log`. This is not a complete object-by-object repair plan.

These results came from metadata/listing and aggregate schema inventory only. No user row values, IDs, network identifiers, Storage object paths or credentials were exported.

## Why the four migrations must not be replayed as a batch

The migration files are not all safe to re-run against a partially provisioned Production schema:

1. Phase 05 creates `public.network_account_events`, adds append-only triggers, backfills baseline history from existing linked accounts, changes sensitive column grants, adds constraints, and replaces network-account RPCs/guards.
2. Phase 06 creates several objects with non-idempotent `CREATE TABLE` statements, including screenshot metadata, campaign events and Pro campaign requests. It also changes campaign column grants, permissions, RPCs and rate limiting.
3. Phase 06 canonical-identifier migration changes existing `normalized_identifier` values. It first aborts on collisions, then records old/new values and updates rows while temporarily disabling a guard trigger. This is a data migration, not a harmless ledger repair.
4. Phase 06 Storage migration changes bucket configuration and policies. Its effects must be reviewed against the current Production bucket state.
5. Later Phase 17.3 and Phase 20.5 code has evolved some of these paths. Reintroducing older Phase 06 RPCs without a compatibility review could undo the current rate-limiter design or create duplicate/conflicting functions.

The existing `supabase/prechecks/phase06-precheck.sql` expects `pro_campaign_requests` not to exist. The current Production inventory contradicts that precondition. A missing migration-ledger entry therefore does **not** authorize replay or `supabase migration repair`.

## Prepared owner/Admin precheck

Run this file in the Production Supabase SQL Editor only when an authorized project owner/admin is ready to review the schema drift:

`supabase/prechecks/phase05_06_reconciliation_precheck.sql`

It is SELECT-only. It reports migration-ledger flags, prerequisite/object presence, function-name presence, trigger inventory, Phase 06 bucket configuration, aggregate-only collision indicators, current review-column grants, and function-definition hashes. It does not return user IDs, usernames, raw identifiers, hashes of user data, Storage object paths, or row contents.

The file is an inventory, not an approval or a migration script. If any Phase 02 prerequisite is absent, stop. Compare exact definitions, privileges, dependencies and data effects before preparing additive repair migrations.

## Required engineering order

1. Obtain independent review/approval for PR #95 and resolve its relationship with PR #96.
2. Run the SELECT-only precheck and compare it with the committed Production fingerprint.
3. Build a separate Phase 05/06 object-by-object reconciliation plan. Do not replay the historical migrations wholesale.
4. Test every proposed additive repair against a clean PostgreSQL 17 stack and a disposable clone of the current schema shape using synthetic data.
5. Obtain explicit owner/admin approval and a verified hosted backup before any Production change.
6. Apply only separately reviewed migrations, one at a time, with before/after checks and a rollback/forward-recovery plan.

**No Production migration, user-data mutation, Auth setting change, Storage object change, or live verification was performed by this reconciliation work.**
