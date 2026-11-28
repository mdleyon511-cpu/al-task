-- Phase 06: task search/details/cancel, approval rate, queued review, campaign privacy + events, admin readers, Pro requests.
begin;
select plan(91);

create schema p6t;
grant usage on schema p6t to public;
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-0000000008' || lpad(g::text, 2, '0'))::uuid, 'w' || g || '@example.test' from generate_series(1, 14) g;
insert into auth.users (id, email) values
  ('88888888-1111-1111-1111-111111111111', 'adv@example.test'),
  ('88888888-2222-2222-2222-222222222222', 'adv2@example.test'),
  ('88888888-0000-0000-0000-000000000001', 'mod@example.test'),
  ('88888888-0000-0000-0000-000000000002', 'sup@example.test'),
  ('88888888-0000-0000-0000-000000000003', 'fin@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select u.id::uuid, r.id from (values ('88888888-0000-0000-0000-000000000001','moderator'),('88888888-0000-0000-0000-000000000002','support_admin'),('88888888-0000-0000-0000-000000000003','finance_admin')) u(id, code)
  join public.admin_roles r on r.code = u.code;
insert into public.networks (id, name, slug, sort_order, min_public_posts) values
  ('00000000-0000-0000-0000-0000000008a1', 'P6 Net A', 'p6-a', 981, 0),
  ('00000000-0000-0000-0000-0000000008a2', 'P6 Net B', 'p6-b', 982, 0);
insert into public.services (id, network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000) values
  ('00000000-0000-0000-0000-0000000008b1', '00000000-0000-0000-0000-0000000008a1', 'Like Alpha', 'like', 'like', 4, 2, 2),
  ('00000000-0000-0000-0000-0000000008b2', '00000000-0000-0000-0000-0000000008a2', 'Comment Beta', 'comment', 'comment', 7, 4, 3);
insert into public.service_instruction_templates (service_id, title, instructions) values
  ('00000000-0000-0000-0000-0000000008b1', 'T1', 'Like the post'), ('00000000-0000-0000-0000-0000000008b2', 'T2', 'Comment on the post');
-- workers 1..14 get a VERIFIED account on net A; workers 1..3 also on net B; worker 14 only has net A
insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
  select p.id, n.id, 'u' || right(p.id::text, 2) || right(n.id::text, 1), 'p6u' || right(p.id::text, 2) || right(n.id::text, 1), 'pending', true, true
    from public.profiles p cross join public.networks n
   where p.id::text like '00000000-0000-0000-0000-0000000008%' and n.id = '00000000-0000-0000-0000-0000000008a1'
      or (p.id::text in ('00000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-000000000803') and n.id = '00000000-0000-0000-0000-0000000008a2');
insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.status = 'pending';
update public.user_network_accounts set status = 'verified', verified_at = now() where status = 'pending';
do $$ begin
  perform private.apply_wallet_transaction('88888888-1111-1111-1111-111111111111', 'deposit_credit', 100, 0, 'p6-fund-adv', null, null, null, null, '{}');
  perform private.apply_wallet_transaction('88888888-2222-2222-2222-222222222222', 'deposit_credit', 3, 0, 'p6-fund-adv2', null, null, null, null, '{}');
end $$;

-- ---- A. launch + campaign privacy + events ----------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"88888888-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000008b1'::uuid, 'https://t.example/p1', 5, null, null, null, '88000000-0000-0000-0000-000000000001'::uuid)$$, 'A1. advertiser launches C1 (5 units, regular)');
select lives_ok($$select public.launch_campaign('00000000-0000-0000-0000-0000000008b2'::uuid, 'https://t.example/p2', 4, null, null, null, '88000000-0000-0000-0000-000000000002'::uuid)$$, 'A1. advertiser launches C2 on network B');
select is((select count(*) from public.campaigns), 2::bigint, 'A2. advertiser sees their own campaigns');
select throws_ok($$select worker_reward_snapshot from public.campaigns$$, '42501', null, 'A3. advertiser cannot read the per-worker reward snapshot');
select throws_ok($$select * from public.campaigns$$, '42501', null, 'A3. SELECT * is refused (internal columns)');
select throws_ok($$select platform_commission_snapshot from public.campaigns$$, '42501', null, 'A3. advertiser cannot read the commission snapshot');
select is((select budget_total from public.campaigns where id = '88000000-0000-0000-0000-000000000001'), 0.02::numeric(20,8), 'A4. budget is exact: 5 units x 4 per 1000');
select is((select quantity_total from public.get_my_campaign_stats('88000000-0000-0000-0000-000000000001')), 5, 'A5. own stats work');
select is((select worker_pool_total from public.get_my_campaign_stats('88000000-0000-0000-0000-000000000001')), 0.01::numeric, 'A5. regular campaigns disclose the worker pool total only (5 x 2 / 1000)');
reset role;
select is((select count(*) from public.campaign_events where campaign_id = '88000000-0000-0000-0000-000000000001' and event_type = 'launched'), 1::bigint, 'A6. a launch event was recorded');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"88888888-2222-2222-2222-222222222222","role":"authenticated"}';
select is((select count(*) from public.campaigns), 0::bigint, 'A7. another advertiser sees none of them');
select throws_ok($$select * from public.get_my_campaign_stats('88000000-0000-0000-0000-000000000001')$$, 'P0002', 'campaign_not_found', 'A7. ... and cannot read their stats');
select is((select count(*) from public.campaign_events), 0::bigint, 'A7. ... nor their events');
set local "request.jwt.claims" to '{"sub":"88888888-0000-0000-0000-000000000001","role":"authenticated"}';
select is(((public.admin_get_campaign('88000000-0000-0000-0000-000000000001')) ->> 'worker_reward_snapshot')::numeric, 2::numeric, 'A8. a campaigns.view admin reads the full snapshot through the RPC');
select is((select count(*) from public.admin_list_campaigns(null, null, null, 25, 0)), 2::bigint, 'A8. admin campaign list');
select is((select count(*) from public.admin_list_campaigns('active', 'regular', 'CMP', 25, 0)), 2::bigint, 'A8. filters work');
set local "request.jwt.claims" to '{"sub":"88888888-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select * from public.admin_get_campaign('88000000-0000-0000-0000-000000000001')$$, '42501', null, 'A9. an admin without campaigns.view is refused');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000801","role":"authenticated"}';
select throws_ok($$select * from public.admin_list_campaigns(null, null, null, 25, 0)$$, '42501', null, 'A9. a worker is refused');
reset role;

