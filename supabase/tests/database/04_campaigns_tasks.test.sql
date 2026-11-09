-- Campaign launch & snapshots, reservations, submissions, reviews, reports, cancellation.
begin;
select plan(70);

insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-0000000001' || lpad(g::text, 2, '0'))::uuid, 'w' || g || '@example.test' from generate_series(1, 14) g;
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'adv@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'sup@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'mod@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select u.id::uuid, r.id from (values ('aaaaaaaa-0000-0000-0000-000000000003','support_admin'),('aaaaaaaa-0000-0000-0000-000000000004','moderator')) u(id, code)
  join public.admin_roles r on r.code = u.code;
insert into public.networks (id, name, slug, sort_order) values ('00000000-0000-0000-0000-0000000000a1', 'ZZ', 'zz', 901);
insert into public.services (id, network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Auto',   'auto',   'c', 10, 7, 3),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1', 'Second', 'second', 'c', 20, 14, 6);
insert into public.service_instruction_templates (service_id, title, instructions) values
  ('00000000-0000-0000-0000-0000000000b1', 'T1', 'Original instructions'), ('00000000-0000-0000-0000-0000000000b2', 'T2', 'Second instructions');
insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
  select id, '00000000-0000-0000-0000-0000000000a1', 'u', 'user' || id::text, 'pending', true, true
    from public.profiles where id::text like '00000000-0000-0000-0000-0000000001%';

-- Fixture: a verified account now needs trusted evidence first (accounts always start pending).
insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.status = 'pending';
update public.user_network_accounts set status = 'verified', verified_at = now() where status = 'pending';
update public.profiles set country_code = 'BD' where id = '00000000-0000-0000-0000-000000000101';
do $$ begin perform private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111', 'deposit_credit', 100, 0, 'fund-adv', null, null, null, null, '{}'); end $$;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/p1', 100, null, null, null, 'cccccccc-0000-0000-0000-000000000001'::uuid)$$, 'advertiser launches campaign C1 (qty 100)');
reset role;
select is((select available_balance from public.wallets where user_id='11111111-1111-1111-1111-111111111111'), 99::numeric(20,8), 'the FULL cost (1.00) was deducted at launch');
select is((select instructions_snapshot from public.campaigns where id='cccccccc-0000-0000-0000-000000000001'), 'Original instructions', 'instructions copied into the campaign as a snapshot');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid,'https://t.example/big',10000,null,null,null,gen_random_uuid())$$, '23514', null, 'insufficient funds blocks launch atomically');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid,'https://t.example/z',0,null,null,null,gen_random_uuid())$$, '23514', null, 'quantity 0 is refused');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid,'https://t.example/z',10001,null,null,null,gen_random_uuid())$$, '23514', null, 'quantity above 10,000 is refused');
reset role;
select is((select available_balance from public.wallets where user_id='11111111-1111-1111-1111-111111111111'), 99::numeric(20,8), 'failed launches did not change the wallet');
update public.services set advertiser_price_per_1000 = 20, worker_reward_per_1000 = 14, platform_commission_per_1000 = 6 where id = '00000000-0000-0000-0000-0000000000b1';
update public.service_instruction_templates set is_active = false where service_id = '00000000-0000-0000-0000-0000000000b1';
insert into public.service_instruction_templates (service_id, title, instructions) values ('00000000-0000-0000-0000-0000000000b1', 'T1b', 'CHANGED instructions');
select is((select advertiser_price_snapshot from public.campaigns where id='cccccccc-0000-0000-0000-000000000001'), 10::numeric(12,4), 'later price change does not touch the launched campaign');
select is((select instructions_snapshot from public.campaigns where id='cccccccc-0000-0000-0000-000000000001'), 'Original instructions', 'later template change does not touch the launched campaign');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$update public.campaigns set target_url = 'https://evil.example' where id = 'cccccccc-0000-0000-0000-000000000001'$$, '42501', null, 'advertiser cannot edit a launched campaign');
reset role;
select throws_ok($$update public.campaigns set instructions_snapshot = 'x' where id = 'cccccccc-0000-0000-0000-000000000001'$$, '23001', null, 'even the owner role cannot rewrite a snapshot');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/p2', 10, null, null, null, 'cccccccc-0000-0000-0000-000000000002'::uuid)$$, 'launch C2 at the new price');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/p3', 1, null, null, null, 'cccccccc-0000-0000-0000-000000000003'::uuid)$$, 'launch C3 (1 slot)');
reset role;
-- C4 is a general (no network) Pro campaign, manual review. Phase 02 has no Pro launch RPC
-- (assumption A-13), so it is created the way a trusted server would: ledger charge + insert.
select lives_ok($sql$
  do $d$
  declare v_tx uuid;
  begin
    v_tx := private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111', 'campaign_charge', -0.1, 0,
      'test-pro-charge-c4', 'campaign', 'cccccccc-0000-0000-0000-000000000004', 'Pro test charge', null);
    insert into public.campaigns (id, advertiser_id, service_id, campaign_type, review_mode, target_url, quantity_total,
      budget_total, advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot,
      instructions_snapshot, charge_transaction_id)
    values ('cccccccc-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', null, 'pro', 'manual',
      'https://t.example/p4', 5, 0.1, 20, 14, 6, 'Pro instructions', v_tx);
    insert into public.pro_campaign_details (campaign_id, category, title, description, proof_requirements)
    values ('cccccccc-0000-0000-0000-000000000004', 'survey', 'Pro survey', 'desc', 'screenshot of the result');
  end $d$
