-- Phase 06: Pro campaign requests (fixed pricing, manual approval), privileges, rate limit, storage policies.
begin;
select plan(71);

insert into auth.users (id, email) values
  ('99999999-1111-1111-1111-111111111111', 'padv@example.test'),
  ('99999999-2222-2222-2222-222222222222', 'padv2@example.test'),
  ('99999999-3333-3333-3333-333333333333', 'pwork@example.test'),
  ('99999999-0000-0000-0000-000000000001', 'pmod@example.test'),
  ('99999999-0000-0000-0000-000000000002', 'psup@example.test'),
  ('99999999-0000-0000-0000-000000000003', 'pfin@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select u.id::uuid, r.id from (values ('99999999-0000-0000-0000-000000000001','moderator'),('99999999-0000-0000-0000-000000000002','support_admin'),('99999999-0000-0000-0000-000000000003','finance_admin')) u(id, code)
  join public.admin_roles r on r.code = u.code;
do $$ begin
  perform private.apply_wallet_transaction('99999999-1111-1111-1111-111111111111', 'deposit_credit', 100, 0, 'p6p-fund-1', null, null, null, null, '{}');
  perform private.apply_wallet_transaction('99999999-2222-2222-2222-222222222222', 'deposit_credit', 3, 0, 'p6p-fund-2', null, null, null, null, '{}');
end $$;
create schema p6t;
grant usage on schema p6t to public;

-- ---- A. requests ----------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"99999999-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.create_pro_campaign_request('instagram', 'Create accounts', 'Create 100 accounts', 'Screenshot of each profile', 'https://example.test/brief', 100, '99000000-0000-0000-0000-000000000001')$$, 'A1. the advertiser requests a Pro campaign (Instagram, 100 accounts)');
select is(public.create_pro_campaign_request('instagram', 'Create accounts', 'Create 100 accounts', 'Screenshot of each profile', 'https://example.test/brief', 100, '99000000-0000-0000-0000-000000000001'), '99000000-0000-0000-0000-000000000001'::uuid, 'A1. replaying the same request id returns the same request (idempotent)');
select is((select count(*) from public.pro_campaign_requests), 1::bigint, 'A1. ... and no second row exists');
select is((select (select slug from public.networks n where n.id = r.network_id) from public.pro_campaign_requests r), 'instagram', 'A2. the network was derived from the category on the server');
select throws_ok($$select public.create_pro_campaign_request('survey', 't', 'd', 'p', 'https://example.test/x', 100)$$, '23514', 'invalid_pro_category', 'A3. a legacy category is not an approved Pro category');
select throws_ok($$select public.create_pro_campaign_request('tiktok', 't', 'd', 'p', 'https://example.test/x', 150)$$, '23514', null, 'A4. quantity must be a multiple of 100 (150 refused)');
select throws_ok($$select public.create_pro_campaign_request('tiktok', 't', 'd', 'p', 'https://example.test/x', 0)$$, '23514', null, 'A4. quantity 0 refused');
select throws_ok($$select public.create_pro_campaign_request('tiktok', 't', 'd', 'p', 'https://example.test/x', 10100)$$, '23514', null, 'A4. more than 10,000 refused');
select throws_ok($$select public.create_pro_campaign_request('tiktok', 't', 'd', 'p', 'javascript:alert(1)', 100)$$, '23514', null, 'A5. a non-http link is refused');
select lives_ok($$select public.create_pro_campaign_request('android_app_download', 'Install', 'Install the app', 'Screenshot of the installed app', 'https://example.test/app', 200, '99000000-0000-0000-0000-000000000002')$$, 'A6. Android App Download is a general Pro campaign (no network)');
select is((select network_id from public.pro_campaign_requests where id = '99000000-0000-0000-0000-000000000002'), null::uuid, 'A6. ... with no network');
select throws_ok($$insert into public.pro_campaign_requests (advertiser_id, category, title, description, proof_requirements, target_url, quantity) values ('99999999-1111-1111-1111-111111111111', 'instagram', 't', 'd', 'p', 'https://x.test', 100)$$, '42501', null, 'A7. no direct INSERT into the request table');
select throws_ok($$update public.pro_campaign_requests set status = 'approved'$$, '42501', null, 'A7. no direct UPDATE (an advertiser cannot approve their own request)');
select throws_ok($$select public.admin_review_pro_campaign_request('99000000-0000-0000-0000-000000000001', true, null)$$, '42501', null, 'A8. an advertiser cannot approve');
set local "request.jwt.claims" to '{"sub":"99999999-2222-2222-2222-222222222222","role":"authenticated"}';
select throws_ok($$select public.create_pro_campaign_request('instagram', 't', 'd', 'p', 'https://x.test', 100, '99000000-0000-0000-0000-000000000001')$$, '23505', 'request_id_conflict', 'A9. another advertiser cannot reuse the request id');
select is((select count(*) from public.pro_campaign_requests), 0::bigint, 'A9. and cannot see the first advertiser''s requests');
select lives_ok($$select public.create_pro_campaign_request('facebook', 'Poor', 'd', 'p', 'https://example.test/f', 100, '99000000-0000-0000-0000-000000000003')$$, 'A10. an advertiser with only 3 USD can still ASK (nothing is charged yet)');
reset role;
select is((select available_balance from public.wallets where user_id = '99999999-1111-1111-1111-111111111111'), 100::numeric(20,8), 'A11. requesting charges nothing');

-- ---- B. admin review --------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"99999999-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.admin_review_pro_campaign_request('99000000-0000-0000-0000-000000000001', true, null)$$, '42501', null, 'B1. an admin without pro_campaigns.review is refused');
set local "request.jwt.claims" to '{"sub":"99999999-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*) from public.pro_campaign_requests), 3::bigint, 'B2. a Pro reviewer sees the requests');
select throws_ok($$select public.admin_review_pro_campaign_request('99000000-0000-0000-0000-000000000003', true, null)$$, '23514', 'insufficient_funds', 'B3. insufficient funds at approval: the approval fails');
select lives_ok($$select public.admin_review_pro_campaign_request('99000000-0000-0000-0000-000000000001', true, null)$$, 'B4. approval charges and launches in one step');
select throws_ok($$select public.admin_review_pro_campaign_request('99000000-0000-0000-0000-000000000001', true, null)$$, '23514', 'pro_request_not_pending', 'B5. a second approval is refused');
select throws_ok($$select public.admin_review_pro_campaign_request('99000000-0000-0000-0000-000000000002', false, '')$$, '23514', 'rejection_reason_required', 'B6. rejection needs a reason');
select lives_ok($$select public.admin_review_pro_campaign_request('99000000-0000-0000-0000-000000000002', false, 'Not allowed')$$, 'B6. rejection with a reason');
reset role;
select is((select status::text from public.pro_campaign_requests where id = '99000000-0000-0000-0000-000000000003'), 'pending', 'B3. the unfunded request stays pending (no campaign, no charge)');
select is((select count(*) from public.campaigns where campaign_type = 'pro'), 1::bigint, 'B4. exactly one Pro campaign exists');
select is((select available_balance from public.wallets where user_id = '99999999-1111-1111-1111-111111111111'), 95::numeric(20,8), 'B4. exactly 5 USD (100 accounts) were charged');
select is((select count(*) from public.wallet_transactions where user_id = '99999999-1111-1111-1111-111111111111' and transaction_type = 'campaign_charge'), 1::bigint, 'B4. exactly one ledger charge');
select is((select advertiser_price_snapshot::text || '/' || worker_reward_snapshot::text || '/' || platform_commission_snapshot::text from public.campaigns where campaign_type = 'pro'), '50.0000/20.0000/30.0000', 'B4. fixed pricing per 1000 accounts: 50 / 20 / 30 (= 5 / 2 / 3 per 100)');
select is((select budget_total from public.campaigns where campaign_type = 'pro'), 5::numeric(20,8), 'B4. budget 5.00');
select is((select review_mode::text from public.campaigns where campaign_type = 'pro'), 'manual', 'B4. Pro review is manual');
select is((select status::text from public.pro_campaign_requests where id = '99000000-0000-0000-0000-000000000001'), 'approved', 'B4. request approved');
select is((select count(*) from public.pro_campaign_details d join public.campaigns c on c.id = d.campaign_id where c.campaign_type = 'pro' and d.category = 'instagram'), 1::bigint, 'B4. details recorded');
select is((select count(*) from public.campaign_events e join public.campaigns c on c.id = e.campaign_id where c.campaign_type = 'pro' and e.event_type = 'launched'), 1::bigint, 'B4. launch event');
select is((select available_balance from public.wallets where user_id = '99999999-2222-2222-2222-222222222222'), 3::numeric(20,8), 'B6. a rejection moved no money');
select is((select count(*) from public.wallet_transactions where user_id = '99999999-2222-2222-2222-222222222222' and transaction_type <> 'deposit_credit'), 0::bigint, 'B6. and created no refund / credit transaction');
select is((select count(*) from public.admin_activity_logs where action = 'approve_pro_campaign_request'), 1::bigint, 'B7. the approval is audited');
select is((select count(*) from public.admin_activity_logs where action = 'reject_pro_campaign_request'), 1::bigint, 'B7. the rejection is audited');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"99999999-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$select worker_reward_snapshot from public.campaigns$$, '42501', null, 'B8. the advertiser cannot read the Pro per-worker reward');
select is((select worker_pool_total from public.get_my_campaign_stats((select id from public.campaigns where campaign_type = 'pro'))), null::numeric, 'B8. the Pro stats disclose no pool / reward either');
select throws_ok($$update public.campaigns set target_url = 'https://evil.test'$$, '42501', null, 'B9. campaigns cannot be edited after launch (no UPDATE grant)');
reset role;
select throws_ok($$update public.campaigns set target_url = 'https://evil.test' where campaign_type = 'pro'$$, '23001', null, 'B9. ... even the table owner cannot edit the launch snapshot');

-- ---- C. rate limit --------------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"99999999-3333-3333-3333-333333333333","role":"authenticated"}';
select is(public.consume_rate_limit('p6-test', 2, 60), true, 'C1. first hit allowed');
select is(public.consume_rate_limit('p6-test', 2, 60), true, 'C1. second hit allowed');
select is(public.consume_rate_limit('p6-test', 2, 60), false, 'C1. the third hit inside the window is refused');
select is(public.consume_rate_limit('p6-other', 2, 60), true, 'C2. another bucket has its own allowance');
select throws_ok($$select public.consume_rate_limit('bad bucket!', 2, 60)$$, '23514', 'invalid_rate_limit_arguments', 'C3. a malformed bucket is refused');
set local "request.jwt.claims" to '{"sub":"99999999-1111-1111-1111-111111111111","role":"authenticated"}';
select is(public.consume_rate_limit('p6-test', 2, 60), true, 'C4. another user has their own allowance (the key contains auth.uid())');
select throws_ok($$select * from private.rate_limits$$, '42501', null, 'C5. the counter table is not readable by users');
reset role;
set local "request.jwt.claims" to '{}';
select throws_ok($$select public.consume_rate_limit('x', 1, 1)$$, '28000', 'not_authenticated', 'C6. anonymous (no uid) callers are refused');