-- ---- B. search / details / cancel -------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000814","role":"authenticated"}';
select is((select count(*) from public.search_available_tasks(null, null, null, 20, 0)), 1::bigint, 'B1. a worker verified on net A only sees the net A task');
select is((select count(*) from public.search_available_tasks('p6-b', null, null, 20, 0)), 0::bigint, 'B1. net B tasks stay hidden without a verified net B account');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000801","role":"authenticated"}';
select is((select count(*) from public.search_available_tasks(null, null, null, 20, 0)), 2::bigint, 'B2. a worker verified on both sees both');
select is((select count(*) from public.search_available_tasks('p6-b', null, null, 20, 0)), 1::bigint, 'B2. network filter');
select is((select count(*) from public.search_available_tasks(null, 'comment', null, 20, 0)), 1::bigint, 'B2. category filter');
select is((select count(*) from public.search_available_tasks(null, null, 'beta', 20, 0)), 1::bigint, 'B2. text search');
select is((select count(*) from public.search_available_tasks(null, null, '%', 20, 0)), 2::bigint, 'B2. LIKE wildcards in the search text are neutralised');
select is((select max(total_count) from public.search_available_tasks(null, null, null, 1, 0)), 2::bigint, 'B3. total_count is the unpaged total');
select is((select count(*) from public.search_available_tasks(null, null, null, 1, 1)), 1::bigint, 'B3. paging');
select is((public.get_task_details('88000000-0000-0000-0000-000000000001') ->> 'state'), 'available', 'B4. details before starting: available');
select is((public.get_task_details('88000000-0000-0000-0000-000000000001') ->> 'target_url'), null, 'B4. the target link is NOT revealed before the task is started');
select is((public.get_task_details('88000000-0000-0000-0000-000000000001') ->> 'instructions'), 'Like the post', 'B4. instructions are visible');
select lives_ok($$select public.reserve_task('88000000-0000-0000-0000-000000000001')$$, 'B5. worker 1 starts the task');
select is((public.get_task_details('88000000-0000-0000-0000-000000000001') ->> 'target_url'), 'https://t.example/p1', 'B5. after starting, the link is revealed');
select is((select count(*) from public.search_available_tasks(null, null, null, 20, 0)), 1::bigint, 'B5. the started task leaves the available list');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000814","role":"authenticated"}';
select throws_ok($$select public.get_task_details('88000000-0000-0000-0000-000000000002')$$, '23514', 'campaign_not_available', 'B6. details of a task the worker is not eligible for are refused');
reset role;

