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

At implementation time (23 December 2026), the Supabase organization for this project reported the **Free** plan. Supabase's current documentation says Free projects do not receive automatic daily database backups; automatic daily backups are offered on Pro, Team and Enterprise plans. Free projects should create regular CLI exports and keep off-site copies.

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

The script creates `backups/<project-ref>-<timestamp>/roles.sql`, `schema.sql`, `data.sql` and a SHA-256 `manifest.json`. The `backups/` directory is git-ignored. **The three SQL files are written in plaintext; this script does not encrypt them.** They contain production data, so restrict access to the local folder and encrypt the files before copying them to off-site storage. Keep the encryption key separately. Do not upload production dumps to a public repository or share them in chat.

The script records `created_not_restore_verified`. File existence and SHA-256 hashes verify the exports have not changed since the manifest was written; they do **not** prove that the database can be restored.

### Important scope limits

Supabase CLI `db dump` excludes Supabase-managed schemas including `auth` and `storage`, as well as extension-managed schemas. Its default schema dump excludes data and custom roles, which is why the script creates separate role and data exports. This logical export does **not** copy Storage bucket objects. Auth users and Storage files require their own separately protected export process. Supabase also states that platform database backups do not include Storage objects.

This project has not completed a full Auth + database + Storage recovery drill. Do not label the backup verified until:
- all three logical export files pass hash checks;
- Auth users and Storage objects are separately preserved;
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

- Node contract tests cover the monitor, permission fences, safe fields and backup script safeguards.
- A pgTAP suite covers function grants, execution mode, RLS and permission assignment. Hosted pgTAP was previously unavailable, so this suite is not claimed as a live execution.
- The live migration and read-only SQL checks are distinct from a real restore drill.
- Deploying this phase does not create a backup. Run the export script and complete a separate restore drill before treating backup readiness as verified.
