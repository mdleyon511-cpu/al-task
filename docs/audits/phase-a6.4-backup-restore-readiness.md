# A.6.4 — Backup, Restore, Rollback & Final Technical Readiness

**Date:** 27 December 2026  
**Status:** CI SUCCESS — synthetic PostgreSQL restore and automated readiness checks passed  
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

## Final CI evidence

**Final branch run:** [GitHub Actions #52099275342 — SUCCESS](https://github.com/mdleyon511-cpu/al-task/actions/runs/52099275342). Every workflow step completed successfully, including the cleanup step for the ephemeral PostgreSQL service.

| Validation | Result |
|---|---:|
| A.6.4 focused source/recovery tests | 7 passed, 0 failed, 0 skipped |
| Full Node regression | 1,068 total; 994 passed; 0 failed; 74 skipped |
| Integration-helper regression | 211 total; 172 passed; 0 failed; 39 skipped |
| npm audit | 0 vulnerabilities |
| ESLint | 0 errors; 30 warnings |
| TypeScript | Passed |
| Production build with local fake Supabase values | Passed |
| Production release-safety source audit | Passed |
| PostgreSQL 17.12 synthetic backup/restore | Passed |
| Disposable resource cleanup verification | Passed |

### Synthetic PostgreSQL archive and restore evidence

- Source database rows: 2 parent / 3 child.
- Restored database rows: 2 parent / 3 child.
- Archive format: PostgreSQL custom-format logical dump; size 4,107 bytes.
- SHA-256: `ccedc83293bd5d4d4f1e2b0f75b71e46b78f38fba3c84bdb1c20828f86980852`.
- Restored invariants: RLS enabled = true; expected policy count = 1; foreign-key validation = true; synthetic payload rows = 3.
- Cleanup assertion confirmed both fixed disposable databases were absent from `pg_database` and the temporary archive directory had been removed.

### Interpretation

This is evidence for a PostgreSQL 17.12 logical dump/archive/restore cycle using synthetic fixtures in one ephemeral GitHub Actions service. It is not a backup of an AL Task environment and does not verify an actual Supabase restore. No real Supabase credentials, Auth users, database records, Storage objects, production or staging data were read or written.

The existing export manifest therefore remains `created_checksums_verified_restore_not_verified`. Full hosted Supabase Auth + database + Storage recovery is still **not performed** and remains a separate owner-approved, disposable non-production operation. No RPO/RTO, retention, encryption/key custody or off-site destination decision is inferred from CI.

ESLint completed with zero errors and 30 warnings. The regression suites report the skipped tests explicitly above; no skipped test is counted as a pass. Production remains NO-GO.
