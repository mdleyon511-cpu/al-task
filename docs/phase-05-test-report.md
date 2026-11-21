# Phase 05 — Test report (final audit pass 3, 2026-11-21)

Nothing here was run against `C:\al-task`, the owner's Supabase, or any production system. Each result names the environment it came from; **environments are not combined**. Labels: PASSED / FAILED / SKIPPED / NOT RUN / BLOCKED.

## A. Environments

| ID | Environment | What it is |
|---|---|---|
| **W** | Claude workspace, integrated sandbox project | A copy of the Phase 01–04 project (Phase 02 migrations + Phase 03/04 sources) into which this patch was applied **with the integrator script**; scratch PostgreSQL 16 running; Chromium + esbuild available (`/opt/npm-tools`); no npm registry. |
| **Z** | Standalone ZIP | The ZIP extracted alone, no project, no database, no `TEST_NODE_MODULES`, no seed. This is what an auditor gets by running the tests inside the extracted ZIP. |
| **O** | Owner's own project (`C:\al-task`) | **NOT RUN by me.** Owner results (npm test / lint / typecheck / build / browser) must be reported by the owner. |

## B. Results by environment and method

### W — Claude workspace (scratch PostgreSQL 16, real Chromium)
| # | Method | What | Result |
|---|---|---|---|
| W1 | Node `node --test` | `tests/networks/*.test.mjs` (catalog, network-rules incl. URL-only/percent-encoding/GitHub-route regressions U1–U9, validation, status model, data loaders incl. >500-row regression, flows, SSR render with stubs, contract, DB-parity, privileges via real psql, integrator I1–I13) | **PASSED 130/130, 0 skipped** |
| W2 | Real Chromium (Playwright + esbuild bundle, hand-written Server-Action stub, no real Tailwind) | `tests/networks/browser/*.test.mjs` | **PASSED 11/11** |
| W3 | PostgreSQL 16 + **custom pgTAP-compatible shim — NOT real pgTAP** | Phase 02/03 files 01–13 (502 checks) + Phase 05 files 14 (57), 15 (40), 16 (8) | **PASSED 607/607** (shim) |
| W4 | Real PostgreSQL, plain SQL, **no shim, no pgTAP** | `supabase/tests/manual/phase05-privileges.sql`: `has_table_privilege`, `has_column_privilege`, `has_function_privilege` + real `SET ROLE authenticated` selects | **PASSED 24/24** |
| W5 | Real PostgreSQL sessions (shell) | `phase05-concurrency.sh 12`, run 3 times | **PASSED** each time: 12 sessions → 1 succeeded, 11 refused (slot), 1 live row, 1 history row |
| W6 | Phase 03/04 regression (`tests/auth`, `tests/dashboard`) | in the integrated sandbox project | **PASSED 118, 0 failed, SKIPPED 32** (integration tests skip when they cannot reach their own prerequisites; same mechanism as Phase 04). Not comparable with the earlier "83" / "77+10" figures, which I did not re-derive from the owner's logs |
| W7 | DB rollback check | applied `supabase/rollback/…`, ran Phase 02/03 files | Phase 05 objects gone, `review_note` readable again (Phase 02 state), **502/502 Phase 02/03 checks PASSED** (shim); migration re-applied cleanly |
| W4b | Real PostgreSQL, shim file demonstrating the **Unicode duplicate limitation** | `supabase/tests/manual/phase05-unicode-identity-limitation.test.sql` | **PASSED 4/4 — i.e. the limitation EXISTS** (two users can link one channel via literal vs percent-encoded form) |
| W4c | Real PostgreSQL, plain SQL | `supabase/proposed/tests/run-proposed-check.sh` (proposed canonicalisation: apply → check → rollback; run twice) | **PASSED 21/21, both runs**; proposal NOT part of the migration chain |
| W8 | `tsc --strict` on the framework-free core | `src/lib/networks/core/*` | **PASSED** (no errors) |
| W9 | `tsc` on TSX against **hand-written stubs** of React/Next | components, page, actions | One message remains (`Modal.tsx` `useRef` stub signature). **Not a real typecheck** |
| W10 | Integrator end-to-end on a copy | dry run (writes nothing), `--apply` (50 files), 3 simulated write failures, rollback byte-for-byte, pre-existing backup, CRLF, owner-edited file | **PASSED** (also covered by Node tests I1–I13) |

### Z — Standalone ZIP (no deps, no DB, no seed, no project)
| # | Method | Result |
|---|---|---|
| Z1 | `node --test "tests/networks/*.test.mjs"` | 130 tests: **PASSED 107, FAILED 0, SKIPPED 23** |
| Z2 | `node --test "tests/networks/browser/*.test.mjs"` | **SKIPPED 11/11** (no Chromium/esbuild module path) |

