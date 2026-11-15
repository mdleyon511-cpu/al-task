# Phase 04 — Test report (fixed version, after the independent audit)

Environment: Linux sandbox, Node v22.23.4, Chromium via Playwright. **The npm registry was still unreachable (HTTP 000/403)**, so `npm install` was impossible; the real project (`C:\al-task`, its `node_modules`, Next.js, ESLint) was not available.

## Executed (results are real)
| # | Suite | Command | Result |
|---|---|---|---|
| A | Phase 04 unit/render/contract/integration-script tests, unpacked patch folder, with sandbox helpers (`TEST_NODE_MODULES`, `PHASE03_SRC`, `PHASE03_ROOT`) | `node --test "tests/dashboard/*.test.mjs"` | **67 tests, 67 pass, 0 fail, 0 skipped** |
| A2 | **Real-browser keyboard tests of the mobile menu** (esbuild bundle of the real `MobileNav`/`SidebarNav`/`ModeSwitcher` + Chromium) | `node --test "tests/dashboard/browser/*.test.mjs"` | **10 tests, 10 pass** |
| B | Same files with no helpers (what a machine without esbuild/playwright/Phase 03 next to the patch sees) | both globs | 77 tests, 57 pass, 0 fail, 20 skipped (render 9, full-regression 1, browser 10 — all auto-skip with a reason) |
| C | Phase 03 + Phase 04 together inside a simulated integrated project (real Phase 03 source tree + Phase 01 `package.json`/`tsconfig.json`, after `phase04-integrate.mjs --apply`: 49 files copied, 5 edited) | `node --test "tests/auth/*.test.mjs" "tests/dashboard/*.test.mjs"` | **150 tests, 118 pass, 0 fail, 32 skipped** (skips = tests that only make sense in an unpacked patch folder) |
| D | Phase 03 auth suite alone in that integrated project | `node --test "tests/auth/*.test.mjs"` | 83 tests, 72 pass, 0 fail, 11 skipped |
| E | Phase 03 auth suite, pristine, in its own patch folder (baseline) | same | 83 tests, 83 pass, 0 fail |
| F | `tsc --strict --noUnusedLocals --noUnusedParameters` over **all** Phase 04 `.ts/.tsx` using hand-written **stub** declarations for `react`/`next` (JSX props not checked against real React types) | `tsc -p …` | clean |
| G | **Mutation checks, 17 in total** (8 from the first round + 9 new, see below) | re-run of A + A2 | **every mutation made at least one test fail** |

### New in this fix
**Issue 1 — rollback never deletes a pre-existing backup** (`scripts/phase04-integrate.mjs`)
| Test | Proves |
|---|---|
| R1 | a backup that existed before the run survives a failed apply at 3 different failure stages, byte-identical, and the whole project equals its pre-run state |
| R2 | backups/folders/files created by the failed run are removed again (no `.phase04-backup` left, no new files/folders) |
| R3 | edited Phase 03 files, `package.json`, `.env.local`, `package-lock.json` are byte-for-byte identical after a failure that happens *after* the edits |
| R4 | a **real** failure (a file sits where a folder must be created) rolls back completely and leaves a pre-existing backup alone |
| R5 | after a failed run a normal apply succeeds, keeps the old backup, creates new backups for the rest, and re-running is idempotent |
| R6 | the failure hook is inert when unset; normal integration unchanged; `.env.local`/`package-lock.json` untouched |
(Existing tests 1–11 for dry run, apply, CRLF, idempotence, blocking conflicts, `.env.local` still pass.)

**Issue 2 — mobile menu keyboard accessibility** (`MobileNav.tsx`, `core/nav.ts`)
| Test | Proves |
|---|---|
| unit `cycleFocus` (3 tests) | wrap logic incl. focus outside, single control, empty dialog; simulation: 40 Tab presses from every start position never leave a 6-control dialog |
| render | dialog has `tabindex="-1"` (fallback focus target), `aria-modal`, `aria-controls`, closed by default |
| browser 1 | opening moves focus to Close; `aria-expanded` true |
| browser 2 | 2n+3 × Tab and 2n+3 × Shift+Tab never leave the dialog and visit every control |
| browser 3 | Tab on last → first; Shift+Tab on first → last |
| browser 4 | focus outside the open dialog is pulled back in by Tab / Shift+Tab |
| browser 5 | disabled "Soon" items are not in the tab order |
| browser 6–9 | Escape, backdrop click, Close button and tapping a menu link (navigation) all close the menu **and return focus to the menu button**; reopening works and is trapped again |
| browser 10 | desktop navigation and the mode switcher still work; Tab is not trapped while the menu is closed |

### Mutation checks (G)
Round 1 (8): owner filter removed in two loaders, `decideAccess` always allowing, `admin` accepted as a mode, Withdraw made a link, deposits counted as earnings, raw DB error leaked, a page without the mode check. Round 2 (9): the **pre-fix MobileNav** (9 failures), no Tab trap (4), no focus restore (4), Escape ignored (2), `cycleFocus` never wraps (3), **the original rollback bug re-introduced** (3 failures), rollback keeps new backups (1), rollback does not restore edits (3), backup written without exclusive flag (3). All detected.

### Coverage of the 10 required areas (unchanged)
Authenticated access, anonymous → login, unauthorised role, mode switching, user-scoped stats, empty wallet, empty earnings, loading/error states, mobile navigation (now incl. real-browser keyboard behaviour), auth regression (C/D/E) — see test names in `tests/dashboard/`.

## NOT executed (do not treat as passed)
| Check | Why | What to do |
|---|---|---|
| `npm test` in `C:\al-task` | no node_modules/registry here | run on your PC |
| `npm run lint` (ESLint + `eslint-config-next`) | not installable | run on your PC |
| `npm run typecheck` against real `@types/react`/Next types | not installable (only stub-typed, suite F) | run on your PC |
| `npm run build` (Next.js 16 + `cacheComponents`) | not installable | run on your PC |
| Browser run of the **real Next.js app**, real Supabase, RLS on the real database | no network/Supabase | manual checklist |
| Real-browser test with the real Tailwind CSS | harness uses a tiny CSS stand-in (focus/keyboard behaviour does not depend on styling) | check on a phone-size window |
| pgTAP/SQL tests | no database change | – |
| Logo rendering | logo image not available | checklist |

**Phase 04 is therefore NOT claimed complete.** It becomes complete when the four npm commands pass on your PC and the checklist is ticked.
