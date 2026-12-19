-- Phase 12.2: worker progress calculations, thresholds, lifetime earnings and owner isolation.
begin;
select plan(24);

select ok(to_regprocedure('public.get_my_worker_progress()') is not null,
  'worker progress RPC exists');
select is((select pronargs from pg_proc where oid='public.get_my_worker_progress()'::regprocedure),
  0::smallint, 'worker progress RPC accepts no user ID parameter');
select ok(not (select prosecdef from pg_proc where oid='public.get_my_worker_progress()'::regprocedure),
  'worker progress RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
             from pg_proc where oid='public.get_my_worker_progress()'::regprocedure),
  'worker progress RPC pins an empty search_path');
select ok(has_function_privilege('authenticated','public.get_my_worker_progress()','EXECUTE'),
  'authenticated workers can execute their own progress RPC');
select ok(not has_function_privilege('anon','public.get_my_worker_progress()','EXECUTE'),
  'anonymous users cannot execute the progress RPC');
select ok(not has_function_privilege('public','public.get_my_worker_progress()','EXECUTE'),
  'PUBLIC cannot execute the progress RPC');
select ok(not has_function_privilege('service_role','public.get_my_worker_progress()','EXECUTE'),
  'service_role is not granted the worker-facing progress RPC');

select ok(exists (
  select 1 from pg_policies
   where schemaname='public' and tablename='task_submissions'
     and policyname='ts_select_own' and qual ilike '%worker_id%' and qual ilike '%auth.uid()%'
), 'task submission source remains owner-scoped by RLS');
select ok(exists (
  select 1 from pg_policies
   where schemaname='public' and tablename='wallets'
     and policyname='wallets_select_own' and qual ilike '%user_id%' and qual ilike '%auth.uid()%'
), 'wallet source remains owner-scoped by RLS');
select ok(exists (
  select 1 from pg_policies
   where schemaname='public' and tablename='achievement_definitions'
     and policyname='ad_select' and qual ilike '%is_active%'
), 'only active milestone definitions are available to workers');

insert into auth.users (id, email) values
  ('12000000-0000-4000-8000-000000000021', 'phase12-progress-advertiser@example.test'),
  ('12000000-0000-4000-8000-000000000022', 'phase12-progress-worker@example.test'),
  ('12000000-0000-4000-8000-000000000023', 'phase12-progress-reviewer@example.test'),
  ('12000000-0000-4000-8000-000000000024', 'phase12-progress-other@example.test');

insert into public.networks (id, name, slug, sort_order, min_public_posts)
values ('12000000-0000-4000-8000-000000000025', 'Phase 12 Progress Network', 'phase12-progress', 990, 0);

insert into public.services (
  id, network_id, service_name, service_slug, service_category,
  advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000
) values (
  '12000000-0000-4000-8000-000000000026',
  '12000000-0000-4000-8000-000000000025',
  'Phase 12 Progress Like', 'phase12-progress-like', 'like',
  4, 2, 2
);

insert into public.service_instruction_templates (service_id, title, instructions)
values ('12000000-0000-4000-8000-000000000026', 'Phase 12 progress instructions', 'Complete the test task');

insert into public.user_network_accounts (
  user_id, network_id, account_username, normalized_identifier, status,
  declared_profile_photo, declared_profile_public
) values (
  '12000000-0000-4000-8000-000000000022',
  '12000000-0000-4000-8000-000000000025',
  'phase12worker', 'phase12worker', 'pending', true, true
);

insert into public.network_account_evidence (
  user_network_account_id, user_id, source, profile_photo_present, profile_is_public,
  public_post_count, observed_identifier, identity_matches, required_public_posts
)
select id, user_id, 'automatic', true, true, 99, normalized_identifier, false, 0
from public.user_network_accounts
where user_id='12000000-0000-4000-8000-000000000022';

update public.user_network_accounts
   set status='verified', verified_at=now()
 where user_id='12000000-0000-4000-8000-000000000022';

do $$
begin
  perform private.apply_wallet_transaction(
    '12000000-0000-4000-8000-000000000021',
    'deposit_credit', 1, 0, 'phase12-progress-advertiser-fund',
    null, null, 'Phase 12 progress test fund', null, '{}'
  );
  -- A deposit is intentionally large compared with the earned reward.
  -- It must never count toward lifetime earnings milestones.
  perform private.apply_wallet_transaction(
    '12000000-0000-4000-8000-000000000022',
    'deposit_credit', 100, 0, 'phase12-progress-worker-deposit',
    null, null, 'Phase 12 progress test deposit', null, '{}'
  );
end $$;

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12000000-0000-4000-8000-000000000021","role":"authenticated"}';
select lives_ok($$select public.launch_campaign(
  '12000000-0000-4000-8000-000000000026',
  'https://t.example/phase12-one', 2, null, null, null,
  '12000000-0000-4000-8000-000000000031'
)$$, 'advertiser launches the first test campaign');
select lives_ok($$select public.launch_campaign(
  '12000000-0000-4000-8000-000000000026',
  'https://t.example/phase12-two', 2, null, null, null,
  '12000000-0000-4000-8000-000000000032'
)$$, 'advertiser launches the second test campaign');
select lives_ok($$select public.launch_campaign(
  '12000000-0000-4000-8000-000000000026',
  'https://t.example/phase12-three', 2, null, null, null,
  '12000000-0000-4000-8000-000000000033'
)$$, 'advertiser launches the third test campaign');
reset role;