$sql$, 'seed C4 as a general Pro campaign (manual review)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/p5', 50, null, null, null, 'cccccccc-0000-0000-0000-000000000005'::uuid)$$, 'launch C5 (report-removal target)');
reset role;
select is((select budget_total from public.campaigns where id='cccccccc-0000-0000-0000-000000000002'), 0.2::numeric(20,8), 'new campaign uses the NEW price (10 x 20 / 1000)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000102","role":"authenticated"}';
select is((select count(*) from public.campaigns), 0::bigint, 'a worker cannot read campaigns directly');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is((select count(*) from public.campaigns), 5::bigint, 'advertiser sees only own campaigns');
reset role;
-- FIXTURE: worker 101 holds an unexpired reservation on C1 that was inserted with an EARLIER reserved_at (25 minutes ago).
-- reserved_at is immutable and expires_at can only be shortened, so this is how a test builds a reservation that can
-- legitimately expire later (by shortening). RPC reserve_task is exercised right below (C2) and in 08_reservation_capacity.
select lives_ok($$insert into public.task_reservations (campaign_id, worker_id, reserved_at, expires_at) values ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000101', now() - interval '25 minutes', now() + interval '5 minutes')$$, 'worker holds C1 (fixture: reserved 25 minutes ago, still valid)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, '23505', null, 'only one active In Progress task per worker');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, '42501', null, 'advertiser cannot work own campaign');
reset role;
-- Simulate expiry by SHORTENING expires_at (allowed); reserved_at is untouched.
update public.task_reservations set expires_at = now() - interval '1 minute' where worker_id = '00000000-0000-0000-0000-000000000101' and status = 'active';
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, 'expired reservation is released automatically so a new task can be picked');
reset role;
select is((select count(*) from public.task_reservations where worker_id='00000000-0000-0000-0000-000000000101' and status='expired'), 1::bigint, 'old reservation is marked expired');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id='00000000-0000-0000-0000-000000000101' and status='active'), 'shots/w01.png', null)$$, 'worker submits proof (screenshot, no note)');
reset role;
select is((select submitted_count from public.campaigns where id='cccccccc-0000-0000-0000-000000000002'), 1, 'submission consumed a slot immediately');
select is((select status::text from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000101'), 'in_queue', 'regular task enters In Queue');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, '23505', null, 'a worker can submit a campaign only once');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000102","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000003')$$, 'w02 reserves the single-slot campaign');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000102","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id='00000000-0000-0000-0000-000000000102' and status='active'), 'shots/w02.png', null)$$, 'w02 submits');
reset role;
select is((select status::text from public.campaigns where id='cccccccc-0000-0000-0000-000000000003'), 'completed', 'campaign completes when submitted_count reaches quantity');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000103","role":"authenticated"}';
select throws_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000003')$$, '23514', null, 'a full campaign cannot be reserved');
reset role;
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select throws_ok($$select public.complete_automatic_review((select id from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000102'), false, null)$$, '23514', null, 'rejection needs a reason');
select lives_ok($$select public.complete_automatic_review((select id from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000102'), false, 'proof invalid')$$, 'automatic rejection');
select lives_ok($$select public.complete_automatic_review((select id from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000101'), true)$$, 'automatic approval');
reset role;
select is((select submitted_count from public.campaigns where id='cccccccc-0000-0000-0000-000000000003'), 1, 'rejection does not restore the slot');
select is((select submitted_count from public.campaigns where id='cccccccc-0000-0000-0000-000000000002'), 1, 'approval does not count the slot a second time');
select is((select available_balance from public.wallets where user_id='00000000-0000-0000-0000-000000000101'), 0.014::numeric(20,8), 'Paid: worker reward (14/1000) credited to the wallet');
select is((select (reward_transaction_id is not null)::text from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000101'), 'true', 'Paid submission links to its ledger entry');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000104","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, 'w04 reserves C2');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000104","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id='00000000-0000-0000-0000-000000000104' and status='active'), 'shots/w04.png', 'note')$$, 'w04 submits (screenshot + note)');
reset role;
select throws_ok($$update public.task_submissions set status = 'paid', reviewed_at = now() where worker_id = '00000000-0000-0000-0000-000000000104'$$, '23514', null, 'a task can never be Paid without a wallet credit');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000105","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000004')$$, 'w05 reserves the general Pro campaign (no network account needed)');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000105","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id='00000000-0000-0000-0000-000000000105' and status='active'), 'shots/w05.png', null)$$, 'w05 submits Pro task');
reset role;
select is((select status::text from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000105'), 'pending', 'Pro (manual review) task is Pending');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.admin_review_submission((select id from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000105'), true)$$, '42501', null, 'support admin lacks task_reviews.review');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.admin_review_submission((select id from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000105'), true)$$, 'moderator approves Pending task');
reset role;
select is((select status::text from public.task_submissions where worker_id='00000000-0000-0000-0000-000000000105'), 'paid', 'approved Pro task is Paid');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000005')$$, 'w01 holds a reservation on C5 (non-reporter)');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000106","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000005')$$, 'w06 reserves C5 before reporting');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000106","role":"authenticated"}';
select lives_ok($$select public.report_task_issue('cccccccc-0000-0000-0000-000000000005', 'link_not_working', 'broken')$$, 'w06 reports the task');
reset role;
select is((select status::text from public.task_reservations where worker_id='00000000-0000-0000-0000-000000000106' and campaign_id='cccccccc-0000-0000-0000-000000000005'), 'released', 'reporter''s own reservation released');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000106","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000002')$$, 'reporter can immediately pick another task');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000106","role":"authenticated"}';
select throws_ok($$select public.report_task_issue('cccccccc-0000-0000-0000-000000000005', 'other', null)$$, '23505', null, 'one report per worker and campaign');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000106","role":"authenticated"}';
select is((select count(*) from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000005'), 0::bigint, 'reported task disappears from the reporter''s Available Tasks');
reset role;
do $$ declare i int; begin
  for i in 7..13 loop
    perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000001' || lpad(i::text,2,'0') || '","role":"authenticated"}', true);
    set local role authenticated;
    perform public.report_task_issue('cccccccc-0000-0000-0000-000000000005', 'other', null);
    reset role;
  end loop; end $$;
select is((select status::text from public.campaigns where id='cccccccc-0000-0000-0000-000000000005'), 'active', '8 distinct reports do not remove the campaign');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000105","role":"authenticated"}';
select lives_ok($$select public.report_task_issue('cccccccc-0000-0000-0000-000000000005', 'other', null)$$, '9th distinct report');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000114","role":"authenticated"}';
select lives_ok($$select public.report_task_issue('cccccccc-0000-0000-0000-000000000005', 'other', null)$$, '10th distinct report');
reset role;
select is((select status::text from public.campaigns where id='cccccccc-0000-0000-0000-000000000005'), 'removed_multiple_reports', '10 distinct reports remove the campaign');
select is((select status::text from public.task_reservations where worker_id='00000000-0000-0000-0000-000000000101' and campaign_id='cccccccc-0000-0000-0000-000000000005'), 'cancelled', 'remaining active reservations are cancelled on removal');
select is((select unspent_amount_at_close from public.campaigns where id='cccccccc-0000-0000-0000-000000000005'), 1.0::numeric(20,8), 'unspent amount is tracked for reporting');
select is((select available_balance from public.wallets where user_id='11111111-1111-1111-1111-111111111111'), 97.68::numeric(20,8), 'removal did not refund anyone (100 - 1.00 - 0.2 - 0.02 - 0.1 - 1.0)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/p6', 10, null, null, null, 'cccccccc-0000-0000-0000-000000000006'::uuid)$$, 'launch C6');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000108","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-000000000006')$$, 'w08 reserves C6');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000102","role":"authenticated"}';
select throws_ok($$select public.cancel_campaign('cccccccc-0000-0000-0000-000000000006')$$, 'P0002', null, 'a non-owner cannot cancel');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.cancel_campaign('cccccccc-0000-0000-0000-000000000006')$$, 'advertiser cancels own campaign');
reset role;
select is((select status::text from public.task_reservations where worker_id='00000000-0000-0000-0000-000000000108' and campaign_id='cccccccc-0000-0000-0000-000000000006'), 'cancelled', 'cancelling cancels active reservations');
select is((select available_balance from public.wallets where user_id='11111111-1111-1111-1111-111111111111'), 97.48::numeric(20,8), 'cancel does not refund the budget');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000000b1'::uuid, 'https://t.example/p7', 5, 'BD', null, null, 'cccccccc-0000-0000-0000-000000000007'::uuid)$$, 'launch C7 targeted at BD');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000101","role":"authenticated"}';
select is((select campaign_id from public.get_available_tasks() limit 1), 'cccccccc-0000-0000-0000-000000000007'::uuid, 'matching worker sees the targeted campaign first');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000102","role":"authenticated"}';
select is((select matches_targeting from public.get_available_tasks() where campaign_id = 'cccccccc-0000-0000-0000-000000000007'), false, 'non-matching worker still sees the campaign immediately (no delay)');
reset role;

select * from finish();
rollback;
