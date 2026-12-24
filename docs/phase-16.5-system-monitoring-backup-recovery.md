# Phase 16.5 — System Monitoring, Backup Verification & Recovery

**Status:** monitoring and guarded recovery are implemented. A backup restore drill has **not** been performed, so backup verification remains open.

## What changed

- Adds the Super Admin-only **Background Jobs & Recovery** section at `/admin/background-jobs`.
- The monitoring RPC returns per-job pending/running/failed/dead-letter counts, queue lag, active/expired leases, 24-hour attempt outcomes and recent safe error codes.
- The response excludes job payload JSON, lease tokens, worker IDs, file object paths and user data.
- Existing background-job retries remain guarded by the existing `background_jobs.retry` permission, require an 8–500 character reason and are limited to three manual retries.
- Failed temporary-file cleanup items can also be retried through a separate permission-checked and audited RPC, with the same three-retry ceiling.
- The worker endpoint remains protected by `CRON_SECRET`. The dashboard does not run jobs and does not expose the secret.

## Live scheduling caveat

An enabled job definition does not cause a worker to run by itself. The protected endpoint `/api/cron/background-jobs` must be invoked by a trusted scheduler or operator. External scheduler configuration is not part of this migration. Until one is configured, due work stays queued and queue lag grows. Do not expose the endpoint or put `CRON_SECRET` in a browser variable.

## Backup position on this project

At the 24 December 2026 review, the Supabase organization for this project reported the **Free** plan. Supabase's current documentation says Free projects do not receive automatic daily database backups; automatic daily backups are offered on Pro, Team and Enterprise plans. Free projects should create regular CLI exports and keep off-site copies.

References:
- [Supabase: Free plan backups](https://supabase.com/kb/faqs/platform/free-plan-backups)
- [Supabase: Database Backups](https://supabase.com/docs/guides/platform/backups)
- [Supabase CLI: `db dump`](https://supabase.com/docs/reference/cli/supabase-config#supabase-db-dump)

### Create a local logical export (Windows PowerShell)

1. Open PowerShell in the AL Task project root.
2. Ensure dependencies are installed with `npm ci` and the Supabase CLI is authenticated. The CLI may prompt for the database password.
3. Run:

   ```powershell
   .\scripts\backup\create-supabase-logical-backup.ps1
   ```

   Or specify a different project reference:

   ```powershell
   .\scripts\backup\create-supabase-logical-backup.ps1 -ProjectRef "your-project-ref"
   ```

The Phase 19.2 script creates `roles.sql`, `schema.sql`, `data.sql`, `auth-storage.sql`, `storage/manifest.json` and the downloaded Storage object files under `storage/files/`. The `backups/` directory is git-ignored. **All exports are written in plaintext; the scripts do not encrypt them.** They contain production data, so restrict access to the local folder and encrypt the files before copying them to off-site storage. Keep the encryption key separately. Do not upload production dumps to a public repository or share them in chat.

The Phase 19.2 manifest records `created_checksums_verified_restore_not_verified`. It stores SHA-256 hashes for the SQL exports and each Storage object. These hashes verify local export integrity; they do **not** prove that the database can be restored.

### Important scope limits

Supabase CLI schema exports exclude the managed Auth and Storage schema definitions and extension-managed schemas. The separate data export includes Auth user/session/MFA records as described in Supabase's current [platform restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore); do not confuse the excluded schema definitions with the data rows. `auth-storage.sql` is a review source for custom policies and triggers only—never restore it wholesale. The database export includes Storage metadata, but not Storage file bytes. Phase 19.2 therefore exports Storage bucket settings and object bytes separately, with a SHA-256 hash for every file.

This project has not completed a full Auth + database + Storage recovery drill. Do not label the backup verified until:
- all database export files pass hash checks;
- Auth user/session/MFA data is accounted for in `data.sql` and reviewed during restore;
- Storage object bytes and their per-object checksums are separately preserved;
- the exports are restored into a disposable, separate Supabase project;
- schema, row counts, RLS, grants, role assignments, Auth records and Storage object availability are checked; and
- the drill date, target project, duration and outcome are recorded without credentials.

Never test restore against the live production project. A database restore is not a substitute for an off-site copy of Storage objects, and a CLI database export is not a full point-in-time recovery plan.

## Recovery playbook

1. Open `/admin/background-jobs` with the authorised Super Admin account.
2. Check the failing job key, status, opaque error code, attempt count, enabled state and queue age.
3. Confirm the underlying cause is fixed before retrying.
4. Use **Retry with an audit reason** only for a failed item that is still enabled. The database re-checks permission, current state and retry ceiling, then records the reason in the Admin activity log.
5. For expired worker leases, allow the existing bounded lease-recovery path to run on the next worker invocation. Do not manually edit lease tokens or job rows.
6. Re-open the monitoring view after the trusted worker has processed the queue and confirm the outcome.

The UI intentionally has no delete, force-complete, payload-edit or lease-edit controls.

## Verification boundaries

- Node contract tests cover the monitor, permission fences, safe fields and Phase 19.2 backup/restore safeguards.
- A pgTAP suite covers function grants, execution mode, RLS and permission assignment. Hosted pgTAP was previously unavailable, so this suite is not claimed as a live execution.
- The live migration and read-only SQL checks are distinct from a real restore drill.
- Committing the export scripts does not create a backup. Run the combined export in a secured local environment and complete a separate non-production restore drill before treating backup readiness as verified.
