-- Phase 08: notifications (events, preferences, RPCs, RLS, idempotency) and announcements (lifecycle, audience, delivery, groups, audit).
begin;
select plan(236);

-- ---- fixtures -------------------------------------------------------------------------------------------------------------
insert into auth.users (id, email, encrypted_password) values
  ('80000000-0000-0000-0000-000000000001', 'p8adv@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000002', 'p8w1@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000003', 'p8w2@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000004', 'p8annadmin@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000005', 'p8annview@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000006', 'p8mod@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000007', 'p8fin@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000008', 'p8super@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000009', 'p8sup@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000010', 'p8dual@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000011', 'p8workeronly@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000012', 'p8advonly@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000013', 'p8userb@example.test', 'hash0'),
  ('80000000-0000-0000-0000-000000000014', 'p8w3@example.test', 'hash0');
update public.profiles set username = 'p8_' || right(id::text, 2) where id::text like '80000000-0000-0000-0000-0000000000%';
delete from public.user_roles where user_id = '80000000-0000-0000-0000-000000000011' and role = 'advertiser';
delete from public.user_roles where user_id = '80000000-0000-0000-0000-000000000012' and role = 'worker';
insert into public.admin_roles (code, name) values ('p8_ann_admin', 'P8 announcement admin'), ('p8_ann_viewer', 'P8 announcement viewer');
insert into public.admin_role_permissions (role_id, permission_id)
  select r.id, p.id from public.admin_roles r, public.admin_permissions p
   where (r.code = 'p8_ann_admin' and p.code like 'announcements.%') or (r.code = 'p8_ann_viewer' and p.code = 'announcements.view');
insert into public.admin_user_roles (user_id, role_id)
  select u.id::uuid, r.id from (values ('80000000-0000-0000-0000-000000000004','p8_ann_admin'),('80000000-0000-0000-0000-000000000005','p8_ann_viewer'),
    ('80000000-0000-0000-0000-000000000006','moderator'),('80000000-0000-0000-0000-000000000007','finance_admin'),
    ('80000000-0000-0000-0000-000000000008','super_admin'),('80000000-0000-0000-0000-000000000009','support_admin')) u(id, code)
  join public.admin_roles r on r.code = u.code;
insert into public.networks (id, name, slug, sort_order, min_public_posts) values ('80000000-0000-0000-0000-0000000008a1', 'P8 Net', 'p8-net', 989, 0);
insert into public.services (id, network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000)
  values ('80000000-0000-0000-0000-0000000008b1', '80000000-0000-0000-0000-0000000008a1', 'Like P8', 'like', 'like', 4, 2, 2);
insert into public.service_instruction_templates (service_id, title, instructions) values ('80000000-0000-0000-0000-0000000008b1', 'T', 'Like the post');
insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
  select p.id, '80000000-0000-0000-0000-0000000008a1', 'p8u' || right(p.id::text, 2), 'p8id' || right(p.id::text, 2), 'pending', true, true
    from public.profiles p where p.id::text in ('80000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000003', '80000000-0000-0000-0000-000000000014');
insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.status = 'pending';
update public.user_network_accounts set status = 'verified', verified_at = now() where status = 'pending';
-- a fourth, still-pending account for the verification event
insert into public.user_network_accounts (id, user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
  values ('80000000-0000-0000-0000-0000000008c1', '80000000-0000-0000-0000-000000000013', '80000000-0000-0000-0000-0000000008a1', 'p8pending', 'p8idpending', 'pending', true, true);
do $$ begin
  perform private.apply_wallet_transaction('80000000-0000-0000-0000-000000000001', 'deposit_credit', 100, 0, 'p8-fund-adv', null, null, null, null, '{}');
end $$;
update public.payment_methods set deposit_address = 'TEST_ONLY_ADDRESS_NOT_REAL_0001', is_enabled = true where code in ('usdt_bep20');
update public.payment_methods set withdrawal_enabled = true, withdrawal_network_fee = 1 where code in ('usdt_bep20');

-- ---- S. structure / privileges ---------------------------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'public.notifications', 'INSERT'), 'S1. browsers cannot INSERT notifications');
select ok(not has_table_privilege('authenticated', 'public.announcements', 'INSERT') and not has_table_privilege('authenticated', 'public.announcements', 'UPDATE') and not has_table_privilege('authenticated', 'public.announcements', 'DELETE'), 'S2. browsers cannot write announcements directly');
select ok(not has_table_privilege('anon', 'public.notifications', 'SELECT') and not has_table_privilege('anon', 'public.notification_preferences', 'SELECT') and not has_table_privilege('anon', 'public.announcements', 'SELECT'), 'S3. anon reads none of the Phase 08 tables');
select ok(not has_function_privilege('anon', 'public.my_notifications_list(text,text,integer,integer)', 'EXECUTE') and has_function_privilege('authenticated', 'public.my_notifications_list(text,text,integer,integer)', 'EXECUTE'), 'S4. anon cannot call the notification RPCs; authenticated can');
select ok(not has_function_privilege('authenticated', 'public.service_process_announcements(integer,integer)', 'EXECUTE') and has_function_privilege('service_role', 'public.service_process_announcements(integer,integer)', 'EXECUTE'), 'S5. only service_role runs the scheduler');
select ok(not has_function_privilege('authenticated', 'private.deliver_notification(uuid,text,text,text,text,uuid,text,jsonb,text,text,boolean)', 'EXECUTE') and not has_function_privilege('authenticated', 'private.create_notification(uuid,public.notification_type,text,text,text,uuid)', 'EXECUTE') and not has_function_privilege('authenticated', 'private.announcement_process_batch(uuid,integer)', 'EXECUTE'), 'S6. the delivery internals are not callable through the API');
select is((select count(*) from public.notification_categories), 8::bigint, 'S7. eight notification categories exist in the database');
select is((select count(*) from public.admin_permissions where code in ('announcements.create','announcements.edit','announcements.publish','announcements.schedule','announcements.expire','announcements.groups','announcements.delivery','announcements.retry','announcements.audit')), 9::bigint, 'S8. nine granular announcement permissions exist');
select is((select count(*) from public.admin_role_permissions arp join public.admin_roles r on r.id = arp.role_id join public.admin_permissions p on p.id = arp.permission_id where r.code = 'support_admin' and p.code in ('announcements.create','announcements.publish','announcements.groups')), 0::bigint, 'S9. no unrelated role received the new permissions');
select is((select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('notification_categories','notification_preferences','notification_user_groups','notification_user_group_members','announcement_target_groups','announcement_deliveries','announcement_events') and c.relrowsecurity), 7::bigint, 'S10. RLS is enabled on every new table');
select ok((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and (p.proname like 'my\_notification%' or p.proname like 'admin\_announcement%' or p.proname like 'admin\_group%' or p.proname = 'service_process_announcements') and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))) = 0, 'S11. every Phase 08 SECURITY DEFINER function pins search_path');

