# Phase 09 — integration (Windows CMD)

The package is a patch. It never commits, pushes, tags, deploys or touches a database by itself. Run every command from CMD; replace `C:\al-task` with your project path if different.

## 0. Before you start

* Phase 08 must already be integrated (commit `fce4ad6`, tag `phase-08-complete` in your repo). The integrator refuses to continue if the Phase 08 migration, notification core or `scripts\phase08-integrate.mjs` are missing.
* Work on a new branch of your own, for example `git switch -c phase-09-guides-rules` (your decision; the package does not run Git).

## 1. Unpack and check the package

1. Unzip `AL-Task-Phase-09-Guides-Knowledge-Base-Rules-Center-FINAL.zip` into a **separate** folder, e.g. `C:\al-task-phase09`.
2. `cd C:\al-task-phase09`
3. `node --test tests\integration-helper\phase09-package-contents.test.mjs` — every file matches the manifest, no secrets/env files/backups are inside.

## 2. Dry run, then apply

```
node scripts\phase09-integrate.mjs --root C:\al-task
node scripts\phase09-integrate.mjs --root C:\al-task --apply
```

* The dry run writes nothing. It lists each file as `create`, `skip`, `replace` or `CONFLICT`. Any conflict stops the apply and nothing is written.
* A modified file is replaced only if your copy still equals the Phase 08 original recorded in `phase09-manifest.json` (line endings are ignored for the comparison). If you changed that file yourself, you get a CONFLICT and merge by hand.
* Originals are backed up to `C:\al-task\.phase09-backup\<timestamp>\` first. Existing files keep their CRLF line endings.
* `package.json`: only `scripts.test` is changed, and only if it still has the Phase 08 value.
* Undo: `node scripts\phase09-integrate.mjs --root C:\al-task --rollback` restores the files from the newest apply (it does not touch your database). A second `--apply` with nothing left to do creates no backup, so `--rollback` still refers to your real apply.
* There is no force option.

Files changed in your project that already existed in Phase 08: `src/lib/admin/core/sections.ts`, `src/lib/admin/core/actions.ts`, `src/lib/dashboard/core/nav.ts`, `src/app/(protected)/account/page.tsx`, `tests/notifications/security.test.mjs`, `tests/phase06/pages-contract.test.mjs`, and the `test` script in `package.json`. See `docs/phase-09-file-manifest.md` for the reason for each.

## 3. Database

Follow `docs/phase-09-migration-guide.md`. Do it on a scratch/branch database first.

## 4. Tests and build (in your project)

```
npm.cmd test
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
```

These four were **not run** while the package was built (the build environment had no `node_modules` and no network). Run them yourself; the report states exactly what was and was not executed.

## 5. After applying the migration

1. Sign in as an admin that holds `guides.manage` / `rules.manage`. Those roles automatically receive the nine new permissions. Nobody else does, and no Super Admin is created.
2. Optionally run `supabase\seed\phase09_initial_content.sql` (owner-run, idempotent) and review every guide before it is shown to users — see the admin guide.
3. Work through `docs/phase-09-manual-checklist.md`.
