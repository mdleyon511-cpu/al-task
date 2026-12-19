-- Phase 12.1: worker stats API foundation and existing achievement security.
begin;
select plan(24);

select ok(to_regprocedure('public.get_my_worker_stats()') is not null,
  'worker stats RPC exists');
select ok((select pronargs = 0 from pg_proc where oid = 'public.get_my_worker_stats()'::regprocedure),
  'worker stats RPC accepts no caller-supplied user identifier');
select ok(not (select prosecdef from pg_proc where oid = 'public.get_my_worker_stats()'::regprocedure),
  'worker stats RPC runs as SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
             from pg_proc where oid = 'public.get_my_worker_stats()'::regprocedure),
  'worker stats RPC pins an empty search_path');
select ok(has_function_privilege('authenticated', 'public.get_my_worker_stats()', 'EXECUTE'),
  'authenticated workers can call their own stats RPC');
select ok(not has_function_privilege('anon', 'public.get_my_worker_stats()', 'EXECUTE'),
  'anonymous users cannot call the worker stats RPC');

select ok((select relrowsecurity from pg_class where oid = 'public.task_submissions'::regclass),
  'task submissions RLS remains enabled');
select ok(exists (
  select 1 from pg_policies
   where schemaname = 'public' and tablename = 'task_submissions'
     and policyname = 'ts_select_own' and qual ilike '%worker_id%' and qual ilike '%auth.uid()%'
), 'workers retain an own-submissions-only read policy');

select ok((select relrowsecurity from pg_class where oid = 'public.user_achievements'::regclass),
  'user achievements RLS remains enabled');
select ok(has_table_privilege('authenticated', 'public.user_achievements', 'SELECT'),
  'authenticated workers can read achievement rows subject to RLS');
select ok(not has_table_privilege('authenticated', 'public.user_achievements', 'INSERT'),
  'workers cannot insert achievement rows directly');
select ok(not has_table_privilege('authenticated', 'public.user_achievements', 'UPDATE'),
  'workers cannot update achievement rows directly');
select ok(not has_table_privilege('authenticated', 'public.user_achievements', 'DELETE'),
  'workers cannot delete achievement rows directly');
select ok(not has_function_privilege('authenticated', 'private.award_achievements(uuid)', 'EXECUTE'),
  'workers cannot call the internal achievement award function');
select ok(not has_function_privilege('anon', 'private.award_achievements(uuid)', 'EXECUTE'),
  'anonymous users cannot call the internal achievement award function');

select is((select count(*) from public.achievement_definitions where is_active),
  12::bigint, 'all twelve existing milestone definitions remain active');
select is((select count(*) from public.achievement_definitions
            where is_active and achievement_type = 'tasks_completed'
              and threshold in (1, 100, 500, 2000, 5000, 10000)),
  6::bigint, 'all six approved-task milestone thresholds exist');
select is((select count(*) from public.achievement_definitions
            where is_active and achievement_type = 'earnings'
              and threshold in (1, 5, 20, 50, 100, 500)),
  6::bigint, 'all six lifetime-earnings milestone thresholds exist');
select ok(position('s.status = ''paid''' in lower(pg_get_functiondef('private.award_achievements(uuid)'::regprocedure))) > 0,
  'achievement task progress counts only paid submissions');
select ok(position('on conflict (user_id, achievement_id) do nothing' in lower(pg_get_functiondef('private.award_achievements(uuid)'::regprocedure))) > 0,
  'achievement awards are idempotent per user and definition');

select ok(
  position('perform private.award_achievements' in lower(pg_get_functiondef('private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)'::regprocedure))) >
  position('set status = ''paid''' in lower(pg_get_functiondef('private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)'::regprocedure)))
  and
  position('perform private.award_achievements' in lower(pg_get_functiondef('private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)'::regprocedure))) <
  position(E'\n  else' in lower(pg_get_functiondef('private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)'::regprocedure))),
  'achievement awards run after approval and before the reject branch only');
select ok(
  lower(pg_get_functiondef('private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)'::regprocedure))
    ilike '%total_earned%worker_reward_credit%p_available_delta%',
  'lifetime earned total is sourced from worker reward credits');
select ok(exists (
  select 1 from pg_constraint
   where conrelid = 'public.user_achievements'::regclass
     and contype = 'u'
     and pg_get_constraintdef(oid) = 'UNIQUE (user_id, achievement_id)'
), 'one user cannot receive duplicate rows for the same achievement');

insert into auth.users (id, email) values
  ('12000000-0000-4000-8000-000000000001', 'phase12-worker@example.test');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12000000-0000-4000-8000-000000000001","role":"authenticated"}';
select results_eq(
  $$select total_submitted, approved, rejected, awaiting_review, approval_rate_percent
      from public.get_my_worker_stats()$$,
  $$values (0::bigint, 0::bigint, 0::bigint, 0::bigint, null::numeric)$$,
  'a worker with no submissions gets zero counts and a null approval rate'
);
reset role;

select * from finish();
rollback;