-- ---- E. real events ---------------------------------------------------------------------------------------------------------
-- E1 task submitted + approved + rejected ----------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('80000000-0000-0000-0000-0000000008b1'::uuid, 'https://t.example/p8', 5, null, null, null, '80000000-0000-0000-0000-0000000000c1'::uuid)$$, 'E1. the advertiser launches campaign C1');
select lives_ok($$select public.launch_campaign('80000000-0000-0000-0000-0000000008b1'::uuid, 'https://t.example/p8b', 5, null, null, null, '80000000-0000-0000-0000-0000000000c2'::uuid)$$, 'E1. ... and C2');
reset role;
-- worker 1 works through the real RPCs
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.reserve_task('80000000-0000-0000-0000-0000000000c1')$$, 'E2. worker 1 starts C1');
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '80000000-0000-0000-0000-000000000002' and status = 'active'), '80000000-0000-0000-0000-000000000002/r/p1.png', null)$$, 'E2. worker 1 submits proof');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and notification_type = 'task_submitted'), 1::bigint, 'E3. the advertiser got exactly one task-submitted notification');
select is((select category || '|' || destination || '|' || (metadata ->> 'count') from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and notification_type = 'task_submitted'), 'task_updates|/advertiser/campaigns/80000000-0000-0000-0000-0000000000c1|1', 'E3. category, destination and count are right');
select is((select count(*) from public.notifications where notification_type = 'task_submitted' and user_id <> '80000000-0000-0000-0000-000000000001'), 0::bigint, 'E3. nobody else was notified');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.reserve_task('80000000-0000-0000-0000-0000000000c1')$$, 'E4. worker 2 starts C1');
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '80000000-0000-0000-0000-000000000003' and status = 'active'), '80000000-0000-0000-0000-000000000003/r/p1.png', null)$$, 'E4. worker 2 submits proof');
reset role;
select is((select count(*) || '|' || max(metadata ->> 'count') from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and notification_type = 'task_submitted'), '1|2', 'E4. unread submissions are coalesced into one notification with count 2');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((public.my_notification_set_read((select id from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and notification_type = 'task_submitted'), true) ->> 'is_read')::boolean, true, 'E5. the advertiser reads it');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000014","role":"authenticated"}';
select lives_ok($$select public.reserve_task('80000000-0000-0000-0000-0000000000c1')$$, 'E5. worker 3 starts C1');
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '80000000-0000-0000-0000-000000000014' and status = 'active'), '80000000-0000-0000-0000-000000000014/r/p1.png', null)$$, 'E5. worker 3 submits proof');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and notification_type = 'task_submitted'), 2::bigint, 'E5. after the first one was read, a new submission creates a new notification');

-- worker 3 switches Task updates off; worker 2 has no preference row (default on)
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000014","role":"authenticated"}';
select lives_ok($$select public.my_set_notification_preferences('[{"category":"task_updates","enabled":false}]'::jsonb)$$, 'P1. worker 3 turns Task updates off');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000006","role":"authenticated"}';
select lives_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '80000000-0000-0000-0000-000000000002'), true, 'ok')$$, 'E6. the reviewer approves worker 1');
select throws_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '80000000-0000-0000-0000-000000000002'), true, 'again')$$, null, null, 'E6. a second approval is refused');
select lives_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '80000000-0000-0000-0000-000000000003'), false, 'proof does not show the like')$$, 'E7. the reviewer rejects worker 2');
select lives_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '80000000-0000-0000-0000-000000000014'), true, 'ok')$$, 'P2. the reviewer approves worker 3');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' and notification_type = 'task_approved'), 1::bigint, 'E6. worker 1 has exactly one approval notification (the refused retry added none)');
select is((select category || '|' || destination from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' and notification_type = 'task_approved'), 'task_updates|/worker/my-tasks', 'E6. category and destination');
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000003' and notification_type = 'task_rejected'), 1::bigint, 'E7. worker 2 (no preference row) got the rejection');
select ok((select message from public.notifications where user_id = '80000000-0000-0000-0000-000000000003' and notification_type = 'task_rejected') like '%proof does not show the like%', 'E7. the reason given to the worker is shown');
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000014' and notification_type = 'task_approved'), 0::bigint, 'P2. worker 3 switched Task updates off: no notification');
select is((select available_balance from public.wallets where user_id = '80000000-0000-0000-0000-000000000014'), 0.002::numeric(20,8), 'P2. ... but the reward was still credited (notifications never touch money)');
select lives_ok($$select private.create_notification('80000000-0000-0000-0000-000000000002', 'task_approved', 'Task approved', 'Your task was approved and the reward was added to your wallet.', 'task_submission', (select id from public.task_submissions where worker_id = '80000000-0000-0000-0000-000000000002'))$$, 'I1. the same business event is delivered again');
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' and notification_type = 'task_approved'), 1::bigint, 'I1. ... and no duplicate is created (idempotency key)');

-- E8 campaigns ------------------------------------------------------------------------------------------------------------------
update public.campaigns set status = status where id = '80000000-0000-0000-0000-0000000000c1';
update public.campaigns set updated_at = now() where id = '80000000-0000-0000-0000-0000000000c1';
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and notification_type = 'campaign_status'), 0::bigint, 'E8. unrelated campaign updates create no notification');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.cancel_campaign('80000000-0000-0000-0000-0000000000c2')$$, 'E9. the owner cancels C2 himself');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and notification_type = 'campaign_status'), 0::bigint, 'E9. the owner is not notified about his own action');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select public.admin_cancel_campaign('80000000-0000-0000-0000-0000000000c1', 'policy violation')$$, 'E10. an admin cancels C1');
reset role;
select is((select category || '|' || title || '|' || destination from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and notification_type = 'campaign_status'), 'campaign_updates|Campaign cancelled|/advertiser/campaigns/80000000-0000-0000-0000-0000000000c1', 'E10. the owner is told (category, title, destination)');
select is((select count(*) from public.notifications where notification_type = 'campaign_status' and user_id <> '80000000-0000-0000-0000-000000000001'), 0::bigint, 'E10. nobody else is told');
select ok((select message from public.notifications where notification_type = 'campaign_status') not like '%policy violation%', 'E10. the admin reason is not copied into the notification');

