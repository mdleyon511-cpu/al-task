# AL Task disaster recovery runbook

Status of each item: [STATUS.md](STATUS.md). No hosted backup or restore has been performed yet.

## Rules
- Production (`wcflyotjvxekzfwgrzmr`) is never a restore target. `restore.mjs` refuses it.
- Never paste passwords, keys or the age private key into chat, issues, logs or Git.
- A backup counts only after it has been restored and verified.
- Creating a paid project or add-on needs the owner's explicit approval.

## What a bundle contains

| Included | Not included (handle by hand) |
|---|---|
| Roles, schema, data (public, private, Auth, Storage buckets) | Auth settings, SMTP, OAuth providers, redirect URLs (see inventory) |
| Password hashes, identities, MFA rows, sessions | JWT signing keys, API keys |
| Migration history | Edge Function secrets, project settings, custom domains |
| Custom triggers and policies on `auth` / `storage` | Vault secrets, cron jobs (backup stops if any exist) |
| Storage object bytes, SHA-256, owner | Object ids, timestamps, user metadata |

The bundle is age-encrypted. It still contains credentials material, so treat the private key and the file as Production access. PostgreSQL diagnostics and Storage object paths are suppressed from CI error messages to avoid leaking user-controlled values into logs.

Before creating a bundle, the backup checks every allow-listed AL Task Storage reference against `storage.objects`. Covered sources are profile avatars, legacy network-verification screenshots/evidence, Phase 06 verification screenshot metadata, task proof screenshots, deposit proof screenshots, support attachments, account-appeal evidence, and active temporary-file cleanup references. The backup stops if any source table/column is unavailable or a referenced object is missing. Restore repeats the audit after upload and includes the source/count-only result in its verification report.

## Production migration drift is a separate gate

Before any future Production schema reconciliation, review [Phase 05/06 Production schema reconciliation](PHASE05-06-PRODUCTION-RECONCILIATION.md) and its SELECT-only precheck at `supabase/prechecks/phase05_06_reconciliation_precheck.sql`. Do not replay the historical Phase 05/06 migrations as a batch or repair the ledger just because their versions are absent.

## One-time setup (owner)
1. On a trusted computer: `age-keygen -o al-task-recovery.key`. Keep two offline copies. Only the `age1...` public line goes to GitHub. Losing the key makes every backup unreadable.
2. Create a **private** GitHub repository. Copy `private-backup-workflow.yml` to `.github/workflows/backup.yml`.
3. In that repository set the secrets and variables named at the top of the file.
4. Turn on GitHub notifications for failed workflow runs.

## Take a backup
1. Pick a quiet time. Turn on maintenance mode. The backup fails on purpose if data changes while it runs, including a user signing in.
2. Run the workflow manually.
3. Save `bundle_sha256` from the run summary somewhere separate from the artifact.
4. Turn maintenance mode off.

Artifacts expire after 35 days. Keep a second encrypted copy outside GitHub.

## Restore (disposable target only)
Needs: Linux or WSL with Node 22, PostgreSQL 17 client, age. Use a single-user machine.

1. Create a **new, blank** project (owner approval; same region, PostgreSQL 17). Do not use Staging: it is not blank and its history differs.
2. Check the project ref twice in the dashboard.
3. Set in a protected shell, without saving to history: `TARGET_DB_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (all of the target), `AL_TASK_DISPOSABLE_RESTORE_TARGET_REF`. Optional: `AL_TASK_DB_SSLROOTCERT` (Supabase CA file, enables `verify-full`).
4. `npm ci`, then:
   `node scripts/recovery/restore.mjs --ref <target> --bundle <file.tar.age> --identity <key file> --report report.json --sha256 <saved value>`
5. Success means `Restore VERIFIED` and `"passed": true`. Anything else is a failed restore.
6. Keep email, cron, workers and payment features off on the target.
7. Smoke test with non-financial actions: sign in, open a profile, open a private attachment, confirm another user cannot.
8. Record start, end, result. That gives the first real RTO; data age at incident time gives RPO.
9. Delete the target and the decrypted material when done.

## Replacing Production after a real incident
Owner decision. In addition to the restore: re-enter Auth settings from the inventory, set new API keys and URL in Vercel, update redirect URLs and SMTP, and delete all rows from `auth.sessions` and `auth.refresh_tokens` so everyone signs in again.

## Troubleshooting

| Message | Action |
|---|---|
| `Data changed while the backup ran` | Stop writes and jobs, retry. |
| `Vault secrets or cron jobs exist` | Extend the tooling before relying on backups. |
| `Database URL does not belong to the declared project ref` | Use the session pooler or direct URL of that project. |
| Connection fails from GitHub | Use the session pooler (IPv4), port 5432. |
| `Bundle does not match the audit record` | Wrong or altered file. Do not restore it. |
| `target is not blank` | Recreate the target. A partly restored target cannot be resumed. |
| `Restore FAILED` with a diff | Keep the report. Do not use the target as a replacement. |

## Security checklist
- [ ] Backup repository is private; access limited to owner and named operators; 2FA on GitHub and Supabase
- [ ] age private key offline, never in GitHub
- [ ] Database password and service key rotated if ever exposed
- [ ] `bundle_sha256` stored apart from the bundle
- [ ] Restore target ref differs from source and is disposable
- [ ] Decrypted files and test project removed after the drill
- [ ] Restore repeated at least quarterly and after schema changes

## Known limits
- Dumps are sequential, not one snapshot. Changes are detected by comparing state before and after, so writes must be paused.
- The Supabase CLI receives the database URL as a command argument; run on an ephemeral runner or single-user host.
- The Storage reference audit is allow-listed, not automatic schema discovery. If a migration adds a new Storage path column or the application stores paths in a new JSON/custom field, add it to `supabase/recovery/storage-references.sql` and the synthetic guard test before relying on backups.
- The weekly synthetic drill reports Production schema drift but does not fail on it, and compares with a committed snapshot (`supabase/recovery/production-fingerprint.tsv`, 2026-12-30/31).
