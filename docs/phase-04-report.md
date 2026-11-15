# Phase 04 — Report: Worker Dashboard Foundation + Role Switcher

> **Fix release:** two issues from the independent audit were fixed (integration-script rollback could delete a pre-existing backup; mobile-menu focus could leave the open dialog). See `phase-04-changelog.md` and `phase-04-test-report.md`. Everything below about the dashboard itself is unchanged.

Status: **implemented and unit/UI-tested in the sandbox; NOT yet verified by lint, typecheck, build or a browser** (see `phase-04-test-report.md`). Do not call Phase 04 complete before those pass on your PC.

## 1. Discrepancies reported before/while implementing (nothing was silently changed)
1. **Roadmap order.** The Phase 01 master note lists the upcoming areas as: database, authentication, profile/onboarding, *network management*, *account verification*, **worker dashboard**, available tasks … The Phase 04 brief puts the Worker Dashboard next. I followed the Phase 04 brief (it is the newer, explicit instruction) and built only what the existing schema supports. The note is a list of areas, not a numbered 20-phase roadmap, so the exact numbering could not be verified. **Please confirm** that dashboard-before-network-management is intended.
2. **Logo.** The Phase 01 note described a compact "AL" monogram to be designed in Phase 03; the Phase 04 brief says a final shield/ribbon logo with "SOCIAL MEDIA EXCHANGE" exists. I followed the Phase 04 brief. The image file is **not** in the materials I received, so it must be copied into the project (see §6). No substitute was created.
3. **Phase 03 test problem found.** `tests/auth/integrate-script.test.mjs` treats the folder above `scripts/` as the patch folder; inside the real project that is the whole project, so 5 of its tests fail in `npm test` (reproduced on a pristine Phase 03 tree). The integration script makes that file skip itself inside a project (explained, optional, backed up). If you already fixed this differently, the script only warns.
4. The Phase 03 account page called the panels "upcoming"; it now links to them (explained edit).

## 2. What was implemented
* **Worker dashboard `/worker`**: welcome (username), profile summary + completion + link to `/profile`, unified wallet (available, reserved), Today's earnings, Pending review, Paid out, weekly earnings chart (7 UTC days), recent activity (last 8 ledger rows). Find Tasks and Withdraw are disabled "Coming soon". All numbers come from the signed-in user's own rows; nothing is hardcoded.
* **Advertiser shell `/advertiser`**: welcome, the shared wallet (read-only), disabled Add Funds, "Coming soon" cards. No campaign features.
* **Mode switch**: shown only when the database says the user holds both roles; one role → static label; plain links, session untouched, server re-validation on arrival.
* **Layout**: desktop sidebar, mobile top bar + slide-over menu, skip link, active state, loading skeletons, error boundary, per-section error cards, empty states.
* **Integration script** with read-only preflight, all-or-nothing apply, rollback on write failure, CRLF preservation, backups, route-collision and Phase 03 prerequisite checks, logo check.

## 3. Files
**Added (49 files copied into the project, incl. 6 docs, test fixtures and logic/UI code; the script itself is not copied):** see `phase-04-changelog.md` (code, tests, docs, script).
**Modified by the script (5):** `src/proxy.ts`, `src/lib/auth/core/redirect.ts`, `src/app/(protected)/account/page.tsx`, `package.json` (test script), `tests/auth/integrate-script.test.mjs`.
**Preserved untouched:** `.env.local`, `.env.example`, `package-lock.json`, dependencies, root layout, global CSS, home page, Phase 01/02 files, every other Phase 03 file, the auth flows (signup, login, CAPTCHA, e-mail confirmation, password reset), Supabase clients, Supabase CLI dev dependency.

## 4. Database changes
**None.** No migration, no grant/policy change, nothing to apply. All reads use existing own-row policies: `user_roles_select_own`, `wallets_select_own`, `wt_select_own`, `ts_select_own`, `profiles_select_own`.

## 5. Security review (self-review; no external audit)
| Topic | Finding |
|---|---|
| Role trust | Mode comes only from the DB (`user_roles`) with the user's session; checked in every layout **and** page. A forged cookie/URL cannot grant a mode. Tested (incl. mutation). |
| Admin | Not a mode; admin tables never touched; test forbids references. |
| RLS / keys | Only the anon-key user-session client; no `service_role`, no `process.env` in dashboard code (test-enforced). RLS remains the final boundary; every query also filters by owner. |
| Data exposure | Only needed columns selected; no screenshot path, ledger description or metadata; raw DB errors never shown. |
| Writes | None (test-enforced: no insert/update/upsert/delete/rpc). Wallet boundary respected: no deposit/withdraw code. |
| Redirects | Only two prefixes added to the existing strict allow-list; all Phase 03 attack strings still rejected (tested). |
| Money | BigInt fixed-point; no float drift; corrupt amounts become an error, never 0. |
| XSS | No `dangerouslySetInnerHTML`; React escaping; user text only as text nodes. |
| Integration script | Rollback only deletes what the run itself created; pre-existing backups are never deleted/overwritten (audit fix, tested incl. mutation). |
| Residual risk | (a) Phase 02 policies are assumed correct as documented; verify with two accounts (checklist). (b) Per-request cost: ≤ 6 small queries; fine for current scale. (c) The in-memory limiter/CAPTCHA store limitations from Phase 03 are unchanged. |

## 6. Known limitations
* **Logo file missing** → copy the original, untouched image to `public/logos/al-task-logo.png` (extension change → edit `LOGO_SRC`). Until then only alt text shows.
* Definitions to confirm: Paid Out = `total_withdrawn`; days are UTC; Pending = `in_queue` + `pending`.
* Weekly chart and pending sums read at most 5,000 / 1,000 rows and say so if exceeded.
* No realtime updates (refresh to see new data).
* Styling uses neutral Tailwind colours consistent with Phase 03; Phase 01 design tokens were not visible, so theme alignment is a later polish.
* Not verified here: lint, real typecheck, build, browser rendering, real Supabase (see test report).

## 7. How to integrate and test
`phase-04-integration.md` and `phase-04-manual-checklist.md`.