-- E11 wallet: deposit + withdrawal ----------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000010","role":"authenticated"}';
select lives_ok($$select public.create_deposit_request((select id from public.payment_methods where code='usdt_bep20'), 10, 'p8-hash-0001')$$, 'E11. the dual-mode user requests a deposit');
select lives_ok($$select public.create_deposit_request((select id from public.payment_methods where code='usdt_bep20'), 6, 'p8-hash-0002')$$, 'E11. ... and a second one');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000007","role":"authenticated"}';
select lives_ok($$select public.admin_review_deposit((select id from public.deposit_requests where tx_hash = 'p8-hash-0001'), true)$$, 'E11. finance approves the first');
select throws_ok($$select public.admin_review_deposit((select id from public.deposit_requests where tx_hash = 'p8-hash-0001'), true)$$, '23514', null, 'E11. a second approval is refused');
select lives_ok($$select public.admin_review_deposit((select id from public.deposit_requests where tx_hash = 'p8-hash-0002'), false, 'hash not found')$$, 'E12. finance rejects the second');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000010' and notification_type = 'add_funds_status'), 2::bigint, 'E11. one notification per decision, none for the refused retry');
select is((select category || '|' || destination from public.notifications where user_id = '80000000-0000-0000-0000-000000000010' and title = 'Funds added'), 'wallet_updates|/advertiser/add-funds', 'E11. wallet category and destination');
select is((select available_balance from public.wallets where user_id = '80000000-0000-0000-0000-000000000010'), 10::numeric(20,8), 'E11. the wallet balance is exactly the approved deposit');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000010","role":"authenticated"}';
select lives_ok($$select public.request_withdrawal((select id from public.payment_methods where code='usdt_bep20'), 3, '0x1111111111111111111111111111111111111111', '80000000-0000-0000-0000-0000000000f1')$$, 'E13. the user requests a withdrawal');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000007","role":"authenticated"}';
select lives_ok($$select public.admin_complete_withdrawal('80000000-0000-0000-0000-0000000000f1', '0xabcdef1234567890')$$, 'E13. finance completes it');
reset role;
select is((select category || '|' || destination from public.notifications where user_id = '80000000-0000-0000-0000-000000000010' and notification_type = 'withdrawal_status'), 'wallet_updates|/worker/withdraw', 'E13. withdrawal notification');

-- E14 Pro campaign -----------------------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$select public.create_pro_campaign_request('instagram', 'Create accounts', 'Create 100 accounts', 'Screenshot of each profile', 'https://example.test/brief', 100, '80000000-0000-0000-0000-0000000000d1')$$, 'E14. the advertiser requests a Pro campaign');
select lives_ok($$select public.create_pro_campaign_request('tiktok', 'Create accounts', 'Create 100 accounts', 'Screenshot of each profile', 'https://example.test/brief2', 100, '80000000-0000-0000-0000-0000000000d2')$$, 'E14. ... and another');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select public.admin_review_pro_campaign_request('80000000-0000-0000-0000-0000000000d1', true, null)$$, 'E14. the admin approves the first');
select lives_ok($$select public.admin_review_pro_campaign_request('80000000-0000-0000-0000-0000000000d2', false, 'not enough detail')$$, 'E14. ... and rejects the second');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and category = 'pro_campaign_updates'), 2::bigint, 'E14. both Pro decisions are in the Pro category');
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000001' and category = 'campaign_updates' and title like 'Pro %'), 0::bigint, 'E14. ... and not in the normal campaign category');

-- E15 verification + restriction ---------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select public.admin_decide_verification('80000000-0000-0000-0000-0000000008c1', 'reject', 'INTERNAL reviewer note do not show')$$, 'E15. the admin rejects a network account with an internal note');
reset role;
select is((select category || '|' || destination from public.notifications where user_id = '80000000-0000-0000-0000-000000000013' and notification_type = 'account_verification_result'), 'account_verification|/worker/accounts', 'E15. the owner is notified');
select ok((select bool_and(message not like '%INTERNAL%') from public.notifications where user_id = '80000000-0000-0000-0000-000000000013'), 'E15. the reviewer note never reaches the user');
select lives_ok($$select private.create_notification('80000000-0000-0000-0000-000000000013', 'account_verification_result', 'Account verification rejected', 'Our team could not verify your network account. INTERNAL legacy note', 'user_network_account', '80000000-0000-0000-0000-0000000008c9')$$, 'E15. a legacy-style message that carries a note');
select ok(not exists (select 1 from public.notifications where message like '%INTERNAL legacy note%'), 'E15. ... is sanitised before it is stored');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select public.admin_set_account_status('80000000-0000-0000-0000-000000000013', 'restricted', 'testing')$$, 'E16. the admin restricts an account');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000013' and category = 'account_security' and notification_type = 'account_restriction'), 1::bigint, 'E16. the account owner gets an account-security notification');

