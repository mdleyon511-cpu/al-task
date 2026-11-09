# Two-session concurrency checks

**Executed (final sign-off):** the script now asserts every outcome and exits non-zero on any failure (36 checks over 4 scenarios); it was run in the final sign-off session against a fresh disposable PostgreSQL 16.15 (not Supabase) and passed. Earlier (audit v2) it only printed results; that version was run against a disposable PostgreSQL 16 scratch
database (not Supabase) using separate `psql` processes (real independent sessions). Result: all four scenarios behaved as
specified — see `docs/phase-02-report.md` section 4 for the exact output. The sections below are the equivalent manual
procedures for two terminals; sections 1-3 are what the script automates, section 4 (table-owner revive attempt) was
**not** automated and **not executed**.

pgTAP runs inside ONE session, so it cannot prove that row locks serialise two
sessions. These steps do. Run them only against a **disposable local database**
(never the hosted project), using two `psql` terminals (A and B) as a superuser.

Prerequisites: all migrations + `seed.sql` applied, then create fixtures (two workers with a
verified account on a network, one advertiser with funds, a regular campaign with
`quantity_total = 1`). `tests/database/08_reservation_capacity.test.sql` shows how.

## 1. Two workers racing for the last slot
```sql
-- A
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"<worker A uuid>","role":"authenticated"}', true);
select public.reserve_task('<campaign id>');      -- succeeds, row lock on the campaign is held
-- B (second terminal) – do this BEFORE committing A
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"<worker B uuid>","role":"authenticated"}', true);
select public.reserve_task('<campaign id>');      -- must BLOCK until A finishes
-- A
commit;
-- B now returns:  campaign_capacity_exhausted   (rollback afterwards)
```
Expected: exactly one active reservation exists; B gets `campaign_capacity_exhausted`, never a deadlock.

## 2. Reserve vs. submit on the same campaign
Run `submit_task` for worker A in one session and `reserve_task` for worker B in the other, both
before either commits. Expected: they queue on the campaign row (lock order campaign -> reservation),
no deadlock, and `submitted_count + unexpired active reservations <= quantity_total` afterwards.

## 3. Duplicate network account (same worker, same network)
Open two transactions that each call `public.submit_network_account(<same network>, '<different names>', ...)`
for the SAME worker. The second INSERT blocks on the unique index `una_one_live_per_user_network`
and fails with `network_slot_already_used` once the first commits.

## 4. Expired reservation vs. a concurrent re-reserve (final audit round)
Purpose: show that an expired-but-unswept reservation can never take its slot back, even when a table
writer tries it while another session is taking the freed slot. Fixture: a regular campaign with
`quantity_total = 1` and worker A holding an **already expired** `status = 'active'` reservation. Because
`reserved_at` is immutable and `expires_at` is shorten-only, build it by INSERTing the row as a superuser with
`reserved_at = now() - interval '1 hour'` and `expires_at = now() - interval '45 minutes'` (never by updating a
fresh row).
```sql
-- B (terminal 2): take the freed slot, do NOT commit yet
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"<worker B uuid>","role":"authenticated"}', true);
select public.reserve_task('<campaign id>');      -- succeeds: A's expired row holds nothing; campaign row lock is held
-- A (terminal 1): the table writer tries to revive A's expired reservation
begin;
set local role postgres;   -- table owner: service_role has no UPDATE privilege any more (it would fail with 42501)
update public.task_reservations set expires_at = now() + interval '10 minutes'
 where campaign_id = '<campaign id>' and worker_id = '<worker A uuid>' and status = 'active';
-- must fail at once (no waiting): reservation_expiry_cannot_be_extended
rollback;
-- B
commit;
select private.campaign_held_slots('<campaign id>');   -- must be 1 (never 2)
```
Expected: A's update raises `reservation_expiry_cannot_be_extended` (it needs no campaign lock, so it
cannot deadlock with B); after B commits exactly one unexpired active reservation exists. Repeat with
`set status = 'active'` on a row already marked `expired`: `Reservation status expired is final`.

Record results (pass/fail + PostgreSQL version) in `docs/phase-02-report.md` section 3 when you run them.

## Running the automated script
```
CONFIRM_DISPOSABLE_DB=yes PSQL="psql -h <socket-or-host> -p <port> -U postgres -d <disposable_db>" \
  bash supabase/tests/manual/two-session-concurrency.sh
```
Scenarios: (1) two workers race for the last slot; (2) one worker, two accounts on one network; (3) two workers claim one external account; (4) last-slot `submit_task` vs. a concurrent `reserve_task`, with an expired-but-unswept reservation that must hold nothing and be cancelled as `campaign_completed`. The script COMMITS fixture rows (ids prefixed `cc`), so use a throw-away database.
The script refuses hosted-Supabase-looking connection strings, a missing `CONFIRM_DISPOSABLE_DB=yes`, and a database that already holds its fixtures (build a fresh one per run). Limits: 4-second lock hold with 1-second stagger (timing based, not exhaustive); two sessions only; no deadlock stress; not run on Supabase.
