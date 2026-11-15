# Phase 04 — Plan: Worker Dashboard Foundation + Role Switcher

## Scope (from the Phase 04 brief)
Worker Dashboard home, Worker/Advertiser mode switch, role-aware navigation, authenticated dashboard layout, database-backed read-only summaries, responsive desktop + mobile UI. **Not** in scope: tasks marketplace, campaigns, deposits, withdrawals, payments, avatar upload, admin features.

## Inspection result (what was read before writing code)
| Source | Used for |
|---|---|
| Phase 02 final ZIP: 10 migrations, `rls-policy-matrix.md`, `database-architecture.md`, ERD | exact table/column/enum names, RLS and grants |
| Phase 03 final-v2 ZIP: `session.ts`, `proxy.ts`, `redirect.ts`, `validation.ts`, account page, Avatar, actions | integration points |
| Phase 01 root config (`package.json`, `tsconfig.json`, eslint) | dependency versions (no new packages added) |
| Notes/Master prompts | roadmap order, logo wording |

**Not available in the build environment:** the real `C:\al-task\src` tree, the real `package-lock.json`, and the logo image. Everything is therefore delivered as an additive patch with a preflight script.

## Data model actually used (no guessing)
| Dashboard item | Source | Rule |
|---|---|---|
| Modes | `public.user_roles(user_id, role app_role)` | own rows (RLS `user_roles_select_own`); only `worker`/`advertiser` exist in the enum |
| Wallet balance, reserved, paid out | `public.wallets` (`available_balance`, `reserved_balance`, `total_earned`, `total_withdrawn`) | one row per user, read-only (`wallets_select_own`) |
| Today's earnings, weekly chart | `public.wallet_transactions` where `transaction_type='worker_reward_credit'`, `available_delta`, `created_at` | own rows (`wt_select_own`), last 7 UTC days |
| Pending review | `public.task_submissions` where `worker_id=me` and `status in ('in_queue','pending')`, sum of `reward_amount` | `ts_select_own`; screenshot path is **not** selected |
| Recent activity | latest 8 `wallet_transactions` of the user (type, signed amount, time) | description/metadata are not selected |
| Profile summary | `public.profiles` (existing Phase 03 columns + `account_status`) | `profiles_select_own` |

**No database change is required**, so no migration, no SQL test and nothing to apply to Production.

### Definitions (please confirm — they are one-line changes)
* **Paid Out** = `wallets.total_withdrawn` (completed withdrawals). The schema has no other "paid out" figure; the submission status `paid` means "reward credited to the wallet", which is already shown as earnings.
* **Today / week** use **UTC days** (the profile has no time-zone column). The UI says "UTC".
* **Pending Review** counts `in_queue` and `pending` submissions (both are "waiting for review" in Phase 02).

## Routes
`/worker`, `/advertiser` (route group `src/app/(dashboard)/`). Switching mode is a normal link to a fixed path. Find Tasks, Withdraw, Campaigns, Add Funds are **disabled "Soon" items with no route**, so later phases create their own routes without conflict.

## Security design
1. `requireMode(mode)` = Phase 03 `requireVerifiedUser()` (Auth-server-confirmed, verified e-mail) + read `user_roles` with the **user's** session + `decideAccess()`. Called by every dashboard layout **and** page (layouts do not re-run on client navigation).
2. The mode is taken from the URL path only to choose which panel is requested; it is **always** validated against the database. No role is read from cookies, headers, query, form or storage.
3. Admin is not a mode and admin tables are never queried.
4. All queries run with the signed-in user's anon-key client (RLS applies) and additionally filter by the owner id. Read-only: no insert/update/delete/RPC anywhere in Phase 04 code.
5. Raw database errors are never sent to the UI; sections fail independently with a generic message.
6. Proxy: `/worker` and `/advertiser` added to the first-line protected list (anonymous → `/login?next=…`).

## UI design
Desktop (≥ lg): fixed 16 rem sidebar (logo, mode switch, navigation, sign out). Below lg: top bar + slide-over menu (Escape / backdrop / navigation closes; focus moves to the close button, is **trapped** inside while open (Tab/Shift+Tab cycle) and returns to the menu button on close; `aria-expanded`, `aria-controls`, `role="dialog"`). Skip link, `aria-current` on the active item, disabled items marked `aria-disabled`. Chart is plain CSS bars with an equivalent screen-reader table (no chart library, no icon package, no new dependency). Loading: `loading.tsx` + Suspense skeletons; errors: `error.tsx` + per-section error cards; empty states for no wallet, zero balance, no earnings, no pending, no activity.

## Logo
Rendered with a plain `<img src="/logos/al-task-logo.png">`. The original file must be copied there unchanged (see report). Nothing is drawn or recreated.

## Existing-file changes (explained, all via the script, all with backups)
| File | Change | Why |
|---|---|---|
| `src/proxy.ts` | add `"/worker", "/advertiser"` to `PROTECTED` | first-line redirect for anonymous visitors |
| `src/lib/auth/core/redirect.ts` | add the two prefixes to `SAFE_REDIRECT_PREFIXES` | so `/login?next=/worker` returns to the dashboard; same strict rules |
| `src/app/(protected)/account/page.tsx` | replace the two "Coming in a later phase" cards with links | the panels now exist |
| `package.json` | `test` script also runs `tests/dashboard` | `npm test` covers Phase 04 |
| `tests/auth/integrate-script.test.mjs` | make it skip itself inside a real project | **pre-existing Phase 03 problem**: its tests use the folder above `scripts/` as the patch, which in a real project is the whole project, so 5 tests fail in `npm test` (reproduced) |
