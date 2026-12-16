# Phase 09 — test report

Honest status: what ran, what did not, and why. Counts are from commands actually executed on the packaging machine (Linux, Node 22, PostgreSQL 16 scratch server, no network, **no `node_modules` for the project**). Nothing was run against a hosted Supabase project, Production, or a browser.

## Executed

| Area | Result |
|---|---|
| Database tests `supabase/tests/database/01…23` on a freshly migrated scratch database (Phase 02–08 baseline + Phase 09) | every file `failed=0`; file 23 (Phase 09) **283/283**, file 22 (Phase 08) 236/236, file 11 68/68; 1,465 planned assertions in total |
| Full project Node suite, command from `package.json`, **no database** | 509 tests: **438 pass, 0 fail, 71 skipped** |
| Same suite with `ALTASK_TEST_DB` + `ALTASK_BASELINE_DB` (scratch databases) | 509 tests: **486 pass, 0 fail, 23 skipped** (repeated twice, same result) |
| Phase 09 Node tests: core 20, UI 12, static security 17 | 49/49 |
| DB-backed Node tests: `content-db` (concurrency, visibility, flows) 8, `content-migration-db` (clean / legacy migration, immutability, rollback & re-apply, precheck, seed) 7 | 15/15 (all integration files together: 42/42) |
| Integrator helper tests: integrate / backup-root / rollback | 19/19, 14/14, 23/23 |
| Package check (`phase09-package-contents`, inside the unpacked package) | 5/5 |
| Disposable fixture = copy of the real Phase 08 source: dry run (project byte-identical afterwards), apply, project suite inside the applied fixture (509 tests, 438 pass, 0 fail, 71 skipped), rollback (project byte-identical to the start), CRLF kept on modified files | passed |
| `tsc --noEmit --strict` on `src/lib/content/core/{model,markdown,flows}.ts` | no errors |
| TypeScript/TSX syntax transpile of all 24 new TS/TSX files | 0 errors |

What the DB-backed tests cover: ten simultaneous publishes of one guide → one version; eight simultaneous saves of one revision → one winner; ten simultaneous acknowledgements by one user → one row; twelve users → twelve rows; eight simultaneous publishes of an important rule → one announcement and exactly one notification per user, even with two parallel workers; drafts invisible and not acknowledgeable; legacy published rules unchanged byte-for-byte through migrate → rollback → re-apply; published rule versions cannot be updated or deleted; the migration is atomic when the precheck-detected unsafe legacy content makes it fail.

## Skipped (not failures)

* 71 without a database: tests that need `ALTASK_TEST_DB` / `ALTASK_BASELINE_DB`.
* 23 with the scratch databases: Phase 03/04 integrator tests that skip themselves inside a project, and a few older tests that need other environment variables (e.g. a Phase 03 tree, a Phase 05 privileges script). These were not touched by Phase 09. Skipped tests are not counted as passed.

## NOT RUN

* `npm test` through npm itself (the equivalent `node --test …` command from `package.json` was run), `npm run lint`, `npm run typecheck`, `npm run build` — the build environment has no `node_modules` and no network. Run them in your project (`npm.cmd test`, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run build`). A full TypeScript check of the React/Next files (and Next’s own build rules) has therefore **not** been done.
* Browser testing, accessibility tooling, responsive checks: only the manual checklist exists.
* Hosted Supabase (Auth, Storage, RLS through the real API gateway, the Supabase CLI migration runner): not tested. The migration was applied with `psql` on a local PostgreSQL 16.
* The Phase 08 Vercel cron path was not exercised; the batch worker was called directly in the tests.

## Notes

* The database test runner is a small custom shim that implements the `plan/ok/is/throws_ok` style used by the files; it is **not** real pgTAP. Re-run the files with real pgTAP in your own environment if you want that confirmation.
* One older concurrency test (Phase 04 `CC2`, “same worker starting the same task twice”) failed once in one full run and then passed in 12 isolated runs, 2 further full-suite runs, 3 repeats of all five DB-backed integration files and every later run. It does not touch Phase 09 code; it looks timing-dependent, but the cause was not identified.
* Intentional edits to existing tests: `tests/notifications/security.test.mjs` (the removed `guide-toggle` action), `tests/phase06/pages-contract.test.mjs` (admin-guard pattern extended for the Phase 09 page components). No test was deleted, skipped or weakened to get a pass.
