# Phase 08 — integration guide (Windows, CMD)

Prerequisite: Phase 07 installed (reported commit `897eda9`). The package is **not** committed, tagged, pushed or deployed by anything. Production Supabase is never touched by the scripts.

> **Baseline disclosure.** This package was built against a *reconstructed* baseline: the Phase 06 source plus the Phase 07 ZIP you supplied. The real Git commit `897eda9` was not available when it was built, so it was **not** verified against that commit. That is why the integrator never overwrites a file that differs from the expected Phase 07 original (it reports a conflict instead).

1. Unzip `AL-Task-Phase-08-Notifications-Announcements-FINAL.zip` into a SEPARATE empty folder, e.g. `C:\al-task-phase08-patch`. Never into `C:\al-task`.
2. Check the package: `cd C:\al-task-phase08-patch` then `node --test tests\integration-helper\phase08-package-contents.test.mjs` (every file against `phase08-manifest.json` and `PHASE08_MANIFEST.sha256`; no secrets, `.env*`, `.git`, `node_modules`).
3. Dry run (default — writes nothing):
   `node C:\al-task-phase08-patch\scripts\phase08-integrate.mjs --root C:\al-task`
   It reports files to create, replace, identical files, the `package.json` script edit, missing prerequisites and **conflicts**.
4. Conflicts: a MODIFIED file whose content in your project is not the Phase 07 original (for example after your own lint fixes) is never overwritten. Compare it with the package copy and merge by hand. The modified files are listed in `docs/phase-08-file-manifest.md` (they are small: shell bell, account page link, two Admin core files, one DB test, one contract test, the `test` script).
5. Apply: `node C:\al-task-phase08-patch\scripts\phase08-integrate.mjs --root C:\al-task --apply`
   Originals are backed up in `C:\al-task\.phase08-backup\<timestamp>\` with a hash-verified transaction record. The script refuses a `.phase08-backup` that is a link/junction or resolves outside the project.
6. **Warning — no read-only rollback check:** There is no read-only `--rollback --check` option. The `--rollback` option performs an actual file rollback after checking the transaction and file hashes. Do not use it as a dry run.
7. Rollback of the **files**: `node ...\phase08-integrate.mjs --root C:\al-task --rollback` — all-or-nothing; refused as a whole if you changed any integrated file after the apply. There is no force option. The database is never touched by it.
8. Database (you do this, never the script): read `PHASE08_MIGRATION_GUIDE.md`. Run `supabase\prechecks\phase08-precheck.sql` (read-only), test both migrations on a **scratch** database first, then apply to your own environments in the order given there.
9. Environment: add `CRON_SECRET` (see `env.phase08.example`) to Vercel / `.env.local`. Never commit its value.
10. Checks in `C:\al-task`: `npm.cmd test`, `npm.cmd run test:integration-helper`, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run build`. **These were not runnable where the package was built (no `node_modules`, no network); you must run them and fix anything they report** — see `PHASE08_TEST_REPORT.md`.
11. Commit and tag yourself when satisfied (suggested tag `phase-08-complete`).

## If a rollback is refused
There is no read-only `--rollback --check` option; `--rollback` itself checks the transaction and file hashes before modifying anything and refuses all-or-nothing if any conflict is found. A file you changed after the apply is *your* work and is kept: restore it to what the apply wrote (then retry) or undo Phase 08 for that file by hand using `.phase08-backup\<id>\files\<path>`. Never edit `rollback.json` to make it pass.

## The script never
reads or lists `.env*`; executes SQL; runs git, npm or supabase; follows symbolic links; writes outside `--root`; overwrites an existing backup or a file you changed.

## Limitations
- Tests of the integrator ran on Linux with Node 22; Windows-specific code paths (junctions, case-insensitive paths) were not executed on Windows. Run `node --test tests\integration-helper\phase08-*.test.mjs` on your machine.
- After a file rollback, empty folders created by the apply (for example `src\lib\notifications`) may remain; they are harmless and can be deleted by hand.
- Rollback undoes files only. Database rollback is `supabase\rollback\20261208120100_phase08_rollback.sql`, run by you, on a scratch copy first.