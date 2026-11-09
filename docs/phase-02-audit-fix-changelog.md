# Phase 02 audit-fix changelog

## Final sign-off (`al-task-phase02-final.zip`)

- **`…120900_rls_policies_grants`**: global `alter default privileges revoke execute on functions from public` (the in-schema revoke could not remove PostgreSQL's built-in PUBLIC EXECUTE); in-schema revokes for `public` and `private` now also cover `service_role`; documented exception: schema `extensions` keeps PUBLIC EXECUTE for later-installed extensions.
- **`…120800_business_functions`**: `release_expired_reservations()` and `complete_automatic_review()` raise `42501 not_authorised` unless `auth.role() = 'service_role'` (EXECUTE grants unchanged).
- **Tests**: new `12_default_acl_and_trusted_role_checks.test.sql` (22: `pg_default_acl`, probe function/table, accidental-GRANT simulation, `code_hash` visibility); 04 / 08 now send the `service_role` JWT claim when calling the two trusted functions. Total 478 assertions.
- **`tests/manual/two-session-concurrency.sh`**: now asserts and exits non-zero on failure (exit codes of both sessions, measured wait times, exact error codes, final reservation/account/campaign state); refuses hosted-Supabase-looking connections, requires `CONFIRM_DISPOSABLE_DB=yes`, refuses a non-fresh database.
- **Docs**: architecture §14 and corrected `code_hash` / service_role statements; permission matrix and RLS matrix regenerated; zero-post network defaults documented as a configurable business rule; report rewritten.

---

Applied to the existing migrations (Phase 02 was never applied remotely). Executed only on a scratch PostgreSQL 16 — see `phase-02-report.md` for exactly what ran.

## Final security audit v2 (`al-task-phase02-audit-final-v2.zip`)

### Migrations (edited in place, order and names unchanged)
- **`…120300_networks_services`**: `networks.min_public_posts smallint not null default 3` + CHECK 0..10.
- **`…120400_network_accounts`**: new append-only table `network_account_evidence` (+ trigger deriving owner, identity match, required posts; generated `meets_requirements`); `guard_network_account_update` now SECURITY DEFINER and refuses `verified` without qualifying evidence; new `una_guard_insert` (accounts always start `pending`).
- **`…120600_campaigns_tasks`**: CHECK `campaigns_completed_iff_full`; `guard_campaign_immutability` (SECURITY DEFINER) now limits `submitted_count` growth to real submissions, active campaigns and capacity, and blocks `completed` unless full; deferred constraint trigger `campaigns_closed_no_active_reservations`; `guard_reservation_update` requires a submission for `completed`; new `ts_guard_reservation` (submission needs active unexpired reservation on an active campaign) and deferred `ts_count_consistent`; `enforce_reservation_capacity` / `guard_reservation_update` made SECURITY DEFINER.
- **`…120800_business_functions`**: new `record_network_account_evidence`; `admin_review_verification` (approve) and the verification-attempt trigger require qualifying evidence.
- **`…120900_rls_policies_grants`**: `grant all … to service_role` replaced by least-privilege (revoke all incl. default privileges; SELECT on tables; 3 INSERT grants; EXECUTE on 3 functions); evidence table policies and grant; EXECUTE grant for the evidence function.
- **`seed.sql`**: `min_public_posts` per network (0 for Discord, Telegram, MAX, Spotify — proposed, needs owner confirmation).
- Not changed: `…120100`, `…120200`, `…120500`, `…120700`, `…121000`.

### Tests
- Existing 03/06/08 adapted (evidence before verification; direct `service_role` writes now fail on privileges, owner-level guards still tested); fixtures in 04/07/08/09 now insert accounts as `pending`, add evidence, then verify.
- New `10_verification_evidence.test.sql` (39) and `11_service_role_and_capacity_protection.test.sql` (68). Total 456 shim assertions (347 before).
- New `tests/manual/two-session-concurrency.sh` (executed, 4 scenarios); README updated.

### Docs
All four required docs updated/regenerated; new `phase-02-permission-matrix.md`; policy count corrected to 99 (not 97); service_role executor descriptions corrected.

---

## Final audit round (`al-task-phase02-audit-final.zip`)

### Migrations
- **`…120600_campaigns_tasks`**
  - `private.guard_reservation_update()` (trigger `tr_guard_update`, BEFORE UPDATE) now also enforces: `reserved_at` immutable (`reservation_reserved_at_is_immutable`); `expires_at` may only be shortened, never extended, on active and non-active rows (`reservation_expiry_cannot_be_extended`); non-active statuses stay final, so a reservation can never become `active` again (`Reservation status <x> is final`). Allowed transitions: `active → completed / expired / cancelled / released` (and `active → active` with a shorter expiry). The guard takes no locks, so the campaign → reservation lock order is unchanged.
  - `private.enforce_reservation_capacity()` (BEFORE INSERT) gained one check: an active reservation cannot have a future `reserved_at` (`reservation_cannot_start_in_future`); with CHECK `tr_validity_window` this keeps every new hold ≤ 30 minutes. The existing capacity check and campaign-first lock are unchanged.
  - Pro network documentation: header/inline comments and `COMMENT ON COLUMN pro_campaign_details.network_id` now describe the real semantics (effective network = `coalesce(pcd.network_id, services.network_id)`). Logic unchanged.
  - New `COMMENT ON COLUMN` for `task_reservations.reserved_at` / `expires_at`; table comment extended.
- **`…120400_network_accounts`**: `private.guard_network_account_update()` also freezes `account_username`, `account_url` and `created_at` (NULL ↔ value changes included). Status machine, `verified_at`, `unlinked_at` unchanged, so verification and unlink workflows are unaffected.
- **`…120800_business_functions`**: comments only (effective-network wording in `get_available_tasks` and `reserve_task`). No logic change; campaign eligibility is untouched.
- No new tables, columns, indexes, triggers, policies or grants. `…120900_rls_policies_grants` and the other migrations are unchanged.

### Tests (previous round: written then, NOT executed at that time — all 11 files were executed in v2, see phase-02-report.md)
- `04`: the expiry fixture no longer back-dates `reserved_at`; worker 101's C1 reservation is inserted 25 minutes in the past and expired by shortening `expires_at`. plan 70 (unchanged).
- `06`: +9 (username / URL / identifier immutability incl. `service_role`, workflow still works, identity intact afterwards). plan 18 → 27.
- `08`: fixtures converted to the new rules (insert aged rows; shorten to expire) and +40 assertions (37 in the new time-integrity sections, 3 fixture/shortening assertions in the existing flow): `reserved_at` immutable (back/forward), `expires_at` not extendable (+1 s, restore after shortening, completed/expired rows, owner and `service_role`), safe shortening (still holds a slot, still submittable, CHECK keeps `> reserved_at`), expired reservation cannot be reactivated or extended to overbook a full campaign, full lifecycle matrix, insert-window checks. plan 30 → 70. Sequential tests are labelled sequential; real two-session procedures stay in `tests/manual/README-concurrency.md` (new §4).
- `09`: +7 (inherited service network, general Pro has no network, enforcement for a worker without a verified account). plan 34 → 41.
- Total assertions written: 347 (was 291).

### Docs
`database-architecture.md` (§9.1, §9.4, §9.5 table, new §9.8), `database-erd.md`, `rls-policy-matrix.md` (final-round notes + one open question), `phase-02-report.md` (rewritten for this round), `tests/manual/README-concurrency.md`, this file.

---

## Earlier audit-fix round (six original issues)

## Migrations
- **`…120300_networks_services`**: removed `services.review_mode`; `service_instruction_templates` gained `created_by`, trigger `sit_guard_immutable` (only true→false on `is_active`), `sit_no_delete`, index `sit_created_by_idx`; `set_template_version` now locks the service row (`FOR NO KEY UPDATE`).
- **`…120400_network_accounts`**: unique partial index `una_one_live_per_user_network`; trigger `una_guard_update` (identity immutable, `rejected`/`unlinked` final, `verified` → `unlinked` only).
- **`…120600_campaigns_tasks`**: CHECK `campaigns_review_mode_by_type` (replaces `campaigns_pro_manual`); `pro_campaign_details.network_id` + `pcd_guard` + `pcd_network_idx`; `private.campaign_held_slots`, `tr_enforce_capacity`, `tr_guard_update`, `tr_id_campaign_worker_key`, `tr_campaign_active_expiry_idx`; `task_submissions.proof_screenshot_path NOT NULL`, `ts_screenshot_present`, `ts_screenshot_path_shape`, `ts_note_length`, `ts_screenshot_path_key`, composite FK `ts_reservation_matches`, trigger `ts_guard_review_mode` (replaces `ts_proof_present`).
- **`…120800_business_functions`**: `submit_network_account` (two distinct duplicate errors); `launch_campaign` (always automatic); `get_available_tasks` (held slots, `network_id`, Pro network, hides own live reservation); `reserve_task` (campaign-first lock order, stale sweep, capacity); `submit_task` (mandatory screenshot, `campaign_completed` cancellation, error mapping); `release_expired_reservations` (`SKIP LOCKED`, id order); `get_my_tasks` (Pro network); new `admin_save_instruction_template`.
- **`…120900_rls_policies_grants`**: templates read-only for the API (column-limited SELECT, `sit_insert`/`sit_update` removed); EXECUTE grant for `admin_save_instruction_template`.

## Tests
Updated `01` (+9), `04` (Pro helper, screenshots); new `06`, `07`, `08`, `09`; new `tests/manual/README-concurrency.md`.

## Docs
`database-architecture.md` (§9, assumptions A-06/A-10/A-13), `database-erd.md`, `rls-policy-matrix.md`, `phase-02-report.md`, this file.