-- ---- D. privileges ----------------------------------------------------------------------------------------------------------
select is((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
    'issue_verification_code', 'escalate_verification_to_manual_review', 'is_screenshot_duplicate', 'record_network_account_screenshot', 'expire_verification_requests')
   and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('anon', p.oid, 'EXECUTE'))), 0::bigint, 'D1. the five pipeline functions are executable by neither authenticated nor anon');
select is((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
    'issue_verification_code', 'escalate_verification_to_manual_review', 'is_screenshot_duplicate', 'record_network_account_screenshot', 'expire_verification_requests')
   and has_function_privilege('service_role', p.oid, 'EXECUTE')), 5::bigint, 'D1. ... but service_role can execute all five');
select is((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid::regprocedure::text ~ '^(admin_|search_available|get_task_details|cancel_task_res|get_my_|create_pro|consume_rate)'
   and has_function_privilege('anon', p.oid, 'EXECUTE')), 0::bigint, 'D2. anon can execute none of the new user / admin functions');
select is(has_table_privilege('authenticated', 'public.network_account_screenshots', 'INSERT'), false, 'D3. no browser INSERT on evidence rows');
select is(has_table_privilege('authenticated', 'public.campaign_events', 'INSERT'), false, 'D3. no browser INSERT on campaign events');
select is(has_table_privilege('anon', 'public.pro_campaign_requests', 'SELECT'), false, 'D3. anon cannot read Pro requests');
select is(has_column_privilege('authenticated', 'public.campaigns', 'worker_reward_snapshot', 'SELECT'), false, 'D4. worker_reward_snapshot is not readable by authenticated');
select is(has_column_privilege('authenticated', 'public.campaigns', 'platform_commission_snapshot', 'SELECT'), false, 'D4. platform_commission_snapshot is not readable by authenticated');
select is(has_column_privilege('authenticated', 'public.campaigns', 'budget_total', 'SELECT'), true, 'D4. the advertiser keeps their budget / price columns');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
            and p.proname in ('issue_verification_code', 'admin_decide_verification', 'admin_review_pro_campaign_request', 'create_pro_campaign_request', 'cancel_task_reservation')
            and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""')), 0::bigint, 'D5. every new SECURITY DEFINER function pins search_path = ""');

