# Phase 06 — integration, database and rollback guide (Windows 10)

> Work on a **new Git branch** and a **staging** Supabase project first. Production is touched only by you, last, after the checklist at the end.

## 1. Unpack and dry-run
```cmd
cd C:\
mkdir al-task-phase06-pkg
tar -xf "%USERPROFILE%\Downloads\al-task-phase06-final.zip" -C C:\al-task-phase06-pkg
cd C:\al-task
git status
git checkout -b phase-06-tasks-and-campaigns
node C:\al-task-phase06-pkg\scripts\phase06-integrate.mjs --root C:\al-task
```
The default run is a **dry run**: it only prints what it would create / replace / skip and any conflicts. It never reads `.env*`, runs SQL, runs git or deploys.

## 2. Apply (only if the dry run shows 0 conflicts)
```cmd
node C:\al-task-phase06-pkg\scripts\phase06-integrate.mjs --root C:\al-task --apply
```
A backup of every replaced file and a `rollback.json` go to `C:\al-task\.phase06-backup\<time>\` (add `.phase06-backup/` to `.gitignore`). Running `--apply` a second time is safe: identical files are skipped. If a file you changed yourself is in the way, the script stops with a CONFLICT and writes nothing: merge that file by hand.

Undo: `node C:\al-task-phase06-pkg\scripts\phase06-integrate.mjs --root C:\al-task --rollback` (restores originals, removes files it created, never deletes a file you edited afterwards).

## 3. Install, check, commit
```cmd
cd C:\al-task
npm install
npm install tesseract.js        (optional: automatic OCR hint)
npm test
npm run lint
npm run typecheck
npm run build
npm run test:integration-helper   (run from the unpacked package folder: see note)
git add -A
git commit -m "Phase 06: tasks, campaigns, wallet, pro, admin, verification"
```
Note: the integration-helper tests need the package folder; run them there: `cd C:\al-task-phase06-pkg` then `node --test tests/integration-helper/*.test.mjs`.
Add the variables of `env.phase06.example` to your own `.env.local` (never commit it).

## 4. Database (manual, in this order — never on Production first)
1. **Precheck (read-only)**: run `supabase/prechecks/phase06-precheck.sql` in the SQL editor of the target project. Fix anything it reports.
2. Back up the project (Dashboard → Database → Backups).
3. Apply the three migrations in file-name order on **staging**; run the manual checklist; then on Production.
4. Seeds: `supabase/seed/phase06_required_services_seed.sql` (idempotent, never overwrites Admin edits). The optional services seed is a **proposal** (disabled rows) — read it first.
5. Admin: follow `docs/phase-06-admin-guide.md`.
6. Optional later: `supabase/proposed/20261124130000_PROPOSED_validate_phase05_constraints.sql` after the precheck shows 0 violations.

## 5. Database rollback
`supabase/rollback/20261124120100_…_rollback.sql`, then `…120000_phase06_rollback.sql` (the storage migration only adds buckets/policies; remove them in the Dashboard if needed). Rollback was tested on a scratch DB (rollback → re-migrate → tests). Rolling back drops Phase 06 tables: export any data you want first. Never run it on Production without a backup.

## 6. Production deployment checklist
- [ ] Staging passed `docs/phase-06-manual-checklist.md`
- [ ] Backup taken; precheck clean
- [ ] `SUPABASE_SERVICE_ROLE_KEY` set only in the server environment (not `NEXT_PUBLIC_*`)
- [ ] Migrations applied in order; seed run; no Admin exists until YOU provision one
- [ ] Payment methods: Admin entered real addresses and enabled only what you will actually monitor
- [ ] `npm run lint`, `typecheck`, `build` green
- [ ] Existing 20 networks and the Pending Instagram account still present after migration
