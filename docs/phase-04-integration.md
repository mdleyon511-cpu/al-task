# Phase 04 — Integration instructions (Windows, one command at a time)

1. Unzip `al-task-phase04-worker-dashboard-fixed.zip` into an **empty folder outside the project**, e.g. `C:\temp\phase04`. Never unzip over `C:\al-task`.
2. Make sure the Phase 03 work is committed on branch `phase-04-worker-dashboard` (`git status` clean).
3. Dry run (writes nothing):
   ```
   cd C:\al-task
   node C:\temp\phase04\scripts\phase04-integrate.mjs --root .
   ```
   Read the PLAN, WARNINGS and BLOCKING CONFLICTS. Exit code 1 = a conflict; fix it by hand and repeat.
4. Apply (only if step 3 ended with "no conflicts"):
   ```
   node C:\temp\phase04\scripts\phase04-integrate.mjs --root . --apply
   ```
   Originals of the 5 edited files are copied to `C:\al-task\.phase04-backup\` (delete that folder after you have reviewed `git diff`; do not commit it).
5. Copy the **original, unchanged** logo file to `C:\al-task\public\logos\al-task-logo.png` (create the `logos` folder if needed). If your file is `.jpg`/`.webp`/`.svg`, keep the file as is and change only the extension in `LOGO_SRC` in `src\components\dashboard\Brand.tsx`.
6. Checks (all four must pass):
   ```
   npm test
   npm run lint
   npm run typecheck
   npm run build
   ```
7. `npm run dev` and follow `phase-04-manual-checklist.md`.
8. Only after everything passes: `git add -A`, review, commit. No push without your approval. **No database command is needed** (`supabase db push` is not part of this phase).

If a write fails while applying, the script rolls back: edited files are restored, files and folders created by this run are removed, and any backup that already existed in `.phase04-backup\` is left exactly as it was (an existing backup is never overwritten or deleted; the output tells you when one was kept).

Optional real-browser test of the mobile menu (needs `esbuild` and `playwright`, which are not project dependencies; it skips itself otherwise): `node --test "tests/dashboard/browser/*.test.mjs"`.

Windows notes: paths with spaces work; line endings of new/edited files follow the project's (CRLF stays CRLF); the script never opens `.env.local`.