-- ---- E. storage policies -----------------------------------------------------------------------------------------------------
select is((select count(*) from storage.buckets where id in ('network-evidence', 'task-proofs', 'deposit-proofs') and not public), 3::bigint, 'E1. the three evidence buckets exist and are PRIVATE');
select is((select count(*) from storage.buckets where id in ('network-evidence', 'task-proofs', 'deposit-proofs') and file_size_limit = 5242880), 3::bigint, 'E1. 5 MB file size limit on each');
select is((select count(*) from storage.buckets where id = 'network-evidence' and allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp']), 1::bigint, 'E1. only png / jpeg / webp are allowed');
insert into storage.objects (bucket_id, name, owner) values
  ('network-evidence', '99999999-3333-3333-3333-333333333333/r1/a.png', '99999999-3333-3333-3333-333333333333'),
  ('task-proofs', '99999999-3333-3333-3333-333333333333/r1/b.png', '99999999-3333-3333-3333-333333333333');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"99999999-3333-3333-3333-333333333333","role":"authenticated"}';
select is((select count(*) from storage.objects), 2::bigint, 'E2. the owner reads their own files');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('network-evidence', '99999999-3333-3333-3333-333333333333/r1/c.png')$$, '42501', null, 'E3. browsers cannot upload (no insert policy)');
update storage.objects set name = 'x';
delete from storage.objects;
reset role;
select is((select count(*) from storage.objects), 2::bigint, 'E3. the owner''s files are still there after the update/delete attempts (no policy allows them)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"99999999-1111-1111-1111-111111111111","role":"authenticated"}';
select is((select count(*) from storage.objects), 0::bigint, 'E4. another user reads nothing');
set local "request.jwt.claims" to '{"sub":"99999999-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select string_agg(bucket_id, ',' order by bucket_id) from storage.objects), 'network-evidence,task-proofs', 'E5. a moderator (verification.view + task_reviews.view) reads evidence and proofs');
set local "request.jwt.claims" to '{"sub":"99999999-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*) from storage.objects), 0::bigint, 'E6. support_admin (neither permission) reads neither');
set local "request.jwt.claims" to '{"sub":"99999999-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*) from storage.objects where bucket_id = 'task-proofs'), 0::bigint, 'E7. finance_admin cannot read task proofs');
reset role;
select * from finish();
rollback;
