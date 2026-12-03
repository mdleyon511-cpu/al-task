# Phase 07 — database

## Migrations (apply in this order; each is its own transaction)
1. `20261201120000_phase07_support_status_enum.sql` — adds enum values `in_progress`, `waiting_for_user`, `resolved` (must commit before use; hence a separate file).
2. `20261201120100_phase07_support_helpdesk.sql` — columns, tables, constraints, indexes, permissions, transition function, guard/message triggers, 15 public functions, privileges.
3. `20261201120200_phase07_support_storage.sql` — private bucket `support-attachments` (5 MB, png/jpeg/webp) and two SELECT-only storage policies. It prints a notice and does nothing if the Storage schema is absent. No INSERT/UPDATE/DELETE policy exists: uploads are server-only.

Also shipped: `supabase/prechecks/phase07-precheck.sql` (read-only), `supabase/rollback/20261201120000_phase07_rollback.sql` (never run automatically; read its header: it drops the three new tables and the new columns).
No seed is required: the permissions and their role grants are inserted by migration 2 (`on conflict do nothing`).

## Objects
- `support_tickets` (+ `ticket_number` from sequence starting 1000, `category`, `description`, `priority`, `assigned_to`, `resolved_at`, `create_key`, `last_user_message_at`, `last_admin_reply_at`, `reopened_count`; `panel_role` = Worker/Advertiser mode). Unique `(user_id, create_key)` makes ticket creation idempotent.
- `support_messages` (+ `idempotency_key`, unique per ticket+sender; `created_at` default `clock_timestamp()` for stable ordering). Still append-only.
- `support_internal_notes`, `support_attachments`, `support_ticket_events`: new, append-only (trigger), RLS enabled, **no grants for anon/authenticated**; policies exist as defence in depth.
- Indexes: owner, status, category, priority, assignee, created, updated, unresolved (partial), message lookup, event lookup, attachment lookup.

## Functions (all SECURITY DEFINER, `search_path = ''`, EXECUTE for `authenticated` only, actor always `auth.uid()`; no function accepts a user, sender, role or permission argument)
Owner: `support_create_ticket`, `support_reply`, `support_close_ticket`, `support_my_tickets`, `support_my_ticket`, `support_attachment_access`.
Admin: `admin_support_list`, `admin_support_ticket`, `admin_support_reply`, `admin_support_add_note`, `admin_support_set_status`, `admin_support_reopen`, `admin_support_set_priority`, `admin_support_assign`, `admin_support_assignees`.
Private: transition matrix, event writer, attachment validator/inserter, row-lock helpers, permission lookup.

## Concurrency
Every mutation locks the ticket row (`FOR UPDATE`) and re-checks the state inside the lock. Creation is serialised per user with an advisory lock plus the unique key. Admin status/reopen accept an `expected` status and fail with `ticket_state_changed` if another admin got there first. Status changes are only possible through a documented operation (`al.support_op`, set inside the functions) — a raw `UPDATE … SET status` fails.

## Limits enforced in the database
Subject 3–200, description 10–5000, message 1–5000, ≤ 3 attachments per message, ≤ 5 MB, image MIME only, 5 tickets per user per hour, 30 replies per user per hour, page size caps (owner 50, admin 100), offset cap.

## Scratch-database test instructions
Rebuild a scratch database from the baseline stub + all migrations, then run `supabase/tests/database/*.sql` (21 files). Phase 07 adds `21_phase07_support_helpdesk.test.sql` (92 assertions). The runner used here is a custom pgTAP-compatible shim, **not real pgTAP**; the Auth/Storage schemas are stubs, **not Supabase**. `tests/integration/support-db.test.mjs` runs real parallel `psql` sessions (needs `ALTASK_TEST_DB`, otherwise SKIPPED). Its fixture users use ids starting `c0c0c0c0-`; their ticket rows remain in the scratch DB (append-only tables cannot be cleaned), so use a throw-away database.

## Rollback considerations
See the header of the rollback file. Statuses map back (`in_progress`/`waiting_for_user` → `answered`, `resolved` → `closed`); notes, events, attachment metadata and the new columns are lost; storage objects are not deleted by SQL. The rollback was run once on the scratch database with an existing ticket, followed by re-applying all three migrations and re-running all 21 test files (946/946).
