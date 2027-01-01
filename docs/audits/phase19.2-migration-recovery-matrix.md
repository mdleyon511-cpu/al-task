# Phase 19.2 Migration — Object-by-Object Recovery Matrix

**Source reviewed:** `supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql`  
**Static source size:** 942 lines  
**Review status:** Inventory prepared; independent reviewer approval required  
**Execution status:** Not applied by A.6.4. No rollback SQL generated or executed.  
**Hosted migration ledger (read-only, 28 December 2026):** Production records this migration as applied; Staging does not list it. Production has 50 migration records; Staging has 13.  
**Production status:** NO-GO.

This is a recovery-planning inventory, not an executable down migration. It is intentionally written without destructive SQL. It must be reviewed against a verified pre-migration schema/data snapshot before the migration is ever considered for an environment.

## 1. Inventory summary

| Object group | Source changes | Main recovery concern | Planned treatment |
|---|---|---|---|
| Enum values | Six values added to `public.pro_campaign_category`: `instagram`, `tiktok`, `facebook`, `telegram`, `threads`, `android_app_download`. | PostgreSQL enum labels are not safely reversible by a simple `DROP VALUE`; dependent rows/functions may already use them. | Forward-only recovery. Preserve labels; do not rebuild/replace the enum without a separate dependency and data migration review. |
| Pro request table | `public.pro_campaign_requests` created with `IF NOT EXISTS`; generated `total_price` column also added with `IF NOT EXISTS`. | Table or column may have existed before this migration; existing records and foreign-key references may be valuable. | Capture pre-state. Drop nothing automatically. Only a separately approved cleanup can remove an object proven to have been newly created by this exact migration and proven empty/unreferenced. |
| Table indexes | Five `pcr_*` indexes created with `IF NOT EXISTS`. | An index of the same name may pre-exist; another query or constraint may depend on its performance/uniqueness. | Record `pg_indexes` and index definitions before apply. Remove only indexes proven to have been introduced here and not required by constraints or newer code. |
| Triggers | `pcr_set_updated_at`, `pcr_no_delete` are dropped if present and then recreated. | Existing trigger definitions with those names are replaced. | Snapshot exact trigger definitions, timing, events, function OIDs and enabled state; restore prior definitions rather than simply dropping the new triggers. |
| RLS, grants and table policies | RLS enabled on `pro_campaign_requests`; table privileges revoked then SELECT re-granted to `authenticated` and `service_role`; `pcr_select_own` and `pcr_select_admin` replaced. | Previous grants, RLS state and same-name policies may be overwritten. | Snapshot `relrowsecurity`, table ACL, role membership and full `pg_policies` expressions. Restore exact pre-state under independent review; do not grant broad access as a shortcut. |
| Admin permission seed | Inserts `pro_campaigns.review` into `admin_permissions` and maps it to `super_admin` and `moderator` role rows with `ON CONFLICT DO NOTHING`. | A row may pre-exist; links may be shared/used by later changes. Deleting by permission code alone can remove a pre-existing permission or link. | Capture pre-existing permission ID and role-permission pairs. Remove only rows proven to be newly inserted by this migration and still unused, after owner/reviewer approval. No user or Super Admin assignment is created by this seed. |
| Function definitions and execute grants | Fifteen `CREATE OR REPLACE FUNCTION` definitions are replaced; each public RPC's EXECUTE grants are explicitly revoked/re-granted, and the private helper is revoked. | Prior implementations, owners, security settings, search paths, comments, and grants are overwritten. Dropping functions could break application code and dependencies. | Before apply, export exact `pg_get_functiondef`, owner, ACL, `proconfig`, SECURITY DEFINER state and comments for every function. Recovery must restore the prior definitions and privilege state, not drop the functions. |
| Storage buckets | Upserts `network-evidence`, `task-proofs`, `deposit-proofs`, setting them private and changing size/MIME configuration on conflict. | Existing bucket settings are overwritten; buckets may contain objects. Deleting a bucket can destroy or orphan files. | Snapshot bucket rows/settings and object counts/paths. Restore prior metadata only after validation. Never delete buckets or Storage objects as an automatic rollback action. |
| Storage object policies | Six `storage.objects` policies (`al_evidence_*`, `al_proofs_*`, `al_deposit_*`) are dropped if present and recreated. | Prior policy expressions/grants may be lost; restoring incomplete policies can expose private proof/evidence. | Snapshot the exact prior policy definitions, roles, commands and predicates. Recreate the exact prior policy set only after RLS/security review. No public write policy is added by this migration. |
| Deferred check constraints | Validates `gc_text_length`, `g_text_length`, `prv_text_length`, `prv_text_safe`, `pr_title_length`. | Changes validation state of existing constraints; it does not create the constraint definitions here. | Keep validated state unless an independently reviewed recovery requires otherwise. Do not drop the constraints as a rollback shortcut. Confirm source data remains valid. |
| Function comments | Replaces comments for five Admin/task functions, including the Pro approval function. | Previous comments/descriptions are lost. | Capture `pg_description`/comment values and restore only if required by a reviewed recovery. |