-- E17 support ---------------------------------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.support_create_ticket('80000000-0000-0000-0000-0000000000e1', 'p8-key-aaaaaaaaaaaa1', 'worker', 'technical', 'App will not open', 'The application crashes on start.', null)$$, 'E17. worker 1 opens a ticket');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000009","role":"authenticated"}';
select lives_ok($$select public.admin_support_reply('80000000-0000-0000-0000-0000000000e1', 'p8-rep-aaaaaaaaaaaa1', 'Please update the app and try again.', null)$$, 'E17. support replies publicly');
select lives_ok($$select public.admin_support_reply('80000000-0000-0000-0000-0000000000e1', 'p8-rep-aaaaaaaaaaaa1', 'Please update the app and try again.', null)$$, 'E17. the same reply request is retried (Phase 07 idempotency)');
select lives_ok($$select public.admin_support_add_note('80000000-0000-0000-0000-0000000000e1', 'INTERNAL note: user may be a duplicate')$$, 'E18. support writes an internal note');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' and notification_type = 'support_reply'), 1::bigint, 'E17. exactly one reply notification (retry and internal note added none)');
select is((select category || '|' || destination from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' and notification_type = 'support_reply'), 'support_updates|/worker/support/80000000-0000-0000-0000-0000000000e1', 'E17. category + destination to the ticket');
select ok(not exists (select 1 from public.notifications where message like '%INTERNAL%' or title like '%INTERNAL%'), 'E18. internal notes never appear in any notification');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000009","role":"authenticated"}';
select lives_ok($$select public.admin_support_reply('80000000-0000-0000-0000-0000000000e1', 'p8-rep-aaaaaaaaaaaa2', 'One more thing to check.', null)$$, 'E19. a second public reply');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.support_reply('80000000-0000-0000-0000-0000000000e1', 'p8-rep-uuuuuuuuuuu1', 'Thanks, that fixed it.', null)$$, 'E19. the ticket owner replies');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' and notification_type = 'support_reply'), 2::bigint, 'E19. each public admin reply notifies once; the owner is not notified about his own reply');
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000009'), 0::bigint, 'E19. admins receive no user notification');

-- E20 security ----------------------------------------------------------------------------------------------------------------------------
update auth.users set encrypted_password = 'SUPERSECRETHASH123' where id = '80000000-0000-0000-0000-000000000011';
update auth.users set email_confirmed_at = now() where id = '80000000-0000-0000-0000-000000000011';
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000011' and notification_type = 'security_event'), 1::bigint, 'E20. a password change creates one security notification; an unrelated auth update creates none');
select is((select category || '|' || destination || '|' || title from public.notifications where user_id = '80000000-0000-0000-0000-000000000011' and notification_type = 'security_event'), 'account_security|/account|Your password was changed', 'E20. category, destination, title');
update auth.users set email = 'p8workeronly-new@example.test' where id = '80000000-0000-0000-0000-000000000011';
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000011' and title = 'Your e-mail address was changed'), 1::bigint, 'E21. an e-mail change creates one security notification');
select ok(not exists (select 1 from public.notifications where message like '%SUPERSECRET%' or message like '%@example.test%' or metadata::text like '%SUPERSECRET%'), 'E21. no secret, hash or address is ever in a notification');

-- ---- N. notification RPCs + RLS -----------------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((public.my_notifications_list('all', null, 50, 0) ->> 'total')::int, 3, 'N1. worker 1 sees only his own three notifications (approval + 2 support replies)');
select is((public.my_notifications_list('all', 'support_updates', 1, 0) -> 'items' -> 0 ->> 'category'), 'support_updates', 'N2. the category filter works');
select is((public.my_notifications_list('all', 'support_updates', 1, 0) ->> 'hasNext')::boolean, true, 'N3. pagination: one per page, there is a next page');
select is((public.my_notifications_list('all', 'support_updates', 1, 1) ->> 'hasNext')::boolean, false, 'N3. ... and the last page has no next');
select is((public.my_notifications_list('unread', null, 50, 0) ->> 'total')::int, (public.my_notification_unread_count()), 'N4. the unread filter equals the unread count');
select throws_ok($$select public.my_notifications_list('bogus', null, 10, 0)$$, '23514', 'invalid_filter', 'N5. an invalid filter is refused');
select throws_ok($$select public.my_notifications_list('all', null, 500, 0)$$, '23514', 'invalid_page', 'N5. an unbounded page size is refused');
select throws_ok($$select public.my_notifications_list('all', 'nope', 10, 0)$$, '23514', 'invalid_category', 'N5. an unknown category is refused');
select is((select count(*) from public.notifications), (select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000002'), 'N6. RLS: a direct SELECT returns only his own rows');
select throws_ok($$update public.notifications set title = 'hacked' where user_id = '80000000-0000-0000-0000-000000000002'$$, '42501', null, 'N7. the title column cannot be updated by the user');
select throws_ok($$insert into public.notifications (user_id, notification_type, category, title, message) values ('80000000-0000-0000-0000-000000000002', 'task_approved', 'task_updates', 'fake', 'fake')$$, '42501', null, 'N8. users cannot create notifications');
select lives_ok($$select public.my_notification_set_read((select id from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' limit 1), false)$$, 'N9. mark one unread works');
select is((public.my_notifications_mark_all_read('support_updates') ->> 'updated')::int, 2, 'N10. mark all read (one category) updates only that category');
select is((public.my_notifications_mark_all_read(null) ->> 'unread')::int, 0, 'N10. mark all read leaves zero unread');
reset role;
select set_config('p8.nid', (select id::text from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' limit 1), true);
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000013","role":"authenticated"}';
select throws_ok($$select public.my_notification_set_read(current_setting('p8.nid')::uuid, true)$$, 'P0002', 'notification_not_found', 'N11. user B cannot mark user A''s notification');
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000002'), 0::bigint, 'N11. user B cannot read user A''s notifications');
select is((public.my_notifications_mark_all_read(null) ->> 'updated')::int, 3, 'N12. user B marks only his own (3) read');
reset role;
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000002' and is_read), 3::bigint, 'N12. ... user A''s state is unchanged by it');
select throws_ok($$update public.notifications set title = 'changed by system' where user_id = '80000000-0000-0000-0000-000000000002'$$, '23001', 'notification_immutable', 'N13. even a privileged update cannot rewrite a notification (guard trigger)');
select throws_ok($$insert into public.notifications (user_id, notification_type, category, title, message, destination) values ('80000000-0000-0000-0000-000000000002', 'task_approved', 'task_updates', 't', 'm', 'https://evil.example/x')$$, '23514', null, 'N14. an external destination is rejected by the database');
select throws_ok($$insert into public.notifications (user_id, notification_type, category, title, message, destination) values ('80000000-0000-0000-0000-000000000002', 'task_approved', 'task_updates', 't', 'm', '//evil.example')$$, '23514', null, 'N14. a protocol-relative destination is rejected');
select throws_ok($$insert into public.notifications (user_id, notification_type, category, title, message, destination) values ('80000000-0000-0000-0000-000000000002', 'task_approved', 'task_updates', 't', 'm', '/worker/../admin')$$, '23514', null, 'N14. a traversal destination is rejected');
select throws_ok($$insert into public.notifications (user_id, notification_type, category, title, message, destination) values ('80000000-0000-0000-0000-000000000002', 'task_approved', 'task_updates', 't', 'm', '/admin/users')$$, '23514', null, 'N14. an admin destination is rejected for user notifications');
select lives_ok($$insert into public.notifications (user_id, notification_type, category, title, message, destination, idempotency_key) values ('80000000-0000-0000-0000-000000000002', 'task_approved', 'task_updates', 't', 'm', '/worker/my-tasks?x=1', 'p8-direct-1')$$, 'N14. a safe internal destination is accepted');
select throws_ok($$insert into public.notifications (user_id, notification_type, category, title, message, idempotency_key) values ('80000000-0000-0000-0000-000000000002', 'task_approved', 'task_updates', 't', 'm', 'p8-direct-1')$$, '23505', null, 'N15. the database refuses a duplicate idempotency key');
set local role anon;
select throws_ok($$select * from public.notifications$$, '42501', null, 'N16. anonymous users cannot read notifications');
select throws_ok($$select public.my_notification_unread_count()$$, '42501', null, 'N16. ... or call the notification RPCs');
reset role;

-- ---- P. preferences ---------------------------------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000013","role":"authenticated"}';
select is((select count(*) from jsonb_array_elements(public.my_notification_preferences()) e where (e ->> 'enabled')::boolean), 8::bigint, 'P3. a user with no preference rows gets all eight categories enabled by default');
select lives_ok($$select public.my_set_notification_preferences('[{"category":"wallet_updates","enabled":false},{"category":"announcements","enabled":false}]'::jsonb)$$, 'P4. user B changes two categories');
select is((select string_agg(e ->> 'category', ',' order by e ->> 'category') from jsonb_array_elements(public.my_notification_preferences()) e where not (e ->> 'enabled')::boolean), 'announcements,wallet_updates', 'P4. only those two are off; the others are independent');
select throws_ok($$select public.my_set_notification_preferences('[{"category":"bogus","enabled":true}]'::jsonb)$$, '23514', 'invalid_input', 'P5. an unknown category is refused');
select throws_ok($$select public.my_set_notification_preferences('[{"category":"wallet_updates","enabled":"yes"}]'::jsonb)$$, '23514', 'invalid_input', 'P5. a non-boolean value is refused');
select is((select count(*) from public.notification_preferences), 2::bigint, 'P6. user B sees only his own preference rows');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*) from public.notification_preferences), 0::bigint, 'P6. user A sees none of user B''s preferences');
select throws_ok($$update public.notification_preferences set enabled = true$$, '42501', null, 'P7. preferences cannot be written directly');
reset role;
select is((select count(*) from public.notification_preferences where user_id = '80000000-0000-0000-0000-000000000013' and not enabled), 2::bigint, 'P8. the preferences persisted in the database');

select set_config('p8.workers', (select count(*)::text from public.profiles p where p.account_status in ('active', 'restricted') and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'worker')), true);
-- ---- A. announcements -----------------------------------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.admin_announcement_save(null, 'Maintenance notice', 'The platform will be briefly unavailable tonight.', false, false, true, false, '{}', null, null, null)$$, 'A1. an authorised admin creates a draft for Workers');
select is((select status || '|' || revision from public.announcements where title = 'Maintenance notice'), 'draft|1', 'A1. it is a draft, revision 1');
select throws_ok($$select public.admin_announcement_save(null, 'ab', 'body', false, true, false, false, '{}', null, null, null)$$, '23514', 'invalid_title', 'A2. a too-short title is refused');
select throws_ok($$select public.admin_announcement_save(null, 'Valid title', '', false, true, false, false, '{}', null, null, null)$$, '23514', 'invalid_body', 'A2. an empty body is refused');
select throws_ok($$select public.admin_announcement_save(null, 'Valid title', repeat('x', 2001), false, true, false, false, '{}', null, null, null)$$, '23514', 'invalid_body', 'A2. an over-long body is refused');
select throws_ok($$select public.admin_announcement_save(null, 'Valid title', 'body', false, false, false, false, '{}', null, null, null)$$, '23514', 'audience_required', 'A2. no audience is refused');
select throws_ok($$select public.admin_announcement_save(null, 'Valid title', 'body', false, true, false, false, '{}', now() - interval '1 hour', null, null)$$, '23514', 'schedule_in_past', 'A2. a past schedule is refused');
select throws_ok($$select public.admin_announcement_save(null, 'Valid title', 'body', false, true, false, false, '{}', now() + interval '2 hours', now() + interval '1 hour', null)$$, '23514', 'expiry_before_publication', 'A2. an expiry before the publication time is refused');
select throws_ok($$select public.admin_announcement_save(null, 'Valid title', 'body', false, false, false, false, array['80000000-0000-0000-0000-0000000000ff']::uuid[], null, null, null)$$, '23514', 'invalid_group', 'A2. an unknown group is refused');
select lives_ok($$select public.admin_announcement_save((select id from public.announcements where title = 'Maintenance notice'), 'Maintenance notice', 'The platform will be briefly unavailable tonight (23:00 UTC).', true, false, true, false, '{}', null, null, 1)$$, 'A3. the draft is edited');
select is((select revision from public.announcements where title = 'Maintenance notice'), 2, 'A3. the revision moved to 2');
select throws_ok($$select public.admin_announcement_save((select id from public.announcements where title = 'Maintenance notice'), 'Maintenance notice', 'stale edit', true, false, true, false, '{}', null, null, 1)$$, '40001', 'announcement_changed', 'A3. a stale edit is refused (optimistic concurrency)');
-- unauthorised admins / users
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select count(*) from jsonb_array_elements(public.admin_announcement_list(null, null, null, 50, 0) -> 'items')), 1::bigint, 'U1. a view-only admin lists announcements');
select throws_ok($$select public.admin_announcement_save(null, 'Nope title', 'body', false, true, false, false, '{}', null, null, null)$$, '42501', null, 'U2. a view-only admin cannot create');
select throws_ok($$select public.admin_announcement_publish((select id from public.announcements limit 1))$$, '42501', null, 'U2. ... cannot publish');
select throws_ok($$select public.admin_announcement_expire((select id from public.announcements limit 1))$$, '42501', null, 'U2. ... cannot expire');
select throws_ok($$select public.admin_group_save(null, 'Group X', '')$$, '42501', null, 'U2. ... cannot manage groups');
select ok((public.admin_announcement_get((select id from public.announcements limit 1)) -> 'events') = 'null'::jsonb and (public.admin_announcement_get((select id from public.announcements limit 1)) -> 'failed') = 'null'::jsonb, 'U3. ... and sees neither audit events nor per-recipient details');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000007","role":"authenticated"}';
select throws_ok($$select public.admin_announcement_list(null, null, null, 10, 0)$$, '42501', null, 'U4. an admin without announcements.view cannot list');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.admin_announcement_save(null, 'Nope title', 'body', false, true, false, false, '{}', null, null, null)$$, '42501', null, 'U5. an ordinary user cannot create');
select is((select count(*) from public.announcements), 0::bigint, 'U5. an ordinary user cannot even see a draft');
select throws_ok($$select public.service_process_announcements(10, 1)$$, '42501', null, 'U6. an ordinary user cannot run the scheduler');
reset role;

