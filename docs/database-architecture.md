# AL Task — Database Architecture (Phase 02)

Single Supabase PostgreSQL database. Everything below is implemented by the 10 migrations in `supabase/migrations/`. **Counts below were measured on a scratch PostgreSQL 16 database built from the final files (not on Supabase):** 39 tables, 1 view, 26 enum types, 26 public + 46 private functions (55 SECURITY DEFINER), 71 foreign keys, 28 unique + 106 check constraints, 160 indexes, 74 triggers, **99 RLS policies** (an earlier hand-edited note said 97; that was wrong — `sit_insert`/`sit_update` were removed but `nae_select_own`/`nae_select_admin` were added, net 99).

## 1. Design principles

- **`public` schema = API surface; `private` schema = internals.** Helpers, trigger functions and the ledger writer live in `private` and are not callable by API roles (only the 5 helpers RLS needs are).
- **Deny by default.** All privileges are revoked from `public`/`anon`/`authenticated`, then granted explicitly (column-level where it matters). RLS is enabled on every table. `anon` has nothing.
- **No direct write path for sensitive state.** Money, admin membership, campaign lifecycle, task review, verification outcomes: only `SECURITY DEFINER` functions (fixed `search_path = ''`, objects fully qualified, actor from `auth.uid()`).
- **Exact money.** All amounts are `numeric` (`numeric(20,8)` ledger/wallet, `numeric(12,4)` per-1000 prices, `numeric(12,2)` deposit/withdrawal requests). No floating point anywhere (tested).
- **Immutable history.** Ledger, audit log, task reviews, support messages, exchange-rate quotes, verification attempts and verification evidence are append-only by trigger — even `service_role` and the table owner cannot update/delete them.
- **`service_role` is least-privilege (v2).** It bypasses RLS, so it has SELECT on all tables, INSERT on only three, no UPDATE/DELETE/TRUNCATE anywhere and EXECUTE on three RPCs. Business-critical invariants are also enforced by triggers/constraints for every writer. Full table-by-table matrix: `docs/phase-02-permission-matrix.md`.
- **No extensions.** `gen_random_uuid()` and `sha256()` are built in.
- **Financial history is never cascade-deleted** (`ON DELETE RESTRICT`).

## 2. Migrations (apply in this order)

| # | File | Contents |
|---|---|---|
| 1 | `20261105120100_foundation_schemas_enums` | `private` schema, 26 enums, `set_updated_at`, `prevent_mutation`, `generate_code`, `normalize_network_identifier` |
| 2 | `20261105120200_profiles_roles_admin` | `profiles`, `user_roles`, admin roles/permissions/membership, authorization helpers, 4 predefined roles + 43 permissions |
| 3 | `20261105120300_networks_services` | `networks` (+`min_public_posts`, v2), `services`, `service_instruction_templates` |
| 4 | `20261105120400_network_accounts` | `user_network_accounts`, verification requests and attempts, `network_account_evidence` (v2) |
| 5 | `20261105120500_wallet_payments` | `wallets`, `wallet_transactions`, ledger writer, `payment_methods`, `exchange_rate_quotes`, `deposit_requests`, `withdrawal_requests`, `auth.users` signup trigger |
| 6 | `20261105120600_campaigns_tasks` | `campaigns`, `campaign_targeting`, `pro_campaign_details`, `task_reservations`, `task_submissions`, `task_reviews`, `task_issue_reports` |
| 7 | `20261105120700_support_content_audit` | support, notifications, announcements, guides, versioned rules, achievements (+12 tier definitions), `site_settings`, `admin_activity_logs`, audit triggers |
| 8 | `20261105120800_business_functions` | all RPC / privileged functions and business-rule triggers |
| 9 | `20261105120900_rls_policies_grants` | revokes, grants, RLS enable, 99 policies, EXECUTE grants |
| 10 | `20261105121000_analytics_views` | `network_catalog` view, `admin_analytics_summary()` |

Order is dependency-driven (content/notification tables precede the functions that notify). `supabase/seed.sql` loads the 20 networks only.

## 3. Tables and purpose

**Identity & admin** — `profiles` (1:1 with `auth.users`, personal data, never public; username unique case-insensitively), `user_roles` (worker/advertiser; both granted at signup), `admin_roles`, `admin_permissions`, `admin_role_permissions`, `admin_user_roles` (admin membership, separate from user roles), `admin_activity_logs` (append-only audit trail with role codes, before/after, request metadata).

**Catalogue** — `networks` (20 seeded), `services` (per network; prices admin-managed, none seeded), `service_instruction_templates` (versioned; one active per service).

**Verification** — `user_network_accounts` (live-unique per `(network, normalized identifier)`; unlink keeps history), `network_account_verification_requests` (hashed bio code, expiry, `attempts_used` 0–3), `network_account_verification_attempts` (append-only, screenshot *paths* only).

**Money** — `wallets` (one per user: available, reserved, lifetime earned/deposited/spent/withdrawn), `wallet_transactions` (immutable ledger), `payment_methods` (3 distinct asset/network combinations; deposit address is configuration), `exchange_rate_quotes` (10-minute TRX/USD lock), `deposit_requests`, `withdrawal_requests`.

**Campaigns & tasks** — `campaigns` (price + instruction snapshots), `campaign_targeting` (country/city/gender), `pro_campaign_details`, `task_reservations` ("In Progress", 30 min), `task_submissions`, `task_reviews`, `task_issue_reports`.

**Engagement & content** — `support_tickets`, `support_messages`, `notifications` (8 event types), `announcements`, `announcement_reads`, `guide_categories`, `guides`, `platform_rules` + `platform_rule_versions`, `achievement_definitions`, `user_achievements`, `site_settings`.

## 4. Business rules → where they are enforced

| Rule | Enforcement |
|---|---|
| One profile per auth user, wallet and both app roles created automatically | `on_auth_user_created` trigger → `private.handle_new_user()` |
| Admin rights cannot be self-assigned | No INSERT/UPDATE/DELETE grant on `admin_user_roles`; only `admin_assign_role` (needs `admin_security.manage`; `super_admin` only by a Super Admin). Last Super Admin cannot be removed. No Super Admin is seeded. |
| Launch charges full cost atomically | `launch_campaign`: wallet debit + campaign insert in one transaction; idempotent on `p_request_id` |
| Launched campaign cannot be edited; snapshots final | no UPDATE grant + `guard_campaign_immutability` trigger; `budget_total = quantity × price / 1000` CHECK |
| One live account per worker per network | partial unique index `una_one_live_per_user_network` on `(user_id, network_id)` for `pending`/`manual_review`/`verified` (§9.1) |
| Quantity 1–10,000; `submitted_count ≤ quantity` | CHECK constraints |
| Template change never alters launched campaigns | instructions copied into `instructions_snapshot` at launch; template revisions are immutable and edits create a new revision (§9.6) |
| No refund on cancel / removal | `private.close_campaign` makes no wallet movement; `unspent_amount_at_close` recorded for reporting only |
| One active In Progress task per worker | partial unique index `tr_one_active_per_worker` |
| 30-minute reservation; expired ones never hold capacity | CHECK on window; `private.campaign_held_slots()` ignores expired rows; `reserve_task` frees the caller's stale reservation; `release_expired_reservations()` for cron (§9.4) |
| A worker submits a campaign once | `UNIQUE (campaign_id, worker_id)` on `task_submissions` |
| Slot used at submission; rejection does not restore; approval does not recount; completes at quantity | `submit_task` locks campaign then reservation, increments once, completes at quantity and cancels leftover reservations (`campaign_completed`); `submitted_count` can never decrease (trigger) |
| Every submission has exactly one screenshot path; note optional | `proof_screenshot_path NOT NULL` + CHECKs + unique index; `submit_task` raises `proof_screenshot_required` (§9.2) |
| Never "Paid" before credit | CHECK `ts_paid_has_credit`; approval credits the ledger in the same transaction |
| Regular = automatic review, Pro = manual | CHECK `campaigns_review_mode_by_type`; `launch_campaign` hard-codes `automatic`; no review mode on `services`; `guard_submission_review_mode` trigger (§9.3) |
| 10 distinct reports remove a campaign | `report_task_issue` (row lock, unique `(reporter, campaign)`) → `removed_multiple_reports`, other reservations cancelled, no refund; reporter's own reservation released |
| Max 3 automatic verification attempts, then manual review | `verification_attempt_before_insert` trigger + CHECKs |
| One external network account ↔ one AL Task user | partial unique index `una_live_identifier_key` on `(network_id, normalized_identifier)` for live statuses |
| Withdrawal minimum on **gross**; fee deducted; rejection → $1 penalty, rest returned | `request_withdrawal`, `admin_reject_withdrawal` (separate `withdrawal_release` and `withdrawal_penalty` ledger rows) |
| TRX quote locked 10 min | `erq_lock_window` CHECK; `create_deposit_request` requires an unexpired, matching, unused quote |
| Admin must verify deposits; cannot approve own | `admin_review_deposit` (permission + self-review block) |

## 5. Financial ledger design

`wallet_transactions` is append-only with a **sign pattern CHECK per type** (`deposit_credit`, `campaign_charge`, `worker_reward_credit`, `withdrawal_hold`, `withdrawal_payout`, `withdrawal_release`, `withdrawal_penalty`, `admin_adjustment`), unique `reference`, unique `idempotency_key`, and `*_after` balances. The only writer is `private.apply_wallet_transaction()`: it locks the wallet row, replays idempotently (conflicting replays raise), refuses negative balances, inserts the entry and updates the wallet. A guard trigger on `wallets` rejects any balance change made outside it. Withdrawal money path: `available → reserved` (hold) → `reserved → paid out` (complete) or `reserved → available` minus penalty (reject).

## 6. Privileged functions

See `docs/rls-policy-matrix.md` for the generated list with executors. Every function has a `COMMENT` stating its purpose (checked by test). Private helpers: `apply_wallet_transaction`, `close_campaign`, `finalize_submission`, `create_notification`, `log_admin_activity`, `award_achievements`, guards and trigger functions — none executable by API roles.

## 7. Indexes

150 indexes: every foreign key is indexed (partial where the column is mostly NULL); plus partial indexes for hot paths (active campaigns by launch time, active reservations, open verification requests, unread notifications) and the uniqueness indexes above.

## 8. Documented assumptions (rules not specified in the brief)

- **A-03** Advertiser price per 1000 = worker reward + platform commission (CHECK on services and campaigns).
- **A-04** Default admin permission sets (finance/support/moderator) are a starting point; Super Admin can edit them. Super Admin implicitly holds every permission.
- **A-05** Verification code expiry is stored per request; its length is chosen by the server that creates requests (not fixed in SQL).
- **A-06** `get_available_tasks` / `reserve_task` require a **verified** account on the campaign's network (the purpose of verification). This now also applies to a **network-specific Pro** campaign (assumption made in the audit fix: a Pro task tied to a network needs the same proof of account as a regular one). General Pro campaigns need no account. Revisit in the Available Tasks phase.
- **A-07** A worker cannot work or report their own campaign; an admin cannot review their own deposit, withdrawal, verification, submission, or adjust their own wallet.
- **A-08** Tasks of a disabled service/network are hidden from workers.
- **A-09** USDT is treated 1:1 with USD; only TRX needs a quote.
- **A-10** (REVISED by the audit fix) Network accounts are normalised to the last URL path segment / username (heuristic). A worker may hold **only one live account per network** (confirmed business rule); uniqueness is also global per `(network, identifier)`. The earlier "a user may link several accounts to one network" statement is withdrawn.
- **A-11** An unlinked/rejected account releases its identifier for linking again.
- **A-12** Withdrawal network fee and deposit addresses are **not seeded**; all payment methods start disabled. Withdrawal fee defaults to 0 — an admin must set it before enabling withdrawals.
- **A-13** Pro campaigns: schema, optional network association and review flow exist; a Pro *launch* function (pricing rules for Pro) is deferred to the Pro Campaigns phase. Until then Pro campaigns are created by the trusted server (`service_role`) and tests use a fixture helper.
- **A-14** Revenue = platform commission on **paid** submissions; slots used by rejected submissions are reported separately (`rejected_slot_value`) and assigned to nobody.
- **A-15** Users see only the *current published* version of a rule; admins see history.

## 7a. Operating notes

- **First Super Admin**: after creating your account, run once in the Supabase SQL editor (as postgres):
  `insert into public.admin_user_roles (user_id, role_id) select '<your auth user id>', id from public.admin_roles where code = 'super_admin';`
- **Seed**: `supabase db push` does not run `seed.sql`; load the 20 networks once when the live deployment is approved.
- Verification requests, exchange-rate quotes and automatic verification attempts are created by the trusted server (`service_role`, the only direct INSERTs it has); the bio code is generated and hashed there (store `sha256` hex only). Verification evidence is recorded with `record_network_account_evidence` (§10) *before* a `matched` attempt or an approval can verify the account.
- `network_account_verification_requests.code_hash`: `anon` and `authenticated` have **no** SELECT on this column (select explicit columns, never `*`, on that table). The trusted `service_role` **can** read it, because it has SELECT on every table and needs the hash to compare the bio code; it still cannot UPDATE the table. Asserted by test 12.
- Every admin RPC call is audited, including idempotent replays (which move no money).

## 9. Audit-fix changes (Phase 02, applied to the existing migrations — no extra corrective migration)

**9.1 One live account per worker per network.** `network_account_status` has five values: `pending`, `manual_review`, `verified`, `rejected`, `unlinked` (there is no `suspended`). *Active (slot-reserving)* = `pending` (submitted, check not finished — releasing it early would let a worker queue several accounts), `manual_review` (Admin still deciding), `verified` (linked). *Released* = `rejected`, `unlinked`. A restricted/suspended **user** (`profiles.account_status`) does not change the network-account status, so their linked accounts keep the slot until properly unlinked. Enforced by unique partial index `una_one_live_per_user_network (user_id, network_id)`; the global identifier index `una_live_identifier_key` is unchanged and uses the same predicate. `submit_network_account` now distinguishes `network_slot_already_used` (worker already has the slot) from `network_account_already_linked` (identifier taken by anyone). Trigger `una_guard_update`: owner, network, `normalized_identifier`, **`account_username`, `account_url`** and `created_at` are immutable after creation (so the displayed identity cannot drift from the normalized identity, for every writer including `service_role`; NULL → value and value → NULL count as changes); `rejected`/`unlinked` final; `verified` can only go to `unlinked`. `status`, `verified_at`, `unlinked_at` stay writable, so the verification and unlink workflows are unchanged.

**9.2 Mandatory screenshot.** `task_submissions.proof_screenshot_path` is `NOT NULL`; CHECKs require non-blank, ≤1024 chars, no control characters, no `..` segment, no leading `/`; unique index so one file backs one submission; `proof_note` stays optional (≤2000 chars, new cap). `submit_task(uuid, text, text default null)` raises `proof_screenshot_required` before locking anything. The 5 MB limit is **not** a SQL concern (Storage/upload config, later phase). A composite FK now forces `(reservation_id, campaign_id, worker_id)` to match the reservation.

**9.3 Review mode.** Regular ⇒ automatic, Pro ⇒ manual by CHECK `campaigns_review_mode_by_type` (replaces `campaigns_pro_manual`). `services.review_mode` was **removed** (it was an editable setting that could leak into Regular campaigns; dropping it is the only way it can never override the rule — this is a design decision you can reverse). `launch_campaign` hard-codes `automatic`. `submit_task` derives the initial status from `campaign_type`; trigger `guard_submission_review_mode` rejects any other combination on insert, for every writer.

**9.4 Reservation capacity and locking.** Capacity = `quantity_total − submitted_count − unexpired active reservations`. `private.campaign_held_slots(campaign)` counts only `status='active' AND expires_at > now()`. `get_available_tasks` subtracts held slots, hides full campaigns and the worker's own live reservation, and returns `network_id`. `reserve_task` locks the target campaign (plus the campaign of the caller's own stale reservation, in ascending id order) **before** touching reservations, sweeps the caller's stale reservation, then checks capacity. Trigger `tr_enforce_capacity` repeats the check under the campaign lock for every writer. **Global lock order: campaigns (ascending id) → task_reservations**, used by `reserve_task`, `submit_task`, `close_campaign`/`cancel_campaign`, `report_task_issue`; `release_expired_reservations` uses `FOR UPDATE SKIP LOCKED` in id order. When a campaign reaches its quantity, `submit_task` cancels remaining active reservations with `release_reason = 'campaign_completed'`. **Time integrity (final audit round):** held capacity can only grow by INSERTing an active reservation (capacity-checked above). `tr_guard_update` (`private.guard_reservation_update`) makes every UPDATE unable to grow it: identity and `reserved_at` are immutable; `expires_at` can only be **shortened**, never extended (also on non-active rows); `active → completed/expired/cancelled/released` is allowed and every non-active status is final (never back to `active`). This closes the gap where a table writer (`service_role` has `ALL`) could extend an expired-but-unswept reservation after another worker had taken the freed slot, breaking `submitted_count + unexpired active reservations ≤ quantity_total`. The guard compares OLD/NEW only (no locks), so the campaign → reservation lock order is untouched. The insert trigger additionally rejects a future `reserved_at`, which together with CHECK `tr_validity_window` keeps the 30-minute maximum for every new hold. A shortened `expires_at` must still be `> reserved_at` (CHECK). Chosen design: *monotonic non-increasing expiry* rather than a fully immutable expiry, so an operator can still force-expire a hold. **Expired-but-unswept rows are harmless**: they hold no capacity, are hidden from `get_my_tasks`, and are swept by the owner's next `reserve_task` or by the service-role sweeper.

**9.5 Pro campaign network.** `pro_campaign_details.network_id uuid null references networks` is an OPTIONAL **explicit** network. The **effective network** of a Pro campaign is `coalesce(pro_campaign_details.network_id, services.network_id)` — the exact expression used by `get_available_tasks`, `reserve_task` and `get_my_tasks`:

| `pcd.network_id` | campaign `service_id` | Effective network | Who can see / reserve it |
|---|---|---|---|
| set | any (must equal the service's network if a service exists) | `pcd.network_id` | workers with a **verified** account on it (network must be enabled) |
| NULL | set | **inherited** from the service | workers with a verified account on the service's network |
| NULL | NULL | none (general Pro campaign) | every active worker; `network_id` is returned as NULL |

So `NULL` does **not** by itself mean "no network": it means no *explicit* network. Trigger `pcd_guard`: details only for Pro campaigns; if both an explicit network and a service network exist they must match; the column never changes after insert (any change, including NULL → value, is refused) and is not in the API column grants. This round changed comments and documentation only; the eligibility queries and the guard logic are untouched. This introduces no reporting or engagement workflow for third-party platforms.

**9.6 Instruction template versioning.** `service_instruction_templates` rows are immutable revisions `(service_id, version)`; the only allowed UPDATE is retiring a revision (`is_active` true→false); re-activation and DELETE are refused for every role. Exactly one current revision per service (`sit_one_active_per_service`). Editing = `public.admin_save_instruction_template(service, title, instructions)` (permission `services.manage`): locks the service row (`FOR NO KEY UPDATE`), retires the current revision, inserts the next version, returns the id; identical content returns the current id without a new revision. `created_by` records the admin (not readable through the API). The API role has **no** INSERT/UPDATE on this table (policies `sit_insert`/`sit_update` removed). Launched campaigns keep `instructions_snapshot`, `instructions_version` and the FK to the exact revision.

**9.7 Count history.** Original build: 38 tables / 99 policies / 66 FKs. Audit-fix rounds (statically estimated at the time): 97 policies, 68 FKs. **Final audit v2, measured:** 39 tables (+`network_account_evidence`), 99 policies, 71 FKs, 160 indexes, 74 triggers, 26 public / 46 private functions. See §10–§12 for the v2 changes.

**9.8 Final audit round (reservation time integrity, Pro network semantics, account identity).** (1) `guard_reservation_update` now protects `reserved_at` / `expires_at` / re-activation (§9.4); the insert trigger rejects a future `reserved_at`. (2) Pro network semantics documented as above (§9.5). (3) `guard_network_account_update` additionally freezes `account_username`, `account_url`, `created_at` (§9.1). No new tables, columns, indexes, triggers or grants; two existing guard functions were replaced in place and one existing trigger function (`enforce_reservation_capacity`) gained one check, so the §9.7 counts are unchanged. Tests: `04` (fixture), `06` (+9), `08` (fixtures + 40 new), `09` (+7) — written, **not executed**.


## 10. Network account verification requirements (final audit v2)

**Requirements (AL Task rule):** (1) profile photo exists, (2) profile is public, (3) at least `networks.min_public_posts` public posts exist (default **3**), (4) the account identity that was inspected matches the submitted account.

**Who proves what.** The Worker only *declares* (1) and (2) at submission (`user_network_accounts.declared_profile_photo/public` — a declaration, never proof, and never a post count). Proof is a row in the append-only table `network_account_evidence`, written **only** by `public.record_network_account_evidence(account, photo, public, post_count, observed_identifier, screenshot_path)`, which accepts the trusted server (`service_role` JWT role, no user) or an Admin with `verification.review` (never the owner of the account), and nobody else. The table has no INSERT grant for any API role. A BEFORE INSERT trigger derives `user_id`, `required_public_posts` (snapshot of the network value at that moment) and `identity_matches` (`normalize_network_identifier(observed)` equals the account's identifier), so even a direct owner insert cannot state them. `meets_requirements` is a generated column: photo ∧ public ∧ identity ∧ `public_post_count ≥ required_public_posts`.

**Enforcement.** `guard_network_account_update` refuses any move to `verified` unless a qualifying evidence row exists (`verification_evidence_required`), for every writer. `una_guard_insert` forces new accounts to start `pending`, so `verified` cannot be inserted directly. A bio-code `matched` attempt (verification-attempt trigger) and `admin_review_verification(approve)` both check for qualifying evidence first. Rejecting needs no evidence. Evidence can only be added while the account is `pending` or `manual_review`.

**Replacement.** `rejected` and `unlinked` release the slot (partial unique index `una_one_live_per_user_network` on `(user_id, network_id)` covers only `pending`, `manual_review`, `verified`; global uniqueness of `(network_id, normalized_identifier)` is unchanged). Evidence belongs to one account row, so a replacement account needs its own evidence.

**Network-specific exception (proposed default, needs owner confirmation).** `networks.min_public_posts` (0..10). The seed sets **0** for Discord, Telegram, MAX (messengers — a personal account has no public post feed) and Spotify (a profile shows playlists/followers, not posts); the other 16 networks require 3. Photo, public profile and identity are still required everywhere. An Admin with `networks.manage` can change the value; each evidence row keeps the value it was judged by. The seed is not run by `supabase db push`.

**Not implemented (by design):** the database does not inspect external platforms; the post count is whatever trusted logic or an Admin observed. Automated checking and the evidence screenshots live in later phases.

## 11. service_role and write protection (final audit v2)

1. **Privileges.** Migration 9 revokes Supabase's default ALL on tables, sequences and functions from `service_role` (including default privileges for future objects) and grants back: SELECT on all tables; INSERT on `exchange_rate_quotes`, `network_account_verification_requests` (`user_network_account_id, user_id, code_hash, expires_at`), `network_account_verification_attempts` (`request_id, screenshot_path, result, failure_reason`); EXECUTE on `release_expired_reservations`, `complete_automatic_review`, `record_network_account_evidence`. The earlier `grant all on all tables … to service_role` is gone. The previously documented "service_role executes only 2 functions" was inaccurate: before v2 service_role could in fact execute every public function through Supabase's default privileges (they failed on `auth.uid()`); now it cannot.
2. **Trigger functions** that read other tables or call `private` helpers are SECURITY DEFINER with `search_path = ''` (campaign/reservation/submission guards, account guard, evidence trigger), so they behave the same for every writer. PostgreSQL checks EXECUTE on a trigger function only at `CREATE TRIGGER`, so API roles need no EXECUTE on them.
3. **Invariants for every writer (table owner included).**
   - `campaigns.submitted_count` can only rise to the number of real `task_submissions`, only while the campaign is `active`, and never so that `submitted_count + unexpired active reservations > quantity_total` (`campaign_capacity_exceeded`); never decreases.
   - `completed` only when full (`campaign_not_full`; CHECK `campaigns_completed_iff_full`); terminal statuses are final.
   - A non-active campaign may not keep active reservations — deferred constraint trigger, checked at COMMIT so the closing function can cancel them first with its own reason.
   - A submission needs the worker's own `active`, unexpired reservation on an `active` campaign (`reservation_not_active`), and at COMMIT `submitted_count` must equal the number of submissions (`submitted_count_mismatch`, deferred).
   - A reservation can become `completed` only if a submission for it exists.
   - Reservation capacity at INSERT (`tr_enforce_capacity`), `reserved_at`/`expires_at` integrity, review mode by campaign type, screenshot shape: unchanged from earlier rounds.
4. **Wallets / ledger / deposits / withdrawals / roles / account status:** no direct write for `service_role`; only SECURITY DEFINER functions (ledger guard trigger and append-only triggers still apply).
5. **Trusted-RPC role check.** `complete_automatic_review` and `release_expired_reservations` rely on the EXECUTE grant only (no in-function role check). `record_network_account_evidence` is executable by `authenticated` (admin path), so it checks the caller itself.

## 12. Reservation lifecycle (final audit v2 summary)

`reserve_task` (campaign row lock → capacity check) creates an `active` reservation with a 30-minute window; it holds one slot only while `status='active' AND expires_at > now()`. Outcomes: **completed** (`submit_task` inserts the submission, marks the reservation completed, increments `submitted_count` once, in that order, under the campaign lock); **expired** (clock passes `expires_at`; holds nothing immediately; `release_expired_reservations` or the next `reserve_task` by the same worker marks it); **cancelled** (campaign cancelled / removed / completed, with reasons such as `campaign_completed`); **released** (worker releases / issue report). `expires_at` can only be shortened, `reserved_at` never changes, final statuses cannot be re-activated. Because capacity is `submitted + held ≤ quantity`, a campaign reaching `quantity` has no unexpired holders; the `campaign_completed` cancellation therefore only ever clears expired-but-unswept rows (verified in the two-session scenario 4).

## 13. Pro campaign network inheritance (clarified)

Effective network of a Pro campaign = `coalesce(pro_campaign_details.network_id, services.network_id)` — an explicit `network_id` wins; if NULL the network is **inherited from the service** when the campaign has one; only NULL + no service means a *general* Pro campaign (no network, visible to every active worker, `network_id` NULL in results). Details in §9.5.

## 14. Final sign-off changes

**14.1 Default function privileges (critical fix).** PostgreSQL gives `PUBLIC` EXECUTE on every new function by a built-in default that has no `pg_default_acl` row. `alter default privileges in schema public revoke all on functions from anon, authenticated` cannot remove it. Migration 9 now runs the **global** statement `alter default privileges revoke execute on functions from public` (for the migration role, all schemas) plus in-schema revokes from `public`, `anon`, `authenticated`, `service_role` for `public` and `private`. A newly created function in `public` or `private` is therefore executable by its owner only; every API-exposed function needs an explicit GRANT. **One documented exception:** schema `extensions` (if it exists) keeps PUBLIC EXECUTE for functions of extensions installed later, because Supabase relies on that and otherwise e.g. a later `CREATE EXTENSION` would silently break callers; it never applies to `public`/`private`. Scope: defaults of the role that runs the migrations (`postgres`); defaults owned by other roles (e.g. `supabase_admin`) are not changed by this migration. Tested in `12_default_acl_and_trusted_role_checks.test.sql` (reads `pg_default_acl`, creates probe function/table, checks existing functions).

**14.2 Trusted functions: two independent locks.** `complete_automatic_review` and `release_expired_reservations` have (1) EXECUTE granted to `service_role` only and (2) an in-function check `auth.role() = 'service_role'` (JWT role claim; otherwise `42501 not_authorised`). Test 12 grants EXECUTE to `anon`/`authenticated` by mistake and shows the function still refuses them, and also refuses the database role `service_role` when the JWT claim says otherwise. **Operational consequence:** a scheduled job that runs these as a plain database user (e.g. `pg_cron` as `postgres`) now fails; set the claim first, e.g. `select set_config('request.jwt.claims', '{"role":"service_role"}', true);` in the job, or call them through the API with the service key. `record_network_account_evidence` has its own caller check (§10).

**14.3 Network post defaults are a configurable business rule.** `networks.min_public_posts` (0..10) is data, not code. The seed sets 0 for Discord, Telegram, Spotify and MAX and 3 for the other 16; an authorised Admin (`networks.manage`) can change any value later. The three other checks (profile photo, public profile, identity match) are mandatory on every network, including the zero-post ones.