-- cancel: only the owner, only while in progress; the slot returns
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000802","role":"authenticated"}';
select throws_ok($$select public.cancel_task_reservation((select id from public.task_reservations limit 1))$$, 'P0002', 'reservation_not_found', 'C1. a worker cannot cancel someone else''s reservation');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000801","role":"authenticated"}';
select lives_ok($$select public.cancel_task_reservation((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000801' and status = 'active'))$$, 'C2. the worker cancels their own in-progress task');
select throws_ok($$select public.cancel_task_reservation((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000801' order by created_at desc limit 1))$$, '23514', 'reservation_not_active', 'C2. cancelling twice is refused');
select is((select remaining_slots from public.search_available_tasks(null, null, null, 20, 0) where campaign_id = '88000000-0000-0000-0000-000000000001'), 5, 'C3. the slot is back in the pool');
reset role;
select is((select status::text || '/' || release_reason from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000801'), 'released/worker_cancelled', 'C3. reservation released with its reason');
select is((select count(*) from public.wallet_transactions where related_entity_type = 'task_reservation'), 0::bigint, 'C3. cancelling moves no money');

-- ---- D. submissions, approval rate, queued review ---------------------------------------------------------------------
-- worker 1 submits C1 (in queue); worker 2 submits C1 (in queue); worker 3 submits C1 (in queue)
set local role authenticated;
select count(*) from (select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000801","role":"authenticated"}', true)) x;
select is((select approval_rate_percent from public.get_my_worker_stats()), null, 'D1. zero submissions: the approval rate is NULL (not 0, no division by zero)');
select is((select total_submitted from public.get_my_worker_stats()), 0::bigint, 'D1. zero submissions counted');
select lives_ok($$select public.reserve_task('88000000-0000-0000-0000-000000000001')$$, 'D2. worker 1 starts again after cancelling');
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000801' and status = 'active' and campaign_id = '88000000-0000-0000-0000-000000000001'), '00000000-0000-0000-0000-000000000801/r/p1.png', null)$$, 'D2. worker 1 submits proof');
select is((select status::text from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000801'), 'in_queue', 'D2. the submission waits In Queue');
select throws_ok($$select public.reserve_task('88000000-0000-0000-0000-000000000001')$$, '23505', null, 'D3. the same worker cannot take the same task again (one submission per worker per task)');
select lives_ok($$select public.reserve_task('88000000-0000-0000-0000-000000000002')$$, 'D3. ... but may start ANOTHER task while the first is in review');
select throws_ok($$select public.cancel_task_reservation((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000801' and campaign_id = '88000000-0000-0000-0000-000000000001' and status = 'completed'))$$, '23514', 'reservation_not_active', 'D4. a submitted task cannot be cancelled');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000802","role":"authenticated"}';
select lives_ok($$select public.reserve_task('88000000-0000-0000-0000-000000000001')$$, 'D5. worker 2 starts C1');
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000802' and status = 'active' and campaign_id = '88000000-0000-0000-0000-000000000001'), '00000000-0000-0000-0000-000000000802/r/p2.png', null)$$, 'D5. worker 2 submits');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000803","role":"authenticated"}';
select lives_ok($$select public.reserve_task('88000000-0000-0000-0000-000000000001')$$, 'D5. worker 3 starts C1');
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000803' and status = 'active' and campaign_id = '88000000-0000-0000-0000-000000000001'), '00000000-0000-0000-0000-000000000803/r/p3.png', null)$$, 'D5. worker 3 submits');
select throws_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000801'), true, null)$$, '42501', null, 'D6. a worker cannot review a submission');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"88888888-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000801'), true, null)$$, '42501', null, 'D6. an admin without task_reviews.review cannot approve');
select throws_ok($$select * from public.admin_list_submissions(null, 25, 0)$$, '42501', null, 'D6. ... nor list submissions (task_reviews.view)');
set local "request.jwt.claims" to '{"sub":"88888888-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*) from public.admin_list_submissions(null, 25, 0)), 3::bigint, 'D7. the reviewer sees the three open submissions');
select lives_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000801' and campaign_id = '88000000-0000-0000-0000-000000000001'), true, 'looks good')$$, 'D8. the admin approves worker 1');
select throws_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000801' and campaign_id = '88000000-0000-0000-0000-000000000001'), true, 'again')$$, null, null, 'D8. a second approval is refused');
select lives_ok($$select public.admin_review_queue_submission((select id from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000802'), false, 'proof does not show the like')$$, 'D9. the admin rejects worker 2 with a reason');
reset role;
select is((select count(*) from public.wallet_transactions where transaction_type = 'worker_reward_credit' and user_id = '00000000-0000-0000-0000-000000000801'), 1::bigint, 'D8. exactly one reward credit exists for worker 1');
select is((select available_balance from public.wallets where user_id = '00000000-0000-0000-0000-000000000801'), 0.002::numeric(20,8), 'D8. the exact reward (2 / 1000) was credited');
select is((select count(*) from public.wallet_transactions where user_id = '00000000-0000-0000-0000-000000000802'), 0::bigint, 'D9. a rejection credits nothing');
select is((select submitted_count from public.campaigns where id = '88000000-0000-0000-0000-000000000001'), 3, 'D9. a rejected submission does not return its slot');
select is((select count(*) from public.task_reviews where reviewer_id = '88888888-0000-0000-0000-000000000001' and review_type = 'manual'), 2::bigint, 'D10. both manual decisions record the reviewer');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000801","role":"authenticated"}';
select is((select approval_rate_percent from public.get_my_worker_stats()), 100.00::numeric, 'D11. worker 1: 1 approved of 1 submitted = 100%');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000802","role":"authenticated"}';
select is((select approved || '/' || total_submitted || '/' || rejected from public.get_my_worker_stats()), '0/1/1', 'D11. worker 2: 0 approved, 1 submitted, 1 rejected');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000803","role":"authenticated"}';
select is((select awaiting_review from public.get_my_worker_stats()), 1::bigint, 'D11. worker 3: 1 awaiting review (counts in the total, not in the numerator)');
select is((select approval_rate_percent from public.get_my_worker_stats()), 0.00::numeric, 'D11. worker 3: 0 / 1 = 0.00%');
set local "request.jwt.claims" to '{"sub":"88888888-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select total_submitted from public.admin_get_worker_stats('00000000-0000-0000-0000-000000000801')), 1::bigint, 'D12. an admin with users.view reads the same figures');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000801","role":"authenticated"}';
select throws_ok($$select * from public.admin_get_worker_stats('00000000-0000-0000-0000-000000000802')$$, '42501', null, 'D12. a worker cannot read another worker''s stats');
reset role;

-- ---- E. reports, distinct counts, resolve, dashboard ------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000804","role":"authenticated"}';
select lives_ok($$select public.report_task_issue('88000000-0000-0000-0000-000000000001', 'link_not_working', 'dead link')$$, 'E1. worker 4 reports C1');
select throws_ok($$select public.report_task_issue('88000000-0000-0000-0000-000000000001', 'link_not_working', 'dead link again')$$, null, null, 'E1. the same worker cannot report twice');
set local "request.jwt.claims" to '{"sub":"88888888-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select max(distinct_reports) from public.admin_list_task_reports(null, 25, 0)), 1::bigint, 'E2. one distinct reporter');
select lives_ok($$select public.admin_resolve_task_report((select id from public.task_issue_reports limit 1), 'reviewed', 'checked')$$, 'E3. the admin resolves the report');
select throws_ok($$select public.admin_resolve_task_report((select id from public.task_issue_reports limit 1), 'dismissed', 'again')$$, '23514', 'report_not_open', 'E3. a resolved report cannot be re-resolved');
select throws_ok($$select public.admin_resolve_task_report((select id from public.task_issue_reports limit 1), 'open', null)$$, '23514', 'invalid_report_status', 'E3. cannot resolve back to open');
select is((select (public.admin_dashboard_stats() ->> 'active_campaigns')::int), 2, 'E4. the dashboard counts active campaigns from real data');
select is((select (public.admin_dashboard_stats() ->> 'pending_submissions')::int), 1, 'E4. ... and pending submissions (worker 3 only)');
select is((select (public.admin_dashboard_stats() ->> 'open_reports')::int), 0, 'E4. ... and open reports');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000801","role":"authenticated"}';
select throws_ok($$select public.admin_dashboard_stats()$$, '42501', null, 'E5. a worker cannot read dashboard statistics');
reset role;
-- ten distinct reporters remove the campaign automatically and log it
set local role authenticated;
select count(*) from (select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000805","role":"authenticated"}', true)) x;
select lives_ok($$select public.report_task_issue('88000000-0000-0000-0000-000000000002', 'other', 'r')$$, 'E6. reporter 5');
reset role;
do $$ declare i int; begin
  for i in 6..13 loop
    perform set_config('request.jwt.claims', format('{"sub":"00000000-0000-0000-0000-0000000008%s","role":"authenticated"}', lpad(i::text, 2, '0')), true);
    set local role authenticated;
    perform public.report_task_issue('88000000-0000-0000-0000-000000000002', 'other', 'r');
    reset role;
  end loop;
end $$;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000802","role":"authenticated"}';
select lives_ok($$select public.report_task_issue('88000000-0000-0000-0000-000000000002', 'other', 'r')$$, 'E6. the tenth distinct reporter');
reset role;
select is((select status::text from public.campaigns where id = '88000000-0000-0000-0000-000000000002'), 'removed_multiple_reports', 'E6. at ten distinct reports the task is removed');
select is((select count(*) from public.campaign_events where campaign_id = '88000000-0000-0000-0000-000000000002' and event_type = 'removed_multiple_reports' and actor_id is null), 1::bigint, 'E6. the automatic removal event is recorded (system actor)');
select is((select (details ->> 'distinct_reports')::int from public.campaign_events where campaign_id = '88000000-0000-0000-0000-000000000002' and event_type = 'removed_multiple_reports'), 10, 'E6. the event records the report count');
select is((select count(*) from public.task_reservations where campaign_id = '88000000-0000-0000-0000-000000000002' and status = 'active'), 0::bigint, 'E6. in-progress reservations of the removed task were cancelled');
select is((select count(*) from public.wallet_transactions where related_entity_id = '88000000-0000-0000-0000-000000000002' and transaction_type <> 'campaign_charge'), 0::bigint, 'E6. removal created no refund / credit transaction');
select throws_ok($$update public.campaign_events set event_type = 'cancelled'$$, '23001', null, 'E7. campaign events are append-only');

-- ---- F. cancellation event --------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"88888888-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.cancel_campaign('88000000-0000-0000-0000-000000000001')$$, 'F1. the advertiser cancels C1');
reset role;
select is((select (details ->> 'refund')::boolean from public.campaign_events where campaign_id = '88000000-0000-0000-0000-000000000001' and event_type = 'cancelled'), false, 'F1. the cancellation event states: no refund');
select is((select count(*) from public.wallet_transactions where user_id = '88888888-1111-1111-1111-111111111111' and available_delta > 0 and transaction_type <> 'deposit_credit'), 0::bigint, 'F1. no refund transaction exists for the advertiser');

select * from finish();
rollback;