-- schedule, no early publication, due processing, batches, snapshot
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.admin_announcement_schedule((select id from public.announcements where title = 'Maintenance notice'), now() - interval '1 minute')$$, '23514', 'schedule_in_past', 'H1. a past time cannot be scheduled');
select lives_ok($$select public.admin_announcement_schedule((select id from public.announcements where title = 'Maintenance notice'), now() + interval '1 hour')$$, 'H1. the draft is scheduled one hour ahead');
select is((public.admin_announcement_audience_preview(false, true, false, '{}') ->> 'recipients')::int, current_setting('p8.workers')::int, 'H2. the audience preview equals the real Worker audience');
reset role;
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select is((public.service_process_announcements(2, 5) ->> 'promoted')::int, 0, 'H3. the scheduler does NOT publish a future announcement');
reset role;
select is((select status from public.announcements where title = 'Maintenance notice'), 'scheduled', 'H3. it is still scheduled');
update public.announcements set scheduled_for = now() - interval '1 minute' where title = 'Maintenance notice';
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select is((public.service_process_announcements(2, 5) ->> 'promoted')::int, 1, 'H4. once due, the scheduler publishes it');
select is((public.service_process_announcements(2, 5) ->> 'promoted')::int, 0, 'H4. a repeated scheduler run does not publish it again');
reset role;
select is((select count(*) from public.announcement_events where event_type = 'published_by_scheduler'), 1::bigint, 'H4. exactly one publication event');
select is((select status || '|' || snapshot_done from public.announcements where title = 'Maintenance notice'), 'publishing|false', 'H5. with a batch of 2 the work is still in progress (bounded batches)');
select ok((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Maintenance notice') <= 4, 'H5. after two bounded runs at most four recipients were snapshotted');
do $$ declare i int := 0; begin
  while i < 60 and (select status from public.announcements where title = 'Maintenance notice') = 'publishing' loop
    perform private.announcement_process_batch((select id from public.announcements where title = 'Maintenance notice'), 3);
    i := i + 1;
  end loop;
end $$;
select is((select status from public.announcements where title = 'Maintenance notice'), 'published', 'H6. repeated bounded batches finish the delivery');
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Maintenance notice'),
          (select count(*) from public.profiles p where p.account_status in ('active', 'restricted') and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'worker')), 'H6. the snapshot equals the Worker audience (dual-mode accounts included, advertiser-only excluded)');
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Maintenance notice' and d.user_id = '80000000-0000-0000-0000-000000000012'), 0::bigint, 'H7. an advertiser-only account is not in the Workers audience');
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Maintenance notice' and d.user_id in ('80000000-0000-0000-0000-000000000010', '80000000-0000-0000-0000-000000000011')), 2::bigint, 'H7. dual-mode and worker-only accounts are in it');
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Maintenance notice' and d.user_id = '80000000-0000-0000-0000-000000000013' and d.state = 'skipped_preference'), 1::bigint, 'H8. a user who switched Announcements off is skipped because of the preference');
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000013' and notification_type = 'announcement'), 0::bigint, 'H8. ... and received no notification');
select is((select count(*) from public.notifications n where n.notification_type = 'announcement'), (select count(*) from public.announcement_deliveries d where d.state = 'delivered'), 'H9. one notification per delivered recipient');
select is((select category || '|' || destination from public.notifications where user_id = '80000000-0000-0000-0000-000000000010' and notification_type = 'announcement'), 'announcements|/account/notifications', 'H9. announcement notifications are in the Announcements category');
select is((select private.announcement_counts((select id from public.announcements where title = 'Maintenance notice')) ->> 'pending')::int, 0, 'H10. no recipient is left pending');
select lives_ok($$select private.announcement_process_batch((select id from public.announcements where title = 'Maintenance notice'), 50)$$, 'H11. processing a finished announcement again is harmless');
select is((select count(*) from public.notifications where notification_type = 'announcement'), (select count(distinct user_id) from public.notifications where notification_type = 'announcement'), 'H11. no user has two copies');
-- a user joining after the snapshot is not added
insert into auth.users (id, email) values ('80000000-0000-0000-0000-000000000099', 'p8late@example.test');
select is((select count(*) from public.announcement_deliveries d where d.user_id = '80000000-0000-0000-0000-000000000099'), 0::bigint, 'H12. a user created after the snapshot is not part of that announcement');
-- announcement RLS + active list
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.announcements), 1::bigint, 'R1. a delivered recipient can read the announcement');
select is(jsonb_array_length(public.my_active_announcements(5)), 1, 'R1. ... and it is in the active list');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000012","role":"authenticated"}';
select is((select count(*) from public.announcements), 0::bigint, 'R2. an account outside the audience cannot read it');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000013","role":"authenticated"}';
select is((select count(*) from public.announcements), 0::bigint, 'R3. an account that opted out cannot read it');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000010","role":"authenticated"}';
select throws_ok($$update public.announcements set title = 'x'$$, '42501', null, 'R4. users cannot edit announcements');
select is((select count(*) from public.announcement_deliveries), 0::bigint, 'R4. ... or read delivery records (RLS returns nothing)');
set local role anon;
select throws_ok($$select * from public.announcements$$, '42501', null, 'R5. anonymous users cannot read announcements');
reset role;
-- content lock
select throws_ok($$update public.announcements set title = 'rewritten history' where title = 'Maintenance notice'$$, '23001', 'announcement_content_locked', 'L1. the delivered content of a published announcement cannot be changed');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.admin_announcement_save((select id from public.announcements where title = 'Maintenance notice'), 'Changed title', 'changed', false, false, true, false, '{}', null, null, null)$$, '23001', 'announcement_content_locked', 'L1. ... not even through the admin edit function');
select is((public.admin_announcement_publish((select id from public.announcements where title = 'Maintenance notice')) ->> 'status'), 'published', 'L2. publishing again is idempotent');
reset role;
select is((select count(*) from public.announcement_events where event_type = 'publish_requested'), 0::bigint, 'L2. ... and it was a scheduler publication, so no manual publish event exists');

