# A.6.4 — Backup, Restore & Recovery Runbook

> Full database, Auth and Storage recovery tooling now lives in [recovery/RUNBOOK.md](recovery/RUNBOOK.md). Prefer it over the PowerShell export described below, which omits migration history.


**Purpose:** controlled recovery planning for AL Task. This document separates local synthetic PostgreSQL verification from a real Supabase recovery operation.

## What the automated drill proves

The A.6.4 CI drill uses a fresh PostgreSQL 17.12 service container. It creates two fixed databases containing synthetic parent/child rows, a foreign key, a check constraint, a row-level-security flag and one read policy. It creates a custom-format `pg_dump`, verifies its SHA-256 checksum, restores the archive into a second disposable database with a single transaction, checks counts/constraints/RLS metadata, then removes both databases and the temporary archive.

This proves the local PostgreSQL dump/archive/restore path works for that synthetic fixture. It does **not** verify Supabase Auth, managed schema behavior, Storage bucket configuration, Storage object bytes, hosted project settings, PITR or a complete Supabase recovery. Overall Supabase backup status remains **not restore-verified**.

## Before any real backup export

The existing `scripts/backup/create-supabase-logical-backup.ps1` exports database roles/schema/data and a separate Auth/Storage review-source file; the Storage helper downloads object bytes and checks SHA-256. The logical backup deliberately separates schema and data. The standard schema dump excludes Supabase-managed `auth` and `storage` schema definitions, but the `--data-only` export includes data in those schemas, including `auth.users` (password hashes, MFA factor secrets and active refresh tokens) and Storage metadata. The separate `auth-storage.sql` output is for reviewing/extracting custom policies and triggers on managed tables; those custom policies/triggers are not restored automatically, and `auth-storage.sql` itself must not be applied wholesale. Storage object bytes are not contained in the database dump and are exported separately through the Storage API helper; bucket configuration is also inventoried in `storage/manifest.json`. These files are plaintext and include sensitive data, including authentication secrets stored in the Auth data dump.

The backup command now requires an explicit `-ProjectRef` (there is no default project), checks that `SUPABASE_URL` is exactly `https://<ProjectRef>.supabase.co`, checks the existing `SUPABASE_PROJECT_REF` if present, requires a protected-session `SUPABASE_SERVICE_ROLE_KEY`, and prompts for the exact text `BACKUP SOURCE <ProjectRef>` before invoking any remote export. The Storage helper independently enforces the URL/reference match, and the combined manifest is written only if the Storage manifest identifies the same project as the database dump.

A responsible project operator must, outside this CI workflow:

1. Confirm the exact source project/environment and obtain the project owner's authorization.
2. Confirm the backup purpose, retention period, secure local destination and approved off-device storage.
3. Restrict file-system access and encrypt the archive before off-site transfer. Keep the encryption key separately; never commit, upload publicly or paste exports/keys into chat.
4. Verify every SQL file and Storage object against its SHA-256 manifest.
5. Arrange a separate supported Auth-record recovery/export path with the project owner; verify restored Auth accounts independently. Do not infer Auth-user coverage from data.sql.
6. Preserve the manifest and record the source project label, date, operator and verification status without recording credentials.

The PowerShell export command is operator-only. A safe command shape is `.\scripts\backup\create-supabase-logical-backup.ps1 -ProjectRef <20-character-project-ref>`. Do not run it from CI or without verifying the source project in the Supabase dashboard. Never share the service-role key in chat or commit it.

## Full Supabase restore drill — separate non-production project only

A full drill requires a separate disposable non-production Supabase project explicitly approved and controlled by the project owner. Do not create a paid project or enable paid resources without owner approval.

Before the Storage restore helper can create a client, the operator must set:

- `SUPABASE_URL=https://<target-ref>.supabase.co`
- `SUPABASE_PROJECT_REF=<target-ref>`
- `AL_TASK_RESTORE_TARGET_CLASS=non-production-disposable`
- `AL_TASK_DISPOSABLE_RESTORE_TARGET_REF=<same-target-ref>`
- `SUPABASE_SERVICE_ROLE_KEY` in a protected local session only

The helper rejects a non-HTTPS or mismatched URL/reference, a missing disposable-target declaration, a source/target reference match, malformed object paths, and any checksum mismatch before connecting. It requires the exact confirmation `RESTORE NON-PRODUCTION DISPOSABLE <target-ref>`; uploads use `upsert: false`, and existing objects are accepted only after their bytes match the source checksum. These are fail-closed operator assertions, not independent proof of project classification; an owner must verify the target project in the dashboard before setting the disposable-target declaration.

