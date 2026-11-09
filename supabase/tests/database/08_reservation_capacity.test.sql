-- Capacity = submitted tasks + unexpired ACTIVE reservations. Lock order: campaign -> reservation.
-- NOTE: every assertion here runs in ONE session. The 'contention' tests are SEQUENTIAL and prove the
-- capacity rule, not row-lock serialisation. For two real sessions see tests/manual/README-concurrency.md.
--
-- FIXTURE RULE (reservation time integrity): reserved_at is immutable and expires_at can only be SHORTENED
-- (private.guard_reservation_update). Tests therefore never back-date reserved_at / extend expires_at.
-- An "old" reservation is created by INSERTing it with an earlier reserved_at (allowed: the insert trigger
-- only forbids a future reserved_at). It is made to expire by SHORTENING expires_at below now().
-- (now() is frozen inside this test transaction, so a freshly reserved row cannot be aged in place.)
begin;
select plan(70);

insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-0000000002' || lpad(g::text, 2, '0'))::uuid, 'w' || g || '@example.test' from generate_series(1, 16) g;
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'adv@example.test'), ('aaaaaaaa-0000-0000-0000-000000000001', 'super@example.test'), ('aaaaaaaa-0000-0000-0000-000000000003', 'sup@example.test');
insert into public.admin_user_roles (user_id, role_id) select 'aaaaaaaa-0000-0000-0000-000000000001', id from public.admin_roles where code = 'super_admin';
insert into public.admin_user_roles (user_id, role_id) select 'aaaaaaaa-0000-0000-0000-000000000003', id from public.admin_roles where code = 'support_admin';
insert into public.networks (id, name, slug, sort_order) values ('00000000-0000-0000-0000-0000000000a1', 'ZZ One', 'zz-one', 901), ('00000000-0000-0000-0000-0000000000a2', 'ZZ Two', 'zz-two', 902);
insert into public.services (id, network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Auto', 'auto', 'c', 10, 7, 3);
insert into public.service_instruction_templates (service_id, title, instructions) values ('00000000-0000-0000-0000-0000000000b1', 'T1', 'Original instructions');
insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
  select id, '00000000-0000-0000-0000-0000000000a1', 'u', 'user' || id::text, 'pending', true, true from public.profiles where id::text like '00000000-0000-0000-0000-0000000002%';

-- Fixture: a verified account now needs trusted evidence first (accounts always start pending).
insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.status = 'pending';
update public.user_network_accounts set status = 'verified', verified_at = now() where status = 'pending';
select private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111', 'deposit_credit', 100, 0, 'fund-adv', null, null, null, null, '{}');
create function pg_temp.mk_campaign(p_id uuid, p_type public.campaign_type, p_mode public.review_mode, p_service uuid,
                                      p_qty integer default 5, p_network uuid default null)
returns uuid language plpgsql as $f$
declare
  v_budget numeric(20,8) := p_qty * 20::numeric / 1000;
  v_tx uuid;
begin
  v_tx := private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111', 'campaign_charge', -v_budget, 0, 'tc:' || p_id::text, 'campaign', p_id, 'test charge', null);
  insert into public.campaigns (id, advertiser_id, service_id, campaign_type, review_mode, target_url, quantity_total,
    budget_total, advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot, instructions_snapshot, charge_transaction_id)
  values (p_id, '11111111-1111-1111-1111-111111111111', p_service, p_type, p_mode, 'https://t.example/' || p_id::text, p_qty,
    v_budget, 20, 14, 6, 'test instructions', v_tx);
  if p_type = 'pro' then
    insert into public.pro_campaign_details (campaign_id, network_id, category, title, description, proof_requirements)
    values (p_id, p_network, 'survey', 'Pro', 'desc', 'screenshot');
  end if;
  return p_id;
end $f$;
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000001', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1', 2);
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000002', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1', 1);
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000003', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1', 5);
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000004', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1', 5);
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000005', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1', 5);
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000006', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1', 1);
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000007', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1', 3);
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-000000000008', 'regular', 'automatic', '00000000-0000-0000-0000-0000000000b1', 10);
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000001')$$, 'reserving an available slot works (CAP2: 1 of 2 held)');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select is((select remaining_slots from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000001'), 1, 'availability already subtracts the slot held by an active reservation');
reset role;
select lives_ok($$insert into public.task_reservations (campaign_id, worker_id, reserved_at, expires_at) values ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000202', now() - interval '25 minutes', now() + interval '5 minutes')$$, 'a second worker holds the last free slot (fixture: reserved 25 minutes ago, still valid)');
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-000000000001'), 2, 'multiple active reservations are all counted as held');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select is((select count(*) from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000001'), 0::bigint, 'a fully held campaign is not offered to other workers');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000001')$$, '23514', 'campaign_capacity_exhausted', 'reservations are rejected once capacity is fully held');
reset role;
select throws_ok($$insert into public.task_reservations (campaign_id, worker_id) values ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000203')$$, '23514', 'campaign_capacity_exhausted', 'the database refuses an over-capacity reservation even without the RPC');
select lives_ok($$update public.task_reservations set expires_at = now() - interval '1 minute' where worker_id = '00000000-0000-0000-0000-000000000202' and status = 'active'$$, 'expiry can be SHORTENED into the past (reserved_at untouched)');
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-000000000001'), 1, 'an expired reservation no longer holds a slot (even before it is swept)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000001')$$, 'an expired reservation does not block a new reservation');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select is((select count(*) from public.get_my_tasks() where task_status = 'in_progress'), 1::bigint, 'the new holder sees exactly one In Progress task');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select is((select count(*) from public.get_my_tasks() where task_status = 'in_progress'), 0::bigint, 'the worker whose reservation expired is not stuck In Progress');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000201' and status = 'active'), 'shots/c1w1.png', null)$$, 'submitting proof consumes a slot');
reset role;
select is((select submitted_count from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000001'), 1, 'submitted_count is 1 after the first submission');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select throws_ok($$select public.submit_task((select reservation_id from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000201'), 'shots/c1w1b.png', null)$$, '23514', 'reservation_not_active', 'the same reservation cannot be submitted twice');
reset role;
select is((select submitted_count from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000001'), 1, 'the slot was consumed exactly once');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000203' and status = 'active'), 'shots/c1w3.png', null)$$, 'the last submission completes the campaign');
reset role;
select is((select status::text from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000001'), 'completed', 'campaign reaches its completed quantity');
select is((select status::text || ':' || release_reason from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000202' and campaign_id = 'cccccccc-0000-0000-0000-000000000001'), 'cancelled:campaign_completed', 'leftover active reservations are cancelled with reason campaign_completed');
select is((select count(*) from public.task_reservations where campaign_id = 'cccccccc-0000-0000-0000-000000000001' and status = 'active'), 0::bigint, 'no active reservation remains on a completed campaign');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000204","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000003')$$, 'w4 reserves CAP5');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000204","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000004')$$, '23505', 'active_reservation_exists', 'one worker cannot hold two active reservations');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.cancel_campaign('cccccccc-0000-0000-0000-000000000003')$$, 'advertiser cancels the campaign w4 is working on');
reset role;
select is((select status::text from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000204' and campaign_id = 'cccccccc-0000-0000-0000-000000000003'), 'cancelled', 'cancelling the campaign cancels the reservation');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000204","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000004')$$, 'the worker can immediately start another task (not stuck)');
reset role;
select lives_ok($$insert into public.task_reservations (campaign_id, worker_id, reserved_at, expires_at) values ('cccccccc-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000207', now() - interval '1 hour', now() - interval '30 minutes')$$, 'fixture: worker 7 has a stale (expired, not yet swept) active reservation');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000207","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000005')$$, 'a stale reservation does not stop the worker reserving another campaign');
reset role;
select is((select status::text from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000207' and campaign_id = 'cccccccc-0000-0000-0000-000000000004'), 'expired', 'the stale reservation was marked expired');
select lives_ok($$insert into public.task_reservations (campaign_id, worker_id, reserved_at, expires_at) values ('cccccccc-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000208', now() - interval '1 hour', now() - interval '30 minutes')$$, 'fixture: worker 8 has a stale (expired, not yet swept) active reservation');
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select is(public.release_expired_reservations(), 1, 'the service-role sweeper releases exactly the expired reservations');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000205","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, 'last-slot contention (sequential): first request takes the single slot');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000206","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, '23514', 'campaign_capacity_exhausted', 'last-slot contention (sequential): second request is refused');
reset role;
select is((select count(*) from public.task_reservations where campaign_id = 'cccccccc-0000-0000-0000-000000000002' and status = 'active'), 1::bigint, 'exactly one active reservation holds the single-slot campaign');

-- =============================================================================
-- RESERVATION TIME INTEGRITY (all sequential, single session).
-- Invariant protected: submitted_count + unexpired active reservations <= quantity_total.
-- Held capacity can only grow by INSERT (capacity-checked under the campaign lock); no UPDATE may grow it.
-- =============================================================================

-- ---- A. reserved_at immutable; expires_at shortened but never extended (CAP7, qty 3) ----------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000211","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000007')$$, 'time-integrity: w11 reserves CAP7 through the RPC');
reset role;
select throws_ok($$update public.task_reservations set reserved_at = reserved_at - interval '5 minutes' where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'active'$$, '23001', 'reservation_reserved_at_is_immutable', 'reserved_at cannot be moved backwards');
select throws_ok($$update public.task_reservations set reserved_at = reserved_at + interval '10 minutes', expires_at = expires_at + interval '10 minutes' where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'active'$$, '23001', 'reservation_reserved_at_is_immutable', 'reserved_at cannot be moved forward to slide the whole window and extend the hold');
select throws_ok($$update public.task_reservations set expires_at = expires_at + interval '1 second' where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'active'$$, '23001', 'reservation_expiry_cannot_be_extended', 'expires_at cannot be extended, not even by one second');
select lives_ok($$update public.task_reservations set expires_at = reserved_at + interval '10 minutes' where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'active'$$, 'expires_at can be shortened (30 -> 10 minutes)');
select is((select expires_at - reserved_at from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'active'), interval '10 minutes', 'the shortened expiry is stored exactly');
select throws_ok($$update public.task_reservations set expires_at = reserved_at + interval '30 minutes' where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'active'$$, '23001', 'reservation_expiry_cannot_be_extended', 'a shortened expiry cannot be restored, even inside the 30-minute window (no round trip)');
select throws_ok($$update public.task_reservations set expires_at = reserved_at where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'active'$$, '23514', null, 'an expiry not after reserved_at is still refused by the CHECK');
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-000000000007'), 1, 'a shortened but unexpired reservation still holds exactly one slot');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000211","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'active'), 'shots/c7w11.png', null)$$, 'a reservation with a shortened expiry can still be submitted (active -> completed)');
reset role;
select is((select submitted_count from public.campaigns where id = 'cccccccc-0000-0000-0000-000000000007'), 1, 'the submission consumed exactly one slot');
select throws_ok($$update public.task_reservations set status = 'active' where worker_id = '00000000-0000-0000-0000-000000000211' and campaign_id = 'cccccccc-0000-0000-0000-000000000007'$$, '23001', 'Reservation status completed is final', 'a completed reservation can never become active again');
select throws_ok($$update public.task_reservations set expires_at = expires_at + interval '1 second' where worker_id = '00000000-0000-0000-0000-000000000211' and campaign_id = 'cccccccc-0000-0000-0000-000000000007'$$, '23001', 'reservation_expiry_cannot_be_extended', 'the expiry of a completed reservation cannot be extended either');

-- ---- B. an expired reservation cannot be revived to overbook a full campaign (CAP6, qty 1) ----------------
-- w9 holds a stale reservation inserted 1 hour ago that expired 45 minutes ago (CHECK allows <= reserved_at + 30 min).
select lives_ok($$insert into public.task_reservations (campaign_id, worker_id, reserved_at, expires_at) values ('cccccccc-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000209', now() - interval '1 hour', now() - interval '45 minutes')$$, 'fixture: w9 has an expired, not yet swept, active reservation on the single-slot campaign CAP6');
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-000000000006'), 0, 'the expired reservation holds no capacity');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000210","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000006')$$, 'w10 takes the freed slot: CAP6 is now full');
reset role;
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-000000000006'), 1, 'CAP6 holds 1 of 1 slots');
select throws_ok($$update public.task_reservations set expires_at = now() - interval '35 minutes' where worker_id = '00000000-0000-0000-0000-000000000209' and campaign_id = 'cccccccc-0000-0000-0000-000000000006' and status = 'active'$$, '23001', 'reservation_expiry_cannot_be_extended', 'ANY extension is refused, even one the CHECK would accept and that stays in the past');
select throws_ok($$update public.task_reservations set expires_at = now() + interval '10 minutes' where worker_id = '00000000-0000-0000-0000-000000000209' and campaign_id = 'cccccccc-0000-0000-0000-000000000006' and status = 'active'$$, '23001', 'reservation_expiry_cannot_be_extended', 'the expired reservation cannot be revived into the future (table owner)');
set local role service_role;
select throws_ok($$update public.task_reservations set expires_at = now() + interval '10 minutes' where worker_id = '00000000-0000-0000-0000-000000000209' and campaign_id = 'cccccccc-0000-0000-0000-000000000006' and status = 'active'$$, '42501', null, 'service_role has no UPDATE privilege on task_reservations, so it cannot revive it either');
reset role;
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-000000000006'), 1, 'the full campaign was not overbooked by the attempts');
select lives_ok($$update public.task_reservations set status = 'expired', released_at = now(), release_reason = 'expired' where worker_id = '00000000-0000-0000-0000-000000000209' and campaign_id = 'cccccccc-0000-0000-0000-000000000006' and status = 'active'$$, 'active -> expired is a valid transition');
select throws_ok($$update public.task_reservations set status = 'active' where worker_id = '00000000-0000-0000-0000-000000000209' and campaign_id = 'cccccccc-0000-0000-0000-000000000006'$$, '23001', 'Reservation status expired is final', 'an expired reservation cannot be reactivated');
select throws_ok($$update public.task_reservations set status = 'active', expires_at = now() + interval '10 minutes' where worker_id = '00000000-0000-0000-0000-000000000209' and campaign_id = 'cccccccc-0000-0000-0000-000000000006'$$, '23001', 'Reservation status expired is final', 'reactivating AND extending an expired reservation is refused');
select throws_ok($$update public.task_reservations set expires_at = now() - interval '35 minutes' where worker_id = '00000000-0000-0000-0000-000000000209' and campaign_id = 'cccccccc-0000-0000-0000-000000000006' and status = 'expired'$$, '23001', 'reservation_expiry_cannot_be_extended', 'the expiry of an already-expired row cannot be extended');
select throws_ok($$insert into public.task_reservations (campaign_id, worker_id) values ('cccccccc-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000209')$$, '23514', 'campaign_capacity_exhausted', 'the only way back is a NEW reservation, which is capacity-checked and refused on the full campaign');
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-000000000006'), 1, 'CAP6 still holds exactly 1 of 1 slots at the end');