-- First task: approved and credited exactly once.
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12000000-0000-4000-8000-000000000022","role":"authenticated"}';
select lives_ok($$select public.reserve_task('12000000-0000-4000-8000-000000000031')$$,
  'worker reserves first campaign');
select lives_ok($$select public.submit_task(
  (select id from public.task_reservations where campaign_id='12000000-0000-4000-8000-000000000031' and worker_id='12000000-0000-4000-8000-000000000022' and status='active'),
  '12000000-0000-4000-8000-000000000022/phase12/one.png', null
)$$, 'worker submits first proof');
reset role;
select private.finalize_submission(
  (select id from public.task_submissions where campaign_id='12000000-0000-4000-8000-000000000031' and worker_id='12000000-0000-4000-8000-000000000022'),
  'in_queue', true, 'manual', '12000000-0000-4000-8000-000000000023',
  null, '{}'::jsonb
);

-- Second task: rejected; it stays in total submissions, not approved task count.
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12000000-0000-4000-8000-000000000022","role":"authenticated"}';
select lives_ok($$select public.reserve_task('12000000-0000-4000-8000-000000000032')$$,
  'worker reserves second campaign');
select lives_ok($$select public.submit_task(
  (select id from public.task_reservations where campaign_id='12000000-0000-4000-8000-000000000032' and worker_id='12000000-0000-4000-8000-000000000022' and status='active'),
  '12000000-0000-4000-8000-000000000022/phase12/two.png', null
)$$, 'worker submits second proof');
reset role;
select private.finalize_submission(
  (select id from public.task_submissions where campaign_id='12000000-0000-4000-8000-000000000032' and worker_id='12000000-0000-4000-8000-000000000022'),
  'in_queue', false, 'manual', '12000000-0000-4000-8000-000000000023',
  'Test rejection', '{}'::jsonb
);

-- Third task: pending review; it counts in submissions and awaiting review only.
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12000000-0000-4000-8000-000000000022","role":"authenticated"}';
select lives_ok($$select public.reserve_task('12000000-0000-4000-8000-000000000033')$$,
  'worker reserves third campaign');
select lives_ok($$select public.submit_task(
  (select id from public.task_reservations where campaign_id='12000000-0000-4000-8000-000000000033' and worker_id='12000000-0000-4000-8000-000000000022' and status='active'),
  '12000000-0000-4000-8000-000000000022/phase12/three.png', null
)$$, 'worker submits third proof');
reset role;

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12000000-0000-4000-8000-000000000022","role":"authenticated"}';
select is((select total_submitted from public.get_my_worker_progress()), 3::bigint,
  'all submitted states are included in the total');
select is((select approved_tasks from public.get_my_worker_progress()), 1::bigint,
  'only the paid submission counts as approved');
select is((select rejected_tasks from public.get_my_worker_progress()), 1::bigint,
  'rejected count is reported separately');
select is((select awaiting_review from public.get_my_worker_progress()), 1::bigint,
  'the pending submission is counted as awaiting review');
select is((select approval_rate_percent from public.get_my_worker_progress()), 33.33::numeric,
  'approval rate is approved divided by all submitted');
select is((select lifetime_earnings::numeric from public.get_my_worker_progress()), 0.002::numeric,
  'lifetime earnings include worker reward only, not the $100 deposit');
select is((select jsonb_array_length(task_milestones) from public.get_my_worker_progress()), 6,
  'all six task milestones are returned from active definitions');
select is((select jsonb_array_length(earnings_milestones) from public.get_my_worker_progress()), 6,
  'all six earnings milestones are returned from active definitions');
select is((
  select (m->>'progress_percent')::numeric
  from public.get_my_worker_progress() p
  cross join lateral jsonb_array_elements(p.task_milestones) m
  where m->>'code'='tasks_1'
), 100::numeric, 'one approved task reaches the first task milestone');
select is((
  select (m->>'progress_percent')::numeric
  from public.get_my_worker_progress() p
  cross join lateral jsonb_array_elements(p.task_milestones) m
  where m->>'code'='tasks_100'
), 1::numeric, 'one approved task is one percent of the 100-task milestone');
select is((
  select (m->>'progress_percent')::numeric
  from public.get_my_worker_progress() p
  cross join lateral jsonb_array_elements(p.earnings_milestones) m
  where m->>'code'='earnings_1'
), 0.20::numeric, '$0.002 earned is 0.20 percent of the $1 milestone');
select is((
  select (m->>'remaining')::numeric
  from public.get_my_worker_progress() p
  cross join lateral jsonb_array_elements(p.earnings_milestones) m
  where m->>'code'='earnings_5'
), 4.998::numeric, 'remaining earnings are exact decimal amounts');
reset role;

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12000000-0000-4000-8000-000000000024","role":"authenticated"}';
select is((select total_submitted from public.get_my_worker_progress()), 0::bigint,
  'another worker receives only their own zero submission count');
select is((select lifetime_earnings::numeric from public.get_my_worker_progress()), 0::numeric,
  'another worker cannot read the first worker lifetime earnings');
select is((select approval_rate_percent from public.get_my_worker_progress()), null::numeric,
  'a worker with no submissions has no invented approval rate');
select is((
  select (m->>'current_value')::numeric
  from public.get_my_worker_progress() p
  cross join lateral jsonb_array_elements(p.task_milestones) m
  where m->>'code'='tasks_1'
), 0::numeric, 'another worker has zero progress against the first task milestone');
reset role;

select * from finish();
rollback;
