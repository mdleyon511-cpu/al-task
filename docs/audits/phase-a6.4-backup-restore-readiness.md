# A.6.4 — Backup, Restore, Rollback & Final Technical Readiness

**Date:** 27 December 2026  
**Status:** Implementation and CI validation pending  
**Parent:** A.6.3 Draft PR #92  
**Release tracker:** Issue #72 remains open. Production remains NO-GO.

## Objective

Validate the existing backup/recovery design without touching real Supabase projects, Production data, secrets, Auth accounts or Storage objects. Add a disposable PostgreSQL 17.12 dump/restore drill using synthetic rows, strengthen source-level backup safeguards and consolidate the A.6 technical readiness boundary.

## Automated scope

- Review the existing PowerShell logical export and its separated roles/schema/data/Auth-Storage review-source outputs.
- Review the Storage object exporter for ignored output path, safe object names and SHA-256 checks.
- Review the Storage restore helper for source/target separation, exact non-production confirmation, pre-connect local checksum validation and no-overwrite behavior.
- Run a PostgreSQL 17.12 synthetic logical backup and restore between two fresh local service databases.
- Verify restored row counts, a foreign key, RLS-enabled metadata, policy metadata and synthetic payload rows.
- Verify the two temporary databases and archive are removed after the drill.
- Run npm audit, focused backup/recovery tests, existing regression/helper tests, ESLint, TypeScript, local-fake-Supabase build and production-safety source audit.

## Explicitly excluded

- The CI workflow does not receive `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ACCESS_TOKEN`, `CRON_SECRET` or SMTP credentials.
- No Supabase CLI remote dump, real Auth/Storage export, Storage upload/download, email, Cron, background worker, migration, seed, deployment or hosted database operation is invoked.
- No wallet, balance, deposit, withdrawal, campaign charge, reward settlement, crypto or real-money activity is tested.
- No actual backup archive containing user data is created or attached to this repository.

## Verification boundary

The synthetic PostgreSQL drill is a local archive/restore test only. It does not validate managed Supabase Auth data, Storage object bytes, hosted configuration, off-site encryption, PITR or a complete Supabase recovery. The full Supabase backup status remains **not restore-verified**. The existing export scripts describe their manifest as `created_checksums_verified_restore_not_verified`; that status must not be changed based on this local drill.

A complete Supabase restore remains outstanding until an authorized owner arranges a separate disposable non-production Supabase project, securely restores and verifies database + Auth + Storage, and records the drill outcome. Production must never be used as the restore target.

## Final release gates

- RPO and RTO: not established.
- Backup retention, encryption/key custody and off-site destination: owner approval required.
- Independent restore reviewer and adult operational owner: not assigned in this technical task.
- Legal/privacy, controlled beta consent, independent security review and owner Go/No-Go remain outside this CI automation.
- Existing Draft PRs remain unmerged pending review.
- **Production remains NO-GO.**

## CI evidence

This section will be updated after the exact branch and PR workflow runs finish. Test counts, restore checks and any lint warnings/skipped tests will be reported without overstating local results as hosted recovery evidence.