-- groups + overlapping audiences + immediate publish
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.admin_group_save(null, 'Beta testers', 'Early access users')$$, 'G1. an authorised admin creates a group');
select throws_ok($$select public.admin_group_save(null, 'beta testers', '')$$, '23514', 'group_name_taken', 'G1. a duplicate name is refused (case-insensitive)');
select is((public.admin_group_add_members((select id from public.notification_user_groups where name = 'Beta testers'), array['p8_02', 'P8_10', 'nobody_here']) ->> 'added')::int, 2, 'G2. two members are added by username');
select is((public.admin_group_add_members((select id from public.notification_user_groups where name = 'Beta testers'), array['p8_02', 'nobody_here']) -> 'unknown' ->> 0), 'nobody_here', 'G2. unknown usernames are reported, never invented');
select is((select count(*) from public.notification_user_group_members), 2::bigint, 'G2. re-adding an existing member does not duplicate');
select lives_ok($$select public.admin_announcement_save(null, 'Beta programme update', 'New features are coming to the beta group.', false, false, true, true, array[(select id from public.notification_user_groups where name = 'Beta testers')], null, null, null)$$, 'G3. a draft targeting Workers + Advertisers + a group (heavy overlap)');
select is((public.admin_announcement_publish((select id from public.announcements where title = 'Beta programme update')) ->> 'accepted')::boolean, true, 'G3. publishing is only acceptance');
select is((select status from public.announcements where title = 'Beta programme update'), 'publishing', 'G3. ... delivery has not finished yet (publication accepted is not delivery completed)');
select is((public.admin_announcement_process((select id from public.announcements where title = 'Beta programme update')) ->> 'state'), 'snapshot', 'G4. the first process call takes the audience snapshot');
select is((public.admin_announcement_process((select id from public.announcements where title = 'Beta programme update')) ->> 'state'), 'finished', 'G4. the second delivers it (200 per batch)');
reset role;
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Beta programme update'),
          (select count(distinct d.user_id) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Beta programme update'), 'G5. overlapping audiences produce exactly one row per user');
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Beta programme update' and d.user_id = '80000000-0000-0000-0000-000000000010'), 1::bigint, 'G5. the dual-mode group member is delivered once');
-- a group-only announcement
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.admin_announcement_save(null, 'Group only note', 'Only the beta group gets this.', false, false, false, false, array[(select id from public.notification_user_groups where name = 'Beta testers')], null, null, null)$$, 'G6. a group-only draft');
select lives_ok($$select public.admin_announcement_publish((select id from public.announcements where title = 'Group only note'))$$, 'G6. published');
select lives_ok($$select public.admin_announcement_process((select id from public.announcements where title = 'Group only note'))$$, 'G6. snapshot batch');
select lives_ok($$select public.admin_group_remove_member((select id from public.notification_user_groups where name = 'Beta testers'), '80000000-0000-0000-0000-000000000010')$$, 'G7. a member is removed after the snapshot');
select is((public.admin_announcement_process((select id from public.announcements where title = 'Group only note')) ->> 'state'), 'finished', 'G7. the delivery completes from the frozen snapshot');
reset role;
select is((select string_agg(right(d.user_id::text, 2), ',' order by d.user_id) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Group only note'), '02,10', 'G7. the removal did not change the snapshot (02 and 10 were members at publication)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.admin_group_archive((select id from public.notification_user_groups where name = 'Beta testers'))$$, 'G8. the group is archived');
select throws_ok($$select public.admin_announcement_save(null, 'Uses archived', 'body body', false, false, false, false, array[(select id from public.notification_user_groups where name = 'Beta testers')], null, null, null)$$, '23514', 'invalid_group', 'G8. an archived group cannot be targeted');
reset role;

-- failed delivery + safe retry
create function public.p8_fail() returns trigger language plpgsql as $$ begin raise exception 'simulated delivery failure'; end $$;
create trigger p8_fail_x before insert on public.notifications for each row when (new.user_id = '80000000-0000-0000-0000-000000000011' and new.notification_type = 'announcement') execute function public.p8_fail();
create trigger p8_fail_y before insert on public.notifications for each row when (new.user_id = '80000000-0000-0000-0000-000000000012' and new.notification_type = 'announcement') execute function public.p8_fail();
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.admin_announcement_save(null, 'Everyone notice', 'A notice for all users.', false, true, false, false, '{}', null, now() + interval '30 days', null)$$, 'F1. a draft for All Users with an expiry in 30 days');
select lives_ok($$select public.admin_announcement_publish((select id from public.announcements where title = 'Everyone notice'))$$, 'F1. published');
reset role;
do $$ declare i int := 0; begin while i < 40 and (select status from public.announcements where title = 'Everyone notice') = 'publishing' loop perform private.announcement_process_batch((select id from public.announcements where title = 'Everyone notice'), 5); i := i + 1; end loop; end $$;
select is((select status from public.announcements where title = 'Everyone notice'), 'published', 'F2. one failing recipient does not block the announcement');
select is((private.announcement_counts((select id from public.announcements where title = 'Everyone notice')) ->> 'failed')::int, 2, 'F2. exactly the two simulated failures are recorded as failed');
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Everyone notice' and d.state = 'failed' and d.last_error_code is not null and d.attempts = 1), 2::bigint, 'F2. with a safe error code and one attempt');
select is((private.announcement_counts((select id from public.announcements where title = 'Everyone notice')) ->> 'total')::int, (select count(*)::int from public.profiles p where p.account_status in ('active', 'restricted') and p.created_at <= (select snapshot_started_at from public.announcements where title = 'Everyone notice')), 'F3. the All Users snapshot counts each eligible account once');
select is((private.announcement_counts((select id from public.announcements where title = 'Everyone notice')) ->> 'delivered')::int + (private.announcement_counts((select id from public.announcements where title = 'Everyone notice')) ->> 'skipped_preference')::int + 2, (private.announcement_counts((select id from public.announcements where title = 'Everyone notice')) ->> 'total')::int, 'F3. delivered + skipped + failed = total (truthful counts)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(jsonb_array_length(public.admin_announcement_get((select id from public.announcements where title = 'Everyone notice')) -> 'failed'), 2, 'F4. the admin with delivery permission sees the failures');
select is((public.admin_announcement_retry_failed((select id from public.announcements where title = 'Everyone notice')) ->> 'retried')::int, 2, 'F5. retry requeues both');
reset role;
select lives_ok($$select private.announcement_process_batch((select id from public.announcements where title = 'Everyone notice'), 50)$$, 'F5. the retry batch runs (both fail again: attempt 2)');
drop trigger p8_fail_x on public.notifications;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((public.admin_announcement_retry_failed((select id from public.announcements where title = 'Everyone notice')) ->> 'retried')::int, 2, 'F6. second retry (attempt 3 pending) after one cause is fixed');
reset role;
select lives_ok($$select private.announcement_process_batch((select id from public.announcements where title = 'Everyone notice'), 50)$$, 'F6. runs');
select is((select state || '|' || attempts from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Everyone notice' and d.user_id = '80000000-0000-0000-0000-000000000011'), 'delivered|3', 'F6. the fixed recipient is delivered on the retry');
select is((select count(*) from public.notifications where user_id = '80000000-0000-0000-0000-000000000011' and notification_type = 'announcement'), 3::bigint, 'F6. the fixed recipient has one copy of each of the three announcements addressed to him');
select is((select count(*) from public.notifications n join public.announcements a on n.related_entity_id = a.id where a.title = 'Everyone notice'), (select count(distinct n.user_id) from public.notifications n join public.announcements a on n.related_entity_id = a.id where a.title = 'Everyone notice'), 'F6. retry never duplicated a successful delivery');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((public.admin_announcement_retry_failed((select id from public.announcements where title = 'Everyone notice')) ->> 'exhausted')::int, 1, 'F7. the retry limit holds: the persistently failing recipient is reported as exhausted');
select is((public.admin_announcement_retry_failed((select id from public.announcements where title = 'Everyone notice')) ->> 'retried')::int, 0, 'F7. ... and is not retried again');
reset role;
drop trigger p8_fail_y on public.notifications;

-- expiry
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((public.admin_announcement_expire((select id from public.announcements where title = 'Everyone notice')) ->> 'status'), 'expired', 'X1. an admin expires an announcement');
select is((public.admin_announcement_expire((select id from public.announcements where title = 'Everyone notice')) ->> 'status'), 'expired', 'X1. expiring twice is safe');
reset role;
select ok((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Everyone notice') > 0 and (select count(*) from public.notifications n join public.announcements a on n.related_entity_id = a.id where a.title = 'Everyone notice') > 0, 'X2. delivery rows and delivered notifications are preserved after expiry');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.announcements where title = 'Everyone notice'), 0::bigint, 'X3. an expired announcement is no longer readable by recipients');
select is((select count(*) from jsonb_array_elements(public.my_active_announcements(20)) e where e ->> 'title' = 'Everyone notice'), 0::bigint, 'X3. ... and is not active');
reset role;
-- automatic expiry, correct even before the scheduler runs
update public.announcements set published_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where title = 'Beta programme update';
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.announcements where title = 'Beta programme update'), 0::bigint, 'X4. a due expiry hides the announcement immediately, even if the scheduler is late');
reset role;
select is((select status from public.announcements where title = 'Beta programme update'), 'published', 'X4. ... while the stored status is still published until the scheduler runs');
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select is((public.service_process_announcements(50, 5) ->> 'expired')::int, 1, 'X5. the scheduler then marks it expired');
select is((public.service_process_announcements(50, 5) ->> 'expired')::int, 0, 'X5. repeated runs expire nothing twice');
reset role;
select is((select status from public.announcements where title = 'Beta programme update'), 'expired', 'X5. status expired');
select is((select count(*) from public.announcements where title in ('Maintenance notice', 'Beta programme update', 'Group only note', 'Everyone notice')), 4::bigint, 'X6. no announcement row was deleted');
update public.announcements set expires_at = now() + interval '5 minutes' where title = 'Group only note';
-- scheduled announcement that expires before it publishes
insert into public.announcements (title, body, status, scheduled_for, expires_at, target_all, created_by, published_at)
  values ('Never published', 'body body', 'scheduled', now() - interval '2 hours', now() - interval '1 hour', true, '80000000-0000-0000-0000-000000000004', null);
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select is((public.service_process_announcements(50, 5) ->> 'expired')::int, 1, 'X7. a scheduled announcement that is already past its expiry is expired, not delivered');
reset role;
select is((select count(*) from public.announcement_deliveries d join public.announcements a on a.id = d.announcement_id where a.title = 'Never published'), 0::bigint, 'X7. nothing was delivered for it');
select throws_ok($$update public.announcements set status = 'draft' where title = 'Never published'$$, '23001', 'invalid_announcement_transition', 'X8. an expired announcement cannot be moved back by direct SQL');

-- audit
select ok((select count(*) from public.announcement_events where event_type in ('created', 'edited', 'scheduled', 'published_by_scheduler', 'delivery_finished', 'retry_failed', 'expired_manually', 'expired_automatically')) >= 8, 'T1. the announcement lifecycle is in the audit history');
select throws_ok($$update public.announcement_events set event_type = 'tampered'$$, null, null, 'T2. the audit history is append-only (update refused)');
select throws_ok($$delete from public.announcement_events$$, null, null, 'T2. ... and delete refused');
select ok((select count(*) from public.admin_activity_logs where action in ('announcement_create', 'announcement_edit', 'announcement_schedule', 'announcement_publish', 'announcement_expire', 'announcement_retry_failed', 'notification_group_create', 'notification_group_add_members') and admin_user_id = '80000000-0000-0000-0000-000000000004') >= 7, 'T3. admin actions are also recorded in the admin activity log with the actor');
select ok((select event_type || to_char(created_at, 'YYYY') from public.announcement_events order by created_at limit 1) is not null and (select bool_and(details::text not like '%password%' and details::text not like '%@%') from public.announcement_events), 'T4. audit details contain no secrets or e-mail addresses');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000004","role":"authenticated"}';
select ok((select count(*) from public.announcement_events) > 0, 'T5. an admin with announcements.audit can read the audit events');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select count(*) from public.announcement_events), 0::bigint, 'T5. a view-only admin cannot');
select throws_ok($$insert into public.admin_role_permissions (role_id, permission_id) select r.id, p.id from public.admin_roles r, public.admin_permissions p where r.code = 'p8_ann_viewer' and p.code = 'announcements.publish'$$, '42501', null, 'T6. an administrator cannot grant himself new permissions');
set local "request.jwt.claims" to '{"sub":"80000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*) from public.announcement_events), 0::bigint, 'T7. ordinary users cannot read the audit events');
select is((select count(*) from public.notification_user_groups), 0::bigint, 'T7. ... nor the groups');
reset role;

select * from finish();
rollback;
