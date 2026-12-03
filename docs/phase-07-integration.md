# Phase 07 — integration guide (Windows, CMD)

Prerequisite: Phase 06 installed (commit `ccd2761`, tag `phase-06-complete`) on branch `phase-07-planning`. The package is **not** committed, tagged, pushed or deployed by anything; Production Supabase is never touched.

1. Unzip `AL-Task-Phase-07-Support-Helpdesk-FINAL.zip` into a SEPARATE empty folder, e.g. `C:\al-task-phase07-patch`. Never into `C:\al-task`.
2. Check the package: `cd C:\al-task-phase07-patch` then `node --test tests\integration-helper\phase07-package-contents.test.mjs` (verifies every file against `phase07-manifest.json` and that no secret/env/git data is inside). `SHA256SUMS.txt` lists every file's hash (CRLF-insensitive for text files, see manifest).
3. Dry run (default — writes nothing):
   `node C:\al-task-phase07-patch\scripts\phase07-integrate.mjs --root C:\al-task`
   It reports files to create, replace, identical files, `package.json` script edits, missing Phase 06 prerequisites and **conflicts**.
4. Conflicts: a MODIFIED file whose content in your project is not the Phase 06 original (for example after your own lint fixes) is never overwritten. Compare it with the package copy and merge by hand, then run the dry run again. A NEW file that already exists with different content is also a conflict. If any conflict exists, `--apply` refuses to write anything.
5. Apply: `node C:\al-task-phase07-patch\scripts\phase07-integrate.mjs --root C:\al-task --apply`
   Originals are backed up first in `C:\al-task\.phase07-backup\<timestamp>\` (never reused or overwritten) together with the transaction record `rollback.json` (see below). CRLF projects stay CRLF. Only the `scripts.test` key of `package.json` is edited (adds `tests/support/*.test.mjs`). A failure in the middle of `--apply` is rolled back automatically by the same verified procedure as `--rollback`.
6. Optional, read-only: ask whether a rollback would be safe right now (writes nothing):
   `node C:\al-task-phase07-patch\scripts\phase07-integrate.mjs --root C:\al-task --rollback --check`
7. Rollback:
   `node C:\al-task-phase07-patch\scripts\phase07-integrate.mjs --root C:\al-task --rollback`
   Undoes the **latest** transaction only, and only if every file it touched is still exactly as the apply left it. If anything is different, the whole rollback is refused and nothing is changed (see "If a rollback is refused"). Add `.phase07-backup` to `.gitignore` or delete it after you are satisfied.
8. Database (you do this, never the script): read `docs/phase-07-database.md`; run `supabase\prechecks\phase07-precheck.sql` (read-only); test the three migrations on a scratch database first; apply to Production only after your own review and backup. Order: `20261201120000`, `20261201120100`, `20261201120200`. File rollback never touches the database (and the database rollback file never touches your files).
9. Checks in `C:\al-task`: `npm.cmd test`, `npm.cmd run test:integration-helper`, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run build`. The integrator's own tests: `node --test tests\integration-helper\phase07-integrate.test.mjs tests\integration-helper\phase07-rollback.test.mjs` (they run only throw-away folders in your temp directory, never your project). Then `docs\phase-07-manual-checklist.md`.
10. Commit and tag yourself when satisfied (suggested tag `phase-07-complete`).

## What rollback protects

`--rollback` must never overwrite, delete or partially undo anything you changed after `--apply`. This includes `package.json`, which is treated as a high-risk file. An earlier version of this script restored `package.json` and replaced files without checking whether you had edited them since; that defect is fixed and covered by regression tests (`tests/integration-helper/phase07-rollback.test.mjs`).

## How the transaction is recorded

Every `--apply` that changes something creates `.phase07-backup\<timestamp>\rollback.json` (format 2) next to the backed-up originals (`files\<path>`, and `package.json.original`). Nothing secret is stored: no `.env*` content, no keys, no tokens. For **every** affected file it records, *before the file is touched*:

- the project-relative path, and whether the apply **created** or **modified** it (and whether it existed before);
- the SHA-256 of the original, and where the backup is (modified files only);
- the SHA-256 the file must have right after the apply (`postSha256`) — for `package.json` too, with its own original/post pair;
- a transaction id, the real path of the project (`rootReal`), the SHA-256 of `phase07-manifest.json` (package identity), the list of folders the apply created, a status (`applying`, `applied`, `rolling-back`, `rolled-back`) and an integrity checksum over the whole record.

Hashes are over the exact bytes (no line-ending normalisation), because rollback restores exact bytes.

## How hash verification works

Before changing anything, `--rollback` checks all of this (and writes nothing while doing so):

1. The record parses, has format 2, the right checksum, a valid id, the right folder name and only safe, canonical paths (no `..`, no absolute or drive/UNC paths, no `.env*`, no `:` streams, no reserved Windows names, no backslashes).
2. `--root` resolves (real path) to the project recorded in the transaction.
3. Per **modified** file: the current file equals `postSha256`; the backup exists, is a regular file, and equals the recorded original hash.
4. Per **created** file: it still exists and equals `postSha256`.
5. No file, folder on the way to it, backup or backup folder is a symbolic link / junction, and every real path stays inside the project.

Only when every check passes are files changed, each one written through a temporary file and renamed, re-checked right before and verified against the recorded hash right after. Folders the apply created are removed only if they are empty. The transaction is marked `rolled-back` last.

## What happens when a file was modified after the apply

That file is a **conflict**. The rollback is **refused as a whole**: every file (the modified one and all the others) stays exactly as it is, and the transaction stays open. The report lists all conflicts at once, e.g. `src\proxy.ts: changed after the apply`, `…: missing, it was deleted after the apply`, `…: the original backup is corrupted`. Repeating a finished rollback prints `already rolled back` and changes nothing. There is deliberately **no `--force`** option.

## Why the rollback is all-or-nothing

Restoring some files and discovering a conflict in another would leave a half-integrated project (for example new navigation pointing at pages that were just deleted) that is harder to repair than either end state. So the script finds every problem first, and acts only when there is none.

## If a rollback is refused

1. Run `--rollback --check`. It prints every conflict and writes nothing.
2. Per conflict:
   - **changed after the apply** — it is your work; the script keeps it. Either put the file back to what the apply wrote (then rerun), or undo Phase 07 for that file by hand: the Phase 06 original is in `.phase07-backup\<id>\files\<same path>` (for `package.json`: `package.json.original`; only the `scripts.test` line was edited). Compare before copying anything.
   - **missing, deleted after the apply** — decide whether you still want the file; to enable the automatic rollback it would have to be byte-identical to what the apply wrote.
   - **backup missing / corrupted / symbolic link** — do not use this script for that transaction. Restore the Phase 06 version from your version control (your own `git`, the script never runs it).
   - **destination root mismatch** — run it from the project the apply was done in; if you moved or renamed the project folder, undo by hand.
   - **metadata REJECTED** — never edit `rollback.json` to "make it pass". Treat the backup folder as untrusted and undo by hand / with version control. Transactions written by the earlier version of this script (no hash records) are also refused for this reason.
   - **an earlier transaction is unfinished / `INTERRUPTED`** — run the same `--rollback` command again; it resumes safely and still never overwrites a file you changed.
3. Nothing in your project was changed by a refused rollback, so you can take your time.

## The script never
reads or lists `.env*`; executes SQL; runs git, npm or supabase; follows symbolic links; writes outside `--root`; overwrites an existing backup; deletes files that existed before the apply; overwrites or deletes a file that no longer matches what the apply wrote.

## Limitations (what the tests do and do not prove)

- The tests ran on Linux with Node 22. The Windows-specific code (junction detection, case-insensitive root comparison, rename over an existing file) is written for Windows but has not been executed on Windows by these tests; run `node --test tests\integration-helper\phase07-rollback.test.mjs` on your machine.
- The integrity checksum detects accidental damage and edits of `rollback.json`; it cannot stop someone who can write to your project and recomputes it. Even then the path rules and the comparison of the real files and backups with the recorded hashes still apply.
- Between a check and the write there is a very small window in which another program could change a file; the script re-checks the hash immediately before each change but does not lock files.
- If the computer stops during a write, a leftover `*.p07tmp-*` file may remain next to the target; it can be deleted.
- Rollback undoes the files only. The database is never touched.

## Not shipped
`package.json` / `package-lock.json` (only the script key above is edited), `.env*`, `node_modules`, `.next`, `.git`, dumps, logs.