## 2. Functions replaced by this migration

The following fifteen function definitions use `CREATE OR REPLACE`; recovery requires the exact pre-migration definitions and privileges for every applicable signature:

1. `private.available_tasks_for(uuid)`
2. `public.search_available_tasks(text, text, text, integer, integer)`
3. `public.get_task_details(uuid)`
4. `public.cancel_task_reservation(uuid)`
5. `public.get_my_campaign_stats(uuid)`
6. `public.admin_dashboard_stats()`
7. `public.admin_list_campaigns(text, text, text, integer, integer)`
8. `public.admin_list_submissions(text, integer, integer)`
9. `public.admin_list_task_reports(text, integer, integer)`
10. `public.admin_resolve_task_report(uuid, public.report_review_status, text)`
11. `public.admin_review_queue_submission(uuid, boolean, text)`
12. `public.admin_list_verification_queue(text, text, integer, integer)`
13. `public.admin_decide_verification(uuid, text, text, boolean, boolean, integer, text)`
14. `public.create_pro_campaign_request(public.pro_campaign_category, text, text, text, text, integer, uuid)`
15. `public.admin_review_pro_campaign_request(uuid, boolean, text)`

A rollback cannot safely replace these with guessed historical implementations. For any future non-production application, capture the exact target baseline before applying. For the already-migrated Production project, a historical rollback requires a verified pre-migration backup/PITR point containing the previous definitions and grants. A current post-migration catalog is not a substitute; A.6.4 did not export or verify such a pre-migration restore point.

## 3. Campaign-charge path — separate financial blocker

`public.admin_review_pro_campaign_request(uuid, boolean, text)` is not a read-only review function. Its approval branch calls:

- `private.apply_wallet_transaction(..., 'campaign_charge', -v_budget, ...)`
- Inserts a row into `public.campaigns` and `public.pro_campaign_details`
- Updates the Pro request to approved
- Creates an advertiser notification and an Admin audit event

A test or rollback drill must not invoke the approval branch. No wallet, balance, campaign-charge, Pro approval or settlement operation was executed during A.6.4. The Production function's presence and authenticated EXECUTE grant require a separate security/financial review before any further rollout or live financial use. A.6.4 did not invoke the function or test its financial branch.

## 4. Required pre-apply evidence

An independent reviewer and project owner must verify all of the following in a separate disposable non-production environment before approval:

1. Exact source and target project identity, with target explicitly non-production and distinct from Production.
2. Fresh encrypted database and Storage backups, checksum manifests, secure key custody and owner-approved retention.
3. Pre-migration schema snapshot covering enum labels, table/column/index/constraint/trigger definitions, RLS state, grants, policy expressions, function bodies/owners/ACL/config/comments, Storage bucket settings and object inventory.
4. Pre-existing `pro_campaigns.review` permission and exact `admin_role_permissions` mapping, so rollback does not remove earlier data.
5. Function dependency inventory and application compatibility review for all fifteen replaced definitions.
6. Separate financial security review of the Pro campaign approval path; keep all wallet/charge operations out of synthetic recovery tests.
7. Independent validation of a forward-recovery path and, where possible, restoration of the captured pre-state only in disposable non-production.
8. Before/after data and ACL/policy comparison, including proof that no Storage object bytes or records were lost.
9. Cleanup evidence and independent reviewer sign-off.

## 5. Recovery strategy by category

- **Forward-only:** enum label additions and any irreversible data transformations. Do not try to delete enum labels using a simplistic down migration.
- **Restore previous state:** replaced function definitions, trigger definitions, grants, policies, Storage bucket metadata and function comments. This requires the captured pre-apply baseline.
- **Conditional cleanup only:** the new Pro request table/column and the five indexes, but only if metadata proves they were introduced by this migration and no pre-existing or post-migration data/dependencies rely on them.
- **Preserve by default:** all Pro request records, campaigns, wallet ledger entries, Storage object bytes, Admin permission rows/links and validated constraints. Never delete user or financial records as a rollback shortcut.

Because there is no paired rollback file in `supabase/rollback`, this matrix does not certify the migration as reversible. An executable rollback or forward-recovery script must be authored and independently reviewed from the verified target baseline; this document is not a substitute.

## 6. Decision

**Phase 19.2 status: ALREADY APPLIED IN PRODUCTION — do not re-run or propagate to Staging/another environment.** No paired rollback file or approved data-aware forward-recovery plan exists; the embedded campaign-charge RPC still requires separate security/financial review.

A.6.4's disposable PostgreSQL 17.12 archive/restore test does not test this migration, its rollback, Supabase Auth or Supabase Storage. Full hosted Supabase restore remains **not restore-verified**. Production remains NO-GO.
