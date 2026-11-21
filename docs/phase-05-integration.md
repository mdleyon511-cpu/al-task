# Phase 05 — Integration (do NOT unzip over `C:\al-task`)

Prerequisite: Phase 01–04 are integrated in `C:\al-task`; branch `phase-05-network-account-management` is checked out (you manage Git).

## 1. Dry run (read-only)
1. Unzip the ZIP into a **separate empty folder**, e.g. `C:\al-task-phase05-patch`.
2. `cd C:\al-task-phase05-patch`
3. `node scripts\phase05-integrate.mjs --root C:\al-task`
   It writes nothing. It reports files to create, identical files, the two edits, warnings and **blocking conflicts** (existing different file, missing Phase 02/03/04 prerequisite, route collision on `/worker/accounts`, custom `test` script, missing `allowImportingTsExtensions`, a previous apply).

## 2. Apply (only if the dry run shows no BLOCKING CONFLICTS)
`node scripts\phase05-integrate.mjs --root C:\al-task --apply`
Originals of the two edited files go to `C:\al-task\.phase05-backup\` (never overwritten; if a backup already exists the new one is saved as `<file>.2`). `applied.json` there records every created file with its hash. If a write fails midway, the run rolls itself back.

## 3. Rollback
`node scripts\phase05-integrate.mjs --root C:\al-task --rollback`
Deletes only files this integration created and that are still unchanged; restores the two edited files only if unchanged since; leaves anything you edited and says so. Never touches `.env.local`, `package-lock.json`, dependencies or other files. (Add `--dry-run` to preview.)

## 4. Files
New (the ZIP also contains `SHA256SUMS.txt`, which the integrator does not copy; all listed in `phase-05-file-manifest.md`): `src/lib/networks/**`, `src/components/networks/**`, `src/app/(dashboard)/worker/accounts/**`, tests, docs, migration, rollback, scripts, `public/logos/networks/README.md`.
Modified (2): `src/lib/dashboard/core/nav.ts`, `package.json` (`test` script).
No Phase 01–04 file other than these two is touched. No dependency is added.

## 5. Database (manual, yours)
The script **copies** the migration but never runs it. Review it, apply to a local/staging Supabase first (`supabase db reset` or `supabase migration up`), run `supabase/tests/database/14_*.sql` (needs real pgTAP — see test report) and `supabase/tests/manual/phase05-concurrency.sh`. If a migration newer than `20261117120000` already exists, rename the Phase 05 file and its rollback to a later timestamp. Rollback SQL: `supabase/rollback/20261117120000_phase05_rollback.sql` (drops only the history table and Phase 05 objects, restores Phase 02 function bodies and the column grants; history rows are lost on rollback — export first if needed).
Order: apply to staging → run `supabase test db` (real pgTAP, files 14 and 15) → `psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f supabase/tests/manual/phase05-privileges.sql` (real PostgreSQL, expects 24 PASS) → `PSQL="psql $STAGING_URL" supabase/tests/manual/phase05-concurrency.sh 12` (expects 1 succeeded / 11 refused; it creates and removes its own test rows, use a throw-away database).
**Proposed (NOT applied, owner decision):** `supabase/proposed/20261117130000_PROPOSED_canonical_percent_decoding.sql` (+ `.rollback.sql`, check script `supabase/proposed/tests/run-proposed-check.sh`). It is a Phase 02 function change; read its header, run its dry-run query on staging, and apply only if you accept the effect on existing identifiers. The integrator copies the files but they are not in `supabase/migrations/`, so `supabase db push` never sees them.
**History actor FK:** `network_account_events.actor_id` is `ON DELETE RESTRICT`; a profile that appears as an actor in the history cannot be hard-deleted.
**NOT VALID constraints:** the four `una_*` checks are not validated for existing rows. Run `supabase/tests/manual/phase05-constraints-precheck.sql` (read-only, expects 0 rows) and only then `ALTER TABLE … VALIDATE CONSTRAINT …`.
Do not push to production before staging verification.

## 6. Logos
Add official, unmodified SVGs to `public/logos/networks/<slug>.svg` (list in the README there). Check: `node scripts\phase05-check-logos.mjs`. Missing ones show a neutral placeholder.

## 7. After applying
`npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, then `phase-05-manual-checklist.md`; then commit and push yourself.
