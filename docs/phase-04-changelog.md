# Phase 04 changelog

## Fix release (after the independent audit)
**Fix 1 — integration-script rollback could delete a pre-existing backup** (`scripts/phase04-integrate.mjs`)
* Cause: when `.phase04-backup/<file>` already existed the script skipped writing it but still put its path in the `created` list, so a later failure deleted that older backup.
* Fix: a path is recorded as "created" only after an *exclusive* create (`flag: "wx"`) succeeded; `EEXIST` means "keep the existing backup, never touch or delete it" (reported in the output). Rollback now (1) restores edited files from the in-memory originals, (2) deletes only files this run created, (3) removes only directories this run created. All-or-nothing behaviour, `.env.local`/`package-lock.json` handling and idempotence are unchanged.
* Tests: R1–R6 (+ mutation checks that re-introduce the old bug).

**Fix 2 — mobile menu let keyboard focus escape the open dialog** (`src/components/dashboard/MobileNav.tsx`, `core/nav.ts`)
* Added a focus trap: Tab / Shift+Tab cycle through the dialog's focusable controls (also pulls focus back in if it is outside); Escape closes; focus returns to the menu button on every close (Escape, backdrop, Close button, navigation); dialog got `tabIndex={-1}` as a fallback focus target. Backdrop click, navigation-closes-menu, desktop sidebar and the mode switcher are unchanged. No new dependency.
* Tests: pure `cycleFocus` tests, render test, and 10 real-browser (Chromium) keyboard tests.

Nothing else in the dashboard changed: loaders, owner filters, role validation, read-only behaviour, logo handling, auth files, database (no migration).


## Added
* `src/lib/dashboard/core/` — pure modules: `money.ts` (exact BigInt units), `modes.ts`, `nav.ts`, `stats.ts`, `data.ts` (read-only loaders), `format.ts`
* `src/lib/dashboard/access.ts` — `requireMode()` server gate
* `src/components/dashboard/` — `DashboardShell`, `ModeShell`, `ModeSwitcher`, `SidebarNav`, `MobileNav`, `Brand`, `Icons`, `parts` (wallet, profile, stats, chart, activity, states)
* `src/app/(dashboard)/worker/{layout,page,loading}.tsx`, `advertiser/{layout,page,loading}.tsx`, `error.tsx`
* `scripts/phase04-integrate.mjs` — two-phase integration helper
* `tests/dashboard/*.test.mjs` (+ loader/stubs/fixtures used by the render tests) and `tests/dashboard/browser/` (optional real-browser keyboard tests)
* `docs/phase-04-*.md`

## Changed (only through `phase04-integrate.mjs`, originals saved in `.phase04-backup/`)
`src/proxy.ts`, `src/lib/auth/core/redirect.ts`, `src/app/(protected)/account/page.tsx`, `package.json` (test script), `tests/auth/integrate-script.test.mjs` (skips inside a project)

## Not changed
`.env.local`, `.env.example`, `package-lock.json`, dependencies, `layout.tsx`, `globals.css`, home page, all Phase 01/02 files, all other Phase 03 files, signup/login/CAPTCHA/e-mail/password-reset flows, Supabase clients, database (no migration).
