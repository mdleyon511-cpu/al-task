# AL Task — Phase 06 report (Tasks, Campaigns, Wallet, Pro, Admin, Verification)

Status legend used everywhere in these documents:
**VERIFIED** = implemented and executed in the build sandbox · **NOT RUN** = implemented, but the tool needed to run it is not available there · **OWNER** = needs your configuration or decision · **LATER** = belongs to a later phase · **NOT IMPLEMENTED**.

Base: Phase 05 commit `35c8239` (tag `phase-05-complete`). Branch: `phase-06-tasks-and-campaigns`.

## 1. What this package contains
Database (3 migrations + rollbacks + precheck + seeds), pricing, verification pipeline, Worker Tasks/My Tasks/Withdraw/Verify, Advertiser Campaigns/Pro/Add Funds, Admin panel (22 sections + private evidence route), tests, a Windows-safe integration script, documentation. **Nothing was applied to Production; the package only contains files.**

## 2. Completion matrix
| Area | Status | Evidence |
|---|---|---|
| Phase 05 remainder: bio code (secure random, hash only, expiry, one-time) | VERIFIED | `tests/verification/core`, `tests/integration/verification-db` |
| Phase 05: private screenshot upload, validation, metadata stripping, duplicate detection | VERIFIED (core + real PostgreSQL); upload to Supabase Storage itself NOT RUN | image + pipeline tests; `docs/phase-06-evidence-and-storage.md` |
| Phase 05: OCR (hint only) | VERIFIED with real `tesseract.js` (3 tests); **OWNER**: `npm install tesseract.js` (optional dependency, otherwise manual review) | `tests/verification/ocr-real` |
| Phase 05: 3 automatic attempts enforced by the DB, then manual review | VERIFIED (DB suite + 6 simultaneous attempts) | tests 17, CC6 |
| Phase 05: Admin manual review, signed URL (60 s), immutable audit | VERIFIED logic/DB; real signed-URL issuance NOT RUN (needs Supabase) | `tests/admin/evidence`, DB tests 17/19 |
| Phase 05: 20-network capability matrix | VERIFIED | `docs/phase-06-verification.md` |
| Phase 05: YouTube Unicode, Facebook `profile.php?id=`, Bluesky `did:plc:` | VERIFIED | `tests/networks` N14/N14b/N14c, DB test 20 |
| Phase 05: logos | **OWNER** — no fake logos; neutral placeholder; see `docs/phase-06-logo-report.md` | |
| Phase 05: NOT VALID constraints | precheck + proposed validation file only (never run on Production) | `supabase/prechecks`, `supabase/proposed` |
| Worker Tasks (search, filters, empty text, reserve, start/submit/cancel/report, In Queue, reward once, 10-report removal, approval rate) | VERIFIED at DB + core level; pages NOT RUN in a browser | DB 18, CC1/2/4, `tests/phase06` |
| Advertiser Campaigns (network-first, 20 networks in order, “View N Services”, cost breakdown, 10,000 max, atomic charge, no edit, no refund) | VERIFIED at DB + core level; pages NOT RUN in a browser | DB 18, CC3, `tests/phase06` |
| Pricing (11 approved prices, integers only) | VERIFIED | `tests/pricing.test.mjs` |
| Wallet (Add Funds $5–$500, TRX recorded quote, tx hash, withdrawal rules, $1 penalty) | VERIFIED core + DB; real blockchain checking is a manual Admin step | `tests/phase06/cores`, DB 5/18 |
| Pro Campaigns ($5/100, manual approval, no worker reward visible/settable) | VERIFIED | DB 19, CC5 |
| Admin panel: 22 sections | all 22 defined and routed; data/actions VERIFIED at registry/DB level; pages NOT RUN in a browser | matrix below |
| Evidence route (IDOR) | decision logic VERIFIED (8 tests); route handler NOT RUN | `tests/admin/evidence` |
| Proxy `/admin` + nav | source-checked; live NOT RUN | `tests/phase06/pages-contract` |
| Integration script | VERIFIED (18 tests, Windows-style paths, CRLF) | `tests/integration-helper` |
| `npm run lint` / `typecheck` / `build` | **NOT RUN** (see §5) | |

## 3. Admin 22-section matrix
All sections exist in `src/lib/admin/core/sections.ts` and render through `/admin/<slug>`. Sidebar items appear only for the permissions of the signed-in Admin; **the server checks every page, action and RPC independently** (the database checks again).