-- ---- C. status lifecycle: active -> completed / expired / cancelled / released; never back (CAP8, qty 10) ----
select lives_ok($$do $t$ begin
  insert into public.task_reservations (campaign_id, worker_id) values ('cccccccc-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000212');
  update public.task_reservations set status = 'released', released_at = now(), release_reason = 'test' where campaign_id = 'cccccccc-0000-0000-0000-000000000008' and worker_id = '00000000-0000-0000-0000-000000000212' and status = 'active';
end $t$ $$, 'active -> released is valid');
select throws_ok($$update public.task_reservations set status = 'active' where campaign_id = 'cccccccc-0000-0000-0000-000000000008' and worker_id = '00000000-0000-0000-0000-000000000212'$$, '23001', 'Reservation status released is final', 'released -> active is refused');
select lives_ok($$do $t$ begin
  insert into public.task_reservations (campaign_id, worker_id) values ('cccccccc-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000213');
  update public.task_reservations set status = 'expired', released_at = now(), release_reason = 'test' where campaign_id = 'cccccccc-0000-0000-0000-000000000008' and worker_id = '00000000-0000-0000-0000-000000000213' and status = 'active';
end $t$ $$, 'active -> expired is valid');
select throws_ok($$update public.task_reservations set status = 'active' where campaign_id = 'cccccccc-0000-0000-0000-000000000008' and worker_id = '00000000-0000-0000-0000-000000000213'$$, '23001', 'Reservation status expired is final', 'expired -> active is refused');
select lives_ok($$do $t$ begin
  insert into public.task_reservations (campaign_id, worker_id) values ('cccccccc-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000214');
  update public.task_reservations set status = 'cancelled', released_at = now(), release_reason = 'test' where campaign_id = 'cccccccc-0000-0000-0000-000000000008' and worker_id = '00000000-0000-0000-0000-000000000214' and status = 'active';
end $t$ $$, 'active -> cancelled is valid');
select throws_ok($$update public.task_reservations set status = 'active' where campaign_id = 'cccccccc-0000-0000-0000-000000000008' and worker_id = '00000000-0000-0000-0000-000000000214'$$, '23001', 'Reservation status cancelled is final', 'cancelled -> active is refused');
select throws_ok($$do $t$ begin
  insert into public.task_reservations (campaign_id, worker_id) values ('cccccccc-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000215');
  update public.task_reservations set status = 'completed', released_at = now(), release_reason = 'test' where campaign_id = 'cccccccc-0000-0000-0000-000000000008' and worker_id = '00000000-0000-0000-0000-000000000215' and status = 'active';
end $t$ $$, '23001', 'reservation_completed_requires_submission', 'active -> completed without a submission is refused (completed means proof was submitted)');
select throws_ok($$update public.task_reservations set status = 'active' where worker_id = '00000000-0000-0000-0000-000000000211' and status = 'completed'$$, '23001', 'Reservation status completed is final', 'completed -> active is refused (row completed by the real submit_task RPC)');

-- ---- D. insert-time window: no far-future reserved_at, no hold longer than 30 minutes ----------------------
select throws_ok($$insert into public.task_reservations (campaign_id, worker_id, reserved_at, expires_at) values ('cccccccc-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000216', now() + interval '1 hour', now() + interval '90 minutes')$$, '23514', 'reservation_cannot_start_in_future', 'an active reservation cannot start in the future (that would hold a slot for over 30 minutes)');
select throws_ok($$insert into public.task_reservations (campaign_id, worker_id, reserved_at, expires_at) values ('cccccccc-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000216', now() - interval '5 minutes', now() + interval '30 minutes')$$, '23514', null, 'a hold longer than 30 minutes from its start is refused by the CHECK');

select * from finish();
rollback;
