# A.6.4 — Backup, Restore, Rollback & Final Technical Readiness

**Date:** 27 December 2026  
**Status:** Local A.6.4 CI SUCCESS — Phase 19.2 rollback pairing and hosted Supabase restore remain unresolved release blockers  
**Integration:** standalone A.6.4-only branch based directly on `main`; no A.5/A.6 stacked feature commits included  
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

## Migration rollback gap — unresolved release blocker

A repository-wide migration/rollback inventory found no paired rollback file for:

`supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql`

The migration is additive in intent, but it adds/reconciles enum values, tables, functions, indexes, grants/policies and Storage bucket/policy configuration. A generic reverse script that blindly drops these objects could remove objects or data that pre-date this migration. **No ad hoc destructive rollback has been generated or executed.**

The migration also defines `public.admin_review_pro_campaign_request`, which calls `private.apply_wallet_transaction` with the `campaign_charge` transaction type when approval is requested. That function path is explicitly outside A.6.4's non-financial test scope. No campaign approval, wallet mutation, charge, or related financial operation was invoked. The Phase 19.2 migration itself was not applied by this workflow to local, Staging or Production.

**Environment-ledger correction (read-only verification, 28 December 2026):** Production has 50 recorded migrations and includes `20261224164549_phase19_2_db_integrity_restore`; Staging has 13 recorded migrations and does not include it. The A.6.4 workflow did not apply the migration, but it was already applied to Production. Staging is not schema-equivalent for this migration and is not a substitute for a disposable recovery target. No verified pre-migration Production backup/PITR point was established by A.6.4.

Because Production already records the migration as applied, do not re-run it in Production or propagate it to Staging/another environment until the following are completed:
- an object-by-object, data-aware rollback or forward-recovery plan covering the full migration;
- separate review of the embedded campaign-charge path and its permission/transaction boundaries;
- independent technical review and explicit project-owner approval.

An initial, non-executable object-by-object inventory is now documented in `docs/audits/phase19.2-migration-recovery-matrix.md`. It separates enum additions, replaced function definitions and grants, RLS/policy state, trigger/index/table changes, Storage bucket settings, and data that must be preserved. This matrix is a review aid, not an executable down migration or an approved recovery script. The automated PostgreSQL drill proves only the synthetic backup/restore harness; it does **not** prove a rollback for Phase 19.2. **Phase 19.2 status:** recorded as applied in Production; absent from Staging's migration ledger; no paired rollback file; no executable data-aware rollback/forward-recovery plan approved; the A.6.4 synthetic PostgreSQL drill did not test this hosted migration or its rollback.

## Final release gates

- RPO and RTO: not established.
- Backup retention, encryption/key custody and off-site destination: owner approval required.
- Independent restore reviewer and adult operational owner: not assigned in this technical task.
- Legal/privacy, controlled beta consent, independent security review and owner Go/No-Go remain outside this CI automation.
- Existing Draft PRs remain unmerged pending review.
- **Production remains NO-GO.**

## Final CI evidence

