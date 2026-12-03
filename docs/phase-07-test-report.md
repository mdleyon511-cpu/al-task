# Phase 07 — test and validation report
Environment: build sandbox (Linux, Node 22, scratch PostgreSQL 16; Supabase Auth/Storage replaced by stubs; custom pgTAP-compatible shim, **not real pgTAP**). No dependencies installed, no network. Labels: PASS / FAIL / BLOCKED / NOT RUN / SKIPPED.

| Check | Result | Detail |
|---|---|---|
| Database tests, 21 files (Phase 02–07) on scratch PG16 | PASS | 946 / 946 assertions (854 earlier + 92 new in `21_phase07_support_helpdesk.test.sql`); run again after a rollback + re-apply of the migrations |
| Phase 07 core tests `tests/support/core.test.mjs` | PASS | 12 / 12 |
| Phase 07 security/static tests `tests/support/security.test.mjs` | PASS | 12 / 12 |
| Phase 07 UI render tests `tests/support/ui.test.mjs` (Worker, Advertiser, Admin views via react-dom) | PASS | 6 / 6 (SKIPPED automatically where react-dom/typescript cannot be resolved) |
| Real-database concurrency `tests/integration/support-db.test.mjs` (parallel psql sessions) | PASS | 8 / 8, run repeatedly; SKIPPED without `ALTASK_TEST_DB` |
| Integrator tests `tests/integration-helper/phase07-integrate.test.mjs` | PASS | 18 / 18 (the original 18; test H11 was revised, see the rollback fix section below). Dry-run, apply, idempotency, owner-modified conflict, existing-file conflict, customised script, CRLF, traversal/drive/.env paths, damaged hash, midway failure, rollback, missing prerequisite, invalid package, symlink, backups never overwritten, `.env.local` untouched |
| Rollback safety regression tests `tests/integration-helper/phase07-rollback.test.mjs` | PASS | 26 / 26, 0 skipped (R0 transaction record, R1/R1b normal rollback, R2 modified file, R3 modified `package.json`, R4 modified created file, R5 missing backup, R6 corrupted backup, R7 missing file, R8 symbolic links, R9 path traversal, R10 root mismatch, R11 dry run, R12/R12b one conflict refuses all, R13 repeated rollback, R14 metadata tampering, R15/R15b interrupted rollback and resume, R16 crash recovery, R17 Windows path rules, R18 apply preserved, R19 own transaction only, R20 no empty transaction, R21 midway failure, R22 real manifest paths) |
| Package-content tests `tests/integration-helper/phase07-package-contents.test.mjs` (inside the unpacked package) | PASS | 4 / 4 |
| All integration-helper tests together, inside the unpacked package | PASS | 48 / 48, 0 fail, 0 skipped |
| `npm test` script, scratch database enabled | PASS | 376 tests: 376 pass, 0 fail, 0 skipped |
| `npm test` script, no database | PASS | 376 tests: 344 pass, 0 fail, **32 SKIPPED** (all database-dependent) |
| `npm run test:integration-helper` (in the full source tree) | PASS | 64 tests: 36 pass, 0 fail, **28 SKIPPED** (package-content checks only run inside the unpacked package; some Phase 04/06 helper tests skip by design) |
| Package verification (unpack, apply onto the Phase 06 tree, tests) | see "Package verification" below | |
| Strict `tsc` of pure core modules | PASS | includes `src/lib/support/core/*` |
| Stub-based `tsc` of actions/components/pages | NOT A VALID PASS | only stub-type noise is reported (stubbed React/Next types); real typecheck is NOT RUN |
| `npm run lint` | NOT RUN | dependencies not installed in the sandbox |
| `npm run typecheck` | NOT RUN | same |
| `npm run build` | NOT RUN | same |
| Hosted Supabase Auth / Storage / signed URLs / real browser | NOT RUN | cannot be exercised here; use `phase-07-manual-checklist.md` |

Environment of the rollback fix: Linux, Node 22.23.5, the unpacked package only. The integrator tests ran against throw-away folders in the temp directory. They were **not** run on Windows.

## Rollback safety fix: scope of re-validation
The fix changed only `scripts/phase07-integrate.mjs`, the integrator tests and the integration documentation. Every application file, migration, rollback/precheck SQL file and database test is byte-for-byte identical (same SHA-256 in `phase07-manifest.json`) to the package that produced the database, `npm test`, core, security, UI and concurrency results above. Those results were **not re-run** for the fix: the sandbox used for it has no Phase 06 source tree, no PostgreSQL and no installed dependencies, so they are reported as carried over, not as re-verified. Standalone attempts to run `tests/support/*.test.mjs`, `tests/dashboard/contract.test.mjs` and `tests/phase06/pages-contract.test.mjs` inside the package alone fail only because Phase 06 files they import are absent (**BLOCKED**, not a product failure). Run `npm.cmd test` and `npm.cmd run test:integration-helper` in `C:\al-task` after integrating.

Regression proof: run against the previous (defective) script, 24 of the 26 new rollback tests fail (R18 passes because it covers behaviour that was always correct, R22 is skipped there); with the fixed script all 26 pass. Revised test: H11 had asserted the partial rollback (other files restored while an edited created file was kept); that is the defect, so it now asserts that the whole rollback is refused and nothing changes. Its other intent (an owner-edited file is never deleted, exit code 1) is kept.

## Package verification
Checked on the final archive: ZIP opens and passes its CRC test; every file in the archive is listed in `phase07-manifest.json` with the right SHA-256 and vice versa (test P1); every line of `SHA256SUMS.txt` matches; no `.env*`, key, token, `.git`, `node_modules`, `.next`, dump or log is inside (tests P2, P3). The ZIP's own SHA-256 cannot be stored inside the ZIP; it is given with the delivery (`AL-Task-Phase-07-Support-Helpdesk-FINAL.zip.sha256`).