| # | Section (slug) | Data | Actions (permission) |
|---|---|---|---|
| 1 | Dashboard (`/admin`) | live counts (`admin_dashboard_stats`) | — |
| 2 | User Management (`users`) | profiles/roles/status | user-status (`users.manage`) |
| 3 | Account Verification (`account-verification`) | queue + evidence detail | verify-approve / reject (`verification.review`) |
| 4 | Advertiser Management (`advertisers`) | advertisers + wallets | — (read) |
| 5 | Network Management (`networks`) | 20 networks | network-toggle (`networks.manage`) |
| 6 | Service Management (`services`) | services + prices | service-toggle / prices / instructions (`services.manage`) |
| 7 | Campaign Management (`campaigns`) | all campaigns | campaign-cancel (`campaigns.manage`) |
| 8 | Task Review (`task-review`) | in queue / pending submissions + proof link | submission approve/reject (`task_reviews.review`) |
| 9 | Task Reports (`task-reports`) | reports | reviewed / dismiss (`task_reports.manage`) |
| 10 | Pro Campaigns (`pro-campaigns`) | requests | pro approve / reject (`pro_campaigns.review`) |
| 11 | Add Funds (`add-funds`) | deposits + payment methods | deposit approve/reject (`deposits.review`), method-edit (`payment_methods.manage`) |
| 12 | Withdrawals (`withdrawals`) | requests | complete / reject (`withdrawals.process`) |
| 13 | Wallet Management (`wallet-management`) | wallets + ledger | wallet-adjust (`wallets.adjust`) |
| 14 | Reward & Commission (`reward-commission`) | per-service split (read) | edit via Service Management |
| 15 | Support Tickets (`support-tickets`) | **LATER** — honest “not available yet” state | — |
| 16 | Announcements (`announcements`) | list | create / toggle (`announcements.manage`) |
| 17 | Guides (`guides`) | list | toggle (`guides.manage`) |
| 18 | AL Task Rules (`al-task-rules`) | read-only reference | — (editing is LATER) |
| 19 | Analytics & Revenue (`analytics-revenue`) | `admin_analytics_summary` | — |
| 20 | Notification Management (`notification-management`) | notification records (read); broadcast is LATER | — |
| 21 | Website Settings (`website-settings`) | settings | setting-edit (`settings.manage`) |
| 22 | Admin Security & Activity Logs (`admin-security`) | admins + immutable activity log | admin-role-assign / revoke (`admin_security.manage`) |

## 4. Test report (actual executed results, sandbox: Node 22.23, PostgreSQL 16 scratch)
| Suite | Command | Passed | Failed | Skipped |
|---|---|---|---|---|
| Application suite (all JS/TS tests, with the scratch DB wired in) | `npm test` | **338** | **0** | **1** (patch-folder-only test) |
| …same run **without** a database | `npm test` | fewer: DB-backed tests report SKIPPED, never “passed” | | |
| Database suite (custom pgTAP-style shim — **not real pgTAP**) | `tools/run_tests.sh` over `supabase/tests/database/*.sql` | **854** (607 Phase 02–05 baseline + 247 Phase 06) | 0 | 0 |
| Integration helper | `npm run test:integration-helper` | 18 (+ the Phase 04 helper tests, run in the unpacked package) | 0 | 0 |
| `npm run lint` | | — | — | **NOT RUN** (ESLint/Next not installed in the sandbox; no network for installs) |
| `npm run typecheck` | | — | — | **NOT RUN**. Substitutes that WERE run: strict `tsc` over every `src/lib/**/core/*.ts` = 0 errors; a stub-based strict check of the actions/components/pages = only errors caused by the stubs (missing React event types, `key` prop) |
| `npm run build` | | — | — | **NOT RUN** |

The `npm test` figure counts TAP tests and sub-tests together; some suites overlap (e.g. admin core and admin DB are both inside it). Please run all three NOT RUN commands on your machine before committing; the result is the final gate.

Concurrency (real parallel `psql` sessions, in `npm test`): last slot with 8 workers → exactly 1; same worker twice → 1; same launch request ×5 → charged once; one approval ×4 → reward once; Pro approval ×4 → charged once; 6 attempts → max 3 then manual review.

## 5. Known limitations and OWNER DECISIONS
1. **Lint/typecheck/build were not run** (sandbox has no Next.js toolchain). Run them first; fix any finding before commit.
2. **Pages were not exercised in a browser.** Use `docs/phase-06-manual-checklist.md`.
3. `SUPABASE_SERVICE_ROLE_KEY` must be set on the server (uploads, signing). See `env.phase06.example`.
4. `tesseract.js` is optional: `npm install tesseract.js`. Without it, screenshots go to manual review.
5. Automatic verification only where an official/public source exists: Bluesky (automatic), GitHub, Telegram (partial), YouTube (needs `YOUTUBE_API_KEY`). The other 16 networks use manual review by design (no scraping, no credentials, no CAPTCHA bypass).
6. Service-to-network mapping for Like / Comment / Share / Start Bot is **not specified**: only a disabled PROPOSED seed is provided (`supabase/seed/phase06_optional_services_PROPOSED.sql`). Decide, edit, then run it yourself.
7. Pro campaigns are charged at **approval** (not at request); an advertiser with too little balance gets a clear error when the Admin approves.
8. Worker cancel has no penalty; a rejection never returns the slot (as specified).
9. Advertisers cannot customise instructions; they see the Admin template (versioned snapshot at launch).
10. TRX price comes from CoinGecko (replaceable in `src/lib/phase06/server.ts`); the quote is recorded; EVM addresses are format-checked only (no EIP-55 checksum). Deposit addresses are entered by an Admin (none hard-coded); payment methods are seeded disabled.
11. Facebook handle and numeric `profile.php?id=` of the same person count as different identities.
12. Support tickets, notification broadcast and rule editing are **LATER** and say so in the UI.
13. 20 official logos: **OWNER** action (`docs/phase-06-logo-report.md`).
14. Real Supabase Storage signed-URL expiry and RLS on the hosted project are NOT RUN here; run the manual checklist after applying the migrations to a **staging** project first.

## 6. Production safety
No migration, seed, `db push`, `db reset`, `DROP` or `TRUNCATE` was run against Production; no `.env*` or secret was requested or read; the integration script never executes SQL. Existing Production data (20 enabled networks, the Pending Instagram submission) is untouched: the migrations are additive and the precheck is read-only.