**Final code validation:** [branch run #52099939462 — SUCCESS](https://github.com/mdleyon511-cpu/al-task/actions/runs/52099939462) and [Draft PR validation run #52099943765 — SUCCESS](https://github.com/mdleyon511-cpu/al-task/actions/runs/52099943765). Every workflow step passed, including the cleanup step for the ephemeral PostgreSQL service.

| Validation | Result |
|---|---:|
| A.6.4 focused source/recovery tests | 8 passed, 0 failed, 0 skipped |
| Full Node regression | 1,069 total; 995 passed; 0 failed; 74 skipped |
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
- SHA-256: `467b349ce82ba80defd4867b0f7f70cec12bfa5c8244307ccc109080a1613d70`.
- Restored invariants: RLS enabled = true; expected policy count = 1; foreign-key validation = true; synthetic payload rows = 3.
- Cleanup assertion confirmed both fixed disposable databases were absent from `pg_database` and the temporary archive directory had been removed.

### Interpretation

This is evidence for a PostgreSQL 17.12 logical dump/archive/restore cycle using synthetic fixtures in one ephemeral GitHub Actions service. It is not a backup of an AL Task environment and does not verify an actual Supabase restore. No real Supabase credentials, Auth users, database records, Storage objects, production or staging data were read or written.

The existing export manifest therefore remains `created_checksums_verified_restore_not_verified`. Full hosted Supabase Auth + database + Storage recovery is still **not performed** and remains a separate owner-approved, disposable non-production operation. No RPO/RTO, retention, encryption/key custody or off-site destination decision is inferred from CI.

ESLint completed with zero errors and 30 warnings. The regression suites report the skipped tests explicitly above; no skipped test is counted as a pass. The branch and PR validation runs above include the rollback-gap guard test. The report evidence summary is a documentation-only update; its resulting PR head is being revalidated separately. Production remains NO-GO.


## Follow-up hardening — explicit project binding (28 December 2026)

A deeper source review found that the original PowerShell wrapper could rely on a configured default project reference and could inherit a different `SUPABASE_URL` for the Storage export. The database dump used the explicit `--remote` reference while the Storage helper used the URL environment variable; without a strict equality check the two halves of one backup could refer to different projects.

The A.6.4 follow-up hardens this boundary:

- PowerShell now requires an explicit 20-character `-ProjectRef`; there is no embedded default project.
- It requires a protected operator-session service-role key, rejects an existing `SUPABASE_PROJECT_REF` mismatch, validates the exact HTTPS project URL, and requires `BACKUP SOURCE <ProjectRef>` confirmation before remote export.
- The Storage export helper independently verifies HTTPS URL/ref identity. The combined backup manifest is written only when the Storage manifest source reference matches the database dump project.
- The Storage restore helper requires an explicit disposable non-production target declaration and matching target ref, exact URL/ref identity, a nonmatching source ref, checksum validation before client creation, and target-specific confirmation. It remains additive/no-overwrite.
- Incomplete plaintext export output is removed on failure when possible, and the caller's environment is restored after the run.
- Additional source-contract tests cover the project-binding and fail-closed requirements.

These are code-level guardrails, not proof that a target is disposable. An authorized owner must independently verify the target in the Supabase Dashboard before declaring it disposable. No remote backup, Storage export, restore, migration, Staging or Production operation was run during this follow-up.

The new project-binding tests are included in the current PR-head CI validation; previous green runs apply only to the earlier head. Production remains NO-GO.


## Follow-up clarification — Supabase-managed schema definitions versus data exports (28 December 2026)

A previous follow-up interpreted the CLI's exclusion of Supabase-managed schemas as meaning that Auth users were absent from the `--data-only` export. That conclusion was too broad. The current Supabase CLI restore guide shows that the data dump contains user password hashes, MFA factor secrets and active refresh tokens, and the platform restore guide explicitly says the database dump includes data from the `auth` and `storage` schemas, including `auth.users`. The CLI excludes the managed schema definitions, not those data records. The manifest and runbook now state this distinction accurately.

The separate `auth-storage.sql` export remains a review/extraction source for custom policies and triggers on managed tables; these custom policies/triggers are not automatically restored and the file must not be applied wholesale. Storage object bytes remain outside the database dump and are transferred separately. Other project-level settings (Auth providers/API keys, SMTP, Edge Functions, Realtime, domains and related configuration) also need separate recovery/configuration evidence.

No remote export or restore was run during this correction. The CI restore drill remains a synthetic PostgreSQL test only; full hosted project recovery has not been verified.


## Production read-only security recheck — 28 December 2026

This inventory was gathered from the connected Production project's PostgreSQL catalogs and Supabase advisors using read-only queries. No functions were executed and no privileges, policies, Auth settings, or data were changed.

- The Production migration ledger contains 50 applied migrations, through Phase 19.2.
- Supabase Security Advisor currently reports no **critical** findings, but it reports **126** public `SECURITY DEFINER` functions callable by the `authenticated` role and one warning for leaked-password protection being disabled.
- Catalog checks show those 126 functions are not executable by `anon` and all 126 have an empty pinned `search_path`. A source-marker heuristic found recognized Admin guard markers in 75; this heuristic is not a proof of authorization. The remaining callable functions require exact function-by-function review of the current deployed definitions and client call sites.
- Fourteen of the authenticated-callable public definer functions have names matching wallet, withdrawal, deposit, payment, campaign, charge, balance or fund terms. This naming filter does not establish a vulnerability, but it makes separate financial/RPC review mandatory.
- The advisor also reports 28 multiple-permissive-policy performance findings. No policy was rewritten as part of this audit.
- Production Auth leaked-password protection remains disabled. The available Supabase connection does not expose a supported Auth configuration update action, so this has not been changed through an unsafe or guessed API.

**Release interpretation:** successful A.6.4 CI does not clear these live Production security findings. Do not enable public access or live wallet/withdrawal/payment activity until an independent reviewer verifies each callable definer function, the Auth password-protection setting is enabled, and the remaining policy warnings have been dispositioned.
