# A.6.4 — Backup, Restore & Recovery Runbook

**Purpose:** controlled recovery planning for AL Task. This document separates local synthetic PostgreSQL verification from a real Supabase recovery operation.

## What the automated drill proves

The A.6.4 CI drill uses a fresh PostgreSQL 17.12 service container. It creates two fixed databases containing synthetic parent/child rows, a foreign key, a check constraint, a row-level-security flag and one read policy. It creates a custom-format `pg_dump`, verifies its SHA-256 checksum, restores the archive into a second disposable database with a single transaction, checks counts/constraints/RLS metadata, then removes both databases and the temporary archive.

This proves the local PostgreSQL dump/archive/restore path works for that synthetic fixture. It does **not** verify Supabase Auth, managed schema behavior, Storage bucket configuration, Storage object bytes, hosted project settings, PITR or a complete Supabase recovery. Overall Supabase backup status remains **not restore-verified**.

## Before any real backup export

The existing `scripts/backup/create-supabase-logical-backup.ps1` can export database roles/schema/data and an Auth/Storage review-source file; the Storage helper downloads object bytes and checks SHA-256. These exports are plaintext and include sensitive database/Auth data.

A responsible project operator must, outside this CI workflow:

1. Confirm the exact source project/environment and obtain the project owner's authorization.
2. Confirm the backup purpose, retention period, secure local destination and approved off-device storage.
3. Restrict file-system access and encrypt the archive before off-site transfer. Keep the encryption key separately; never commit, upload publicly or paste exports/keys into chat.
4. Verify every SQL file and Storage object against its SHA-256 manifest.
5. Preserve the manifest and record the source project label, date, operator and verification status without recording credentials.

The current PowerShell export script has a configured project reference. Treat it as an operator-only export command; do not run it from CI or without verifying the source project in the Supabase dashboard.

## Full Supabase restore drill — separate non-production project only

A full drill requires a separate disposable non-production Supabase project explicitly approved and controlled by the project owner. Do not create a paid project or enable paid resources without owner approval.

1. Verify the source backup manifest and encryption before access.
2. Confirm the target project is disposable, non-production and has a different project reference from the source.
3. Restore database roles/schema/data using the current official Supabase restore procedure. Review `auth-storage.sql` for selective custom policy/trigger extraction; never restore that managed Auth/Storage schema source wholesale.
4. Restore Storage bucket settings and object bytes using the existing guarded Storage restore helper. It checks source/target separation, asks for the exact non-production confirmation, validates local checksums before connecting and never enables upsert.
5. Verify schema/table counts, required constraints/indexes, RLS enabled state and policies, grants, Admin roles/assignments, Auth records, Storage bucket visibility/settings and sampled object hashes.
6. Run non-financial application smoke and synthetic tests only. Do not send email, enable Cron, activate workers or invoke wallet/payment/crypto/settlement paths.
7. Record the target label, start/end timestamps, elapsed duration, checks performed, results, discrepancies and cleanup confirmation. Do not record secrets.

**Never use the Production project as a restore target.** Do not copy Production data into the existing Staging environment as part of this drill.

## Known unresolved migration rollback gap

Repository review found no paired rollback file for `supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql`. Although this migration is additive in intent, it creates/reconciles enum values, tables, functions, indexes, grants/policies and Storage bucket/policy configuration. A blanket reverse migration could destroy pre-existing data or objects. No ad hoc rollback has been created or run. A static, non-executable object-by-object inventory is available at `docs/audits/phase19.2-migration-recovery-matrix.md`; it is a reviewer aid, not an approved down migration.

The migration defines `public.admin_review_pro_campaign_request`; its approval branch calls `private.apply_wallet_transaction` with `campaign_charge`. This financial path is excluded from A.6.4 and was not executed. The migration itself was not applied by the A.6.4 workflow.

**Do not apply this Phase 19.2 migration in any environment** until an object-by-object, data-aware rollback or forward-recovery plan is prepared, the campaign-charge code path receives separate security/financial review, and an independent reviewer plus the project owner approve the plan. Do not invent a generic `DROP` script for it.

## Recovery and rollback principles

- Keep database migrations and their reviewed rollback scripts paired.
- Do not improvise a rollback against a live database. A rollback can remove newer objects/data or be irreversible after user writes.
- First capture a fresh, authorized pre-change backup and verify its checksums.
- Prefer a forward corrective migration for additive or data-bearing production changes; require an independent review and owner approval for destructive recovery.
- For Phase 19.2 migration `20261224164549_phase19_2_db_integrity_restore.sql`, do not apply until its missing rollback/recovery plan and embedded `campaign_charge` path have been independently reviewed and approved.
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