The 23 skips in Z1: 1 seed comparison (needs `PHASE02_SEED` / `supabase/seed.sql`), 3 database tests (need `PHASE05_PSQL`), 19 render tests (need the Phase 04 files). The owner's ZIP audits saw 99/77/22 and then 121/98/23; the totals differ only because each pass added tests (this pass: +9 passing, +0 skipped).

### Not run / blocked (any environment)
| Command | Status |
|---|---|
| `npm test` (the real script) | **NOT RUN** — needs `npm install`; the equivalent `node --test` commands above were run instead |
| `npm run lint` | **NOT RUN / BLOCKED** (no registry → no eslint) |
| `npm run typecheck` | **NOT RUN / BLOCKED** (no registry → no real React/Next types) |
| `npm run build` | **NOT RUN / BLOCKED** |
| Real pgTAP (`supabase test db`) on files 14 and 15 | **NOT RUN** — owner: run on a local Supabase stack |
| `phase05-privileges.sql` and the concurrency script on the owner's local/staging Supabase | **NOT RUN** — owner |
| Browser test of the real app (real Tailwind, real Supabase Auth) | **NOT RUN** — owner checklist |

## C. Mutation checks (do the tests detect the defects?)
- Reverting the actor FK to `ON DELETE SET NULL` → file 16 **FAILED 2 checks** (FK definition; deleting an actor profile hits the append-only trigger).
- Disabling the identity check and the strict-decoding rejection in `validation.ts` → U1, U2 and U4 **FAILED**.
- Removing the `manual_review` request sync from the migration → file 15 **FAILED 6 checks**, including Phase 02's own `admin_review_verification` refusing the request.
- Granting table-level SELECT to `authenticated` → `phase05-privileges.sql` **FAILED** (review_note, reviewed_by, code_hash readable).
- Loading "newest N rows" for live accounts → data tests D8 and D9 **FAILED**.
- Dropping the partial unique slot index (earlier pass) → concurrency **FAILED** with 12 live rows.

## D0. Audit pass 3 results
- **Actor FK vs append-only (real PostgreSQL):** with every other restriction on `profiles` lifted inside a rolled-back transaction, `DELETE FROM profiles` on an actor failed with `network_account_events is append-only: UPDATE is not allowed` (the SET NULL referential action fires the trigger). Ordinarily Phase 02's own RESTRICT foreign keys (wallets etc.) already block deleting any profile. Fix: `ON DELETE RESTRICT`; file 16 proves the delete is refused, the actor stays recorded, UPDATE/DELETE/TRUNCATE are still refused, history preserved.
- **URL-only validation:** the owner's 9 reproduced false positives (Bluesky ×3, YouTube ×3, `%ZZ` ×3) are now rejected (U1, U2, U4); GitHub `/settings`, `/login`, `/signup` and 17 more application routes are refused (U8) while legacy-style names are still accepted by link.
- **Unicode identity:** limitation reproduced on the real database functions (W4b) → **OWNER DECISION REQUIRED**; proposed fix verified separately (W4c).

## D. Coverage map for the audit items
1. Manual-review sync: file 15 §1–7 (pending→manual_review, manual_review→verified, manual_review→rejected, pending→verified, pending→rejected, unlink of a manual-review account, atomic refusal, Phase 02 `admin_review_verification` interop, history rows).
2. Column privileges: file 15 §8–9 (shim) **and** W4 (real PostgreSQL) **and** the Node test `privileges: phase05-privileges.sql…`.
3. 500-row limit: `tests/networks/data.test.mjs` D8–D11 (650 released accounts + 1 older verified account).
4. Network rules: `tests/networks/network-rules.test.mjs` N1–N15.
5. Logos: see `phase-05-changelog.md` (OWNER ACTION REQUIRED).
6. Name "X (Twitter)": `catalog.test.mjs` (search "X/Twitter" finds it) and `phase-05-plan.md`.

## E. Limits to know
- The shim implements only the pgTAP functions used by the files. Re-run files 14/15 with real pgTAP.
- DB tests simulate users with `request.jwt.claims`, not real Supabase Auth.
- Browser tests do not load real CSS; "no horizontal overflow" is checked with minimal layout CSS only.
- Scratch PostgreSQL died repeatedly in earlier passes: `/tmp/claude-0` resets to mode 0700, so the postgres user could not read its data directory. The data directory now lives in `/var/lib/altask-pg`. Sandbox-only.
