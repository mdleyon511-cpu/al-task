# Phase 19.2 — Database Integrity, Migration & Backup/Restore

**Implementation status:** merged to `main` in PR #57 and applied to the production Supabase project on 24 December 2026. GitHub validation passed; live RPC, permission, RLS, bucket, constraint and integrity checks passed. The migration ledger version is `20261224164549`. A full non-production database restore drill has not been performed.

## Why this is a targeted repair

The live migration ledger has no records for the historical Phase 05 network-account migration or the three Phase 06 migration files. The live schema is not an empty Phase 05/06 database: later Phase 07–17 migrations and data are already present, several Phase 06 functions have been replaced by newer implementations, and Phase 10 moved verification evidence to append-only evidence/attempt tables.

For that reason this phase does **not** replay or mark the four old migration versions as applied. It adds one new reconciliation migration:

- \`supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql\`

The migration is written to be replay-safe where earlier Phase 06 files may have created the same objects on a clean database. It does not drop business tables, rewrite historical migration records, delete application rows or change user/Admin assignments.

## Restored application contracts

The migration restores or reconciles the database contracts used by the current application:

- Worker task list/detail/cancel: \`search_available_tasks\`, \`private.available_tasks_for\`, \`get_task_details\`, \`cancel_task_reservation\`.
- Advertiser campaign statistics: \`get_my_campaign_stats\`.
- Admin dashboard and queue/list actions: \`admin_dashboard_stats\`, \`admin_list_campaigns\`, \`admin_list_submissions\`, \`admin_list_task_reports\`, \`admin_list_verification_queue\`, \`admin_review_queue_submission\`, \`admin_resolve_task_report\`.
- Verification Admin forms: \`admin_decide_verification\` is a compatibility adapter over the current Phase 10 evidence records and \`admin_review_verification\`. Approval still depends on the database-generated \`meets_requirements\` result. No old screenshot table is reintroduced.
- Pro campaigns: \`pro_campaign_requests\`, \`create_pro_campaign_request\` and \`admin_review_pro_campaign_request\`. The UI's \`total_price\` is a generated database column based on the fixed $0.05-per-account rate; it is not accepted from the browser. The historical \`pro_campaigns.review\` permission is granted to the existing Super Admin and Moderator roles only.

All privileged RPCs pin an empty \`search_path\`, revoke execution from PUBLIC/anon, grant only the required authenticated entry points, and re-check the corresponding permission or owner in the database. Worker search does not return target URLs; the task-detail RPC only reveals the target after an active reservation.

## Storage buckets

The live application upload adapter references these three Phase 06 buckets, which were absent from the live project:

- \`network-evidence\`
- \`task-proofs\`
- \`deposit-proofs\`

The migration restores them as private buckets with a 5 MiB limit and PNG/JPEG/WebP MIME allow-list. It installs only read policies for the owner folder and the relevant Admin permission. It does not create browser-side upload, update or delete policies. Existing Phase 10/11 buckets are left unchanged.

## Integrity findings and constraint validation

The live read-only baseline checks found zero mismatches for:

- submissions without a reservation;
- reservation/submission campaign or worker mismatches;
- expired reservations still marked active;
- campaign submitted counters compared with submission rows; and
- profiles without an application role.

Five Phase 09 content constraints were still marked NOT VALID. A read-only scan found zero rows violating any of the five constraints; the new migration validates those constraints rather than dropping or replacing them. The precheck script is:

\`supabase/prechecks/phase19_2_database_integrity_precheck.sql\`

It is read-only and can be run before/after migration to compare drift and object presence.

## Backup and restore

The PowerShell logical export is expanded to write:

- \`roles.sql\` — custom roles;
- \`schema.sql\` — database schema;
- \`data.sql\` — database data, including Auth user/session/MFA records as described in Supabase's current platform restore guide;
- \`auth-storage.sql\` — a source export for reviewing custom policies/triggers only. **Do not restore this file wholesale** because Supabase manages the Auth and Storage schemas;
- \`storage/manifest.json\` and \`storage/files/...\` — bucket settings plus downloaded Storage object bytes, with a SHA-256 checksum for each object.

Storage export/restore helpers:

- \`scripts/backup/create-supabase-storage-backup.mjs\`
- \`scripts/backup/restore-supabase-storage-backup.mjs\`

The restore helper verifies the local backup hashes before connecting, refuses to restore into the same project reference, asks for the exact non-production target confirmation, never enables upsert, and re-downloads restored objects to verify their hashes. Existing objects are accepted only when their bytes match; different existing content is not overwritten.

### Windows PowerShell export

Set the project URL/reference and service-role key in the local PowerShell session. Do not paste the key into chat, source files or GitHub:

\`\`\`powershell
$env:SUPABASE_URL = "https://wcflyotjvxekzfwgrzmr.supabase.co"
$env:SUPABASE_PROJECT_REF = "wcflyotjvxekzfwgrzmr"
$env:SUPABASE_SERVICE_ROLE_KEY = "<your server-only service-role key>"

.\scripts\backup\create-supabase-logical-backup.ps1

Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY
Remove-Item Env:SUPABASE_URL
Remove-Item Env:SUPABASE_PROJECT_REF
\`\`\`

The Supabase CLI must be installed with \`npm ci\` and authenticated. The export files are plaintext and contain sensitive production data. Restrict local access and encrypt the backup before copying it off-device. A SHA-256 manifest proves file integrity after export; it does not prove the database can be restored.

### Storage restore to a separate, disposable target

Set the target project's URL, reference and server-only service key in a separate PowerShell session, then provide the Storage manifest path:

\`\`\`powershell
$env:SUPABASE_URL = "https://<non-production-project-ref>.supabase.co"
$env:SUPABASE_PROJECT_REF = "<non-production-project-ref>"
$env:SUPABASE_SERVICE_ROLE_KEY = "<target server-only service-role key>"

node scripts/backup/restore-supabase-storage-backup.mjs "backups\<source-backup>\storage\manifest.json"
\`\`\`

The script requires typing \`RESTORE NON-PRODUCTION <target-project-ref>\`. Never point this helper or a SQL restore at the live production project. A database restore must be planned separately using the [official Supabase backup and restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore); custom Auth/Storage policies and triggers need review and selective extraction from \`auth-storage.sql\`.

## Plan limitation and verification boundary

The Supabase organization was read as Free tier during this phase. Free projects do not have the same scheduled daily database backup coverage as Pro/Team/Enterprise projects, so retain a regular encrypted off-site logical + Storage export.

This work adds export and guarded restore tooling; it does **not** claim a full restore drill. No disposable Supabase project was created and no new paid project/branch was provisioned. The production project's data was not exported to this agent's filesystem, and no service-role key was requested or copied. Backup readiness remains "not restore verified" until a separate non-production restore confirms schema, Auth records, row counts, grants, RLS and Storage object availability.