1. Verify the source backup manifest and encryption before access.
2. Confirm the target project is disposable, non-production and has a different project reference from the source.
3. Restore database roles/schema/data using the current official Supabase restore procedure. The `data.sql` export includes Auth data such as `auth.users`, password hashes, MFA factors and active refresh tokens, while the managed schema definitions remain service-managed. Review `auth-storage.sql` and extract only reviewed custom policies and triggers needed on managed Auth/Storage tables; do not restore it wholesale.
4. Restore Storage bucket settings and object bytes using the guarded Storage restore helper. The helper checks source/target separation, validates local checksums before connecting and never enables upsert. Review and restore custom Storage policies separately under independent review; object restore does not recreate database policy definitions.
5. Verify schema/table counts, required constraints/indexes, RLS enabled state and policies, grants, Admin roles/assignments, restored Auth records and sessions, Storage bucket metadata/settings, separately restored custom Auth/Storage policies and triggers, and sampled object hashes.
6. Run non-financial application smoke and synthetic tests only. Do not send email, enable Cron, activate workers or invoke wallet/payment/crypto/settlement paths.
7. Record the target label, start/end timestamps, elapsed duration, checks performed, results, discrepancies and cleanup confirmation. Do not record secrets.

**Never use the Production project as a restore target.** Do not copy Production data into the existing Staging environment as part of this drill.

## Phase 19.2 migration — verified environment state (28 December 2026)

A read-only check of the connected Supabase migration ledgers confirms that Production (`al-task`) has **50 applied migrations**, including `20261224164549_phase19_2_db_integrity_restore`. Staging (`al-task-staging`) has **13 recorded migrations** and does **not** include Phase 19.2. The A.6.4 workflow did not run or apply this migration; it only checked the existing hosted migration history. This is ledger evidence of deployment history, not proof that the migration's rollback or a full hosted restore has been verified.

Staging is therefore not schema-equivalent to Production for Phase 19.2 and must not be treated as a Production recovery clone or as evidence that the migration is safely reversible. Do not replay the migration in Production, or propagate it to Staging/another environment, until the object-by-object recovery plan, campaign-charge security review and independent owner/reviewer approval are complete.

No pre-migration Production backup or restore point was exported or verified as part of A.6.4. The live post-migration catalog cannot by itself reconstruct overwritten pre-migration function bodies, trigger definitions, ACLs or policy expressions. Any historical rollback must first establish whether a verified pre-migration backup/PITR restore point exists; do not invent prior definitions or write a generic destructive down migration.

## Known unresolved migration rollback gap

Repository review found no paired rollback file for `supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql`. Although this migration is additive in intent, it creates/reconciles enum values, tables, functions, indexes, grants/policies and Storage bucket/policy configuration. A blanket reverse migration could destroy pre-existing data or objects. No ad hoc rollback has been created or run. A static, non-executable object-by-object inventory is available at `docs/audits/phase19.2-migration-recovery-matrix.md`; it is a reviewer aid, not an approved down migration.

The migration defines `public.admin_review_pro_campaign_request`; its approval branch calls `private.apply_wallet_transaction` with `campaign_charge`. This financial path is excluded from A.6.4 and was not executed. The migration itself was not applied by the A.6.4 workflow.

**Because Phase 19.2 is already recorded as applied in Production, do not re-run it there or propagate it to Staging/another environment** until an object-by-object, data-aware recovery plan is prepared, the campaign-charge code path receives separate security/financial review, and an independent reviewer plus the project owner approve the plan. Do not invent a generic `DROP` script for it.

## Recovery and rollback principles

- Keep database migrations and their reviewed rollback scripts paired.
- Do not improvise a rollback against a live database. A rollback can remove newer objects/data or be irreversible after user writes.
- First capture a fresh, authorized pre-change backup and verify its checksums.
- Prefer a forward corrective migration for additive or data-bearing production changes; require an independent review and owner approval for destructive recovery.
- For Phase 19.2 migration `20261224164549_phase19_2_db_integrity_restore.sql`, which is already present in the Production migration ledger but absent from Staging's ledger, do not re-run or propagate until its missing rollback/recovery plan and embedded `campaign_charge` path have been independently reviewed and approved.
- Use the disposable restore target to prove the recovery sequence before scheduling any production operation.
- Confirm application version, schema compatibility, Auth redirects/secrets, RLS, storage policy and object integrity before any separate release decision.

## Operational values not yet approved

- Recovery Point Objective (RPO): **not established**.
- Recovery Time Objective (RTO): **not established**.
- Backup retention and deletion schedule: **owner approval required**.
- Encryption/key custody and off-site destination: **owner approval required**.
- Independent restore reviewer: **not assigned**.
- Hosted Supabase Auth + database + Storage restore drill: **not performed**.

**Release status:** Production remains NO-GO until the remaining owner-controlled and independent-review gates are cleared.
