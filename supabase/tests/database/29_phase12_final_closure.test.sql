-- Phase 12.5: consolidated final security and integration regression checks.
-- Read-only assertions only: no fixtures, DDL, data mutation, or migration changes.
begin;
select plan(43);

-- Phase 12.1 worker stats RPC.
select ok(to_regprocedure('public.get_my_worker_stats()') is not null,
  'worker stats RPC exists');
select is((select pronargs from pg_proc where oid='public.get_my_worker_stats()'::regprocedure),
  0::smallint, 'worker stats RPC accepts no caller-supplied identity');
select ok(not (select prosecdef from pg_proc where oid='public.get_my_worker_stats()'::regprocedure),
  'worker stats RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
             from pg_proc where oid='public.get_my_worker_stats()'::regprocedure),
  'worker stats RPC pins an empty search_path');
select ok(has_function_privilege('authenticated','public.get_my_worker_stats()','EXECUTE'),
  'authenticated workers can execute the stats RPC');
select ok(not has_function_privilege('anon','public.get_my_worker_stats()','EXECUTE'),
  'anonymous users cannot execute the stats RPC');
select ok(not has_function_privilege('service_role','public.get_my_worker_stats()','EXECUTE'),
  'service_role is not granted the stats RPC');

-- Phase 12.2 worker progress RPC.
select ok(to_regprocedure('public.get_my_worker_progress()') is not null,
  'worker progress RPC exists');
select is((select pronargs from pg_proc where oid='public.get_my_worker_progress()'::regprocedure),
  0::smallint, 'worker progress RPC accepts no caller-supplied identity');
select ok(not (select prosecdef from pg_proc where oid='public.get_my_worker_progress()'::regprocedure),
  'worker progress RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
             from pg_proc where oid='public.get_my_worker_progress()'::regprocedure),
  'worker progress RPC pins an empty search_path');
select ok(has_function_privilege('authenticated','public.get_my_worker_progress()','EXECUTE'),
  'authenticated workers can execute the progress RPC');
select ok(not has_function_privilege('anon','public.get_my_worker_progress()','EXECUTE'),
  'anonymous users cannot execute the progress RPC');
select ok(not has_function_privilege('service_role','public.get_my_worker_progress()','EXECUTE'),
  'service_role is not granted the progress RPC');

-- Phase 12.3 achievement history RPC.
select ok(to_regprocedure('public.get_my_achievement_history()') is not null,
  'worker achievement history RPC exists');
select is((select pronargs from pg_proc where oid='public.get_my_achievement_history()'::regprocedure),
  0::smallint, 'history RPC accepts no caller-supplied identity');
select ok(not (select prosecdef from pg_proc where oid='public.get_my_achievement_history()'::regprocedure),
  'history RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
             from pg_proc where oid='public.get_my_achievement_history()'::regprocedure),
  'history RPC pins an empty search_path');
select ok(has_function_privilege('authenticated','public.get_my_achievement_history()','EXECUTE'),
  'authenticated workers can execute the history RPC');
select ok(not has_function_privilege('anon','public.get_my_achievement_history()','EXECUTE'),
  'anonymous users cannot execute the history RPC');
select ok(not has_function_privilege('service_role','public.get_my_achievement_history()','EXECUTE'),
  'service_role is not granted the history RPC');

-- Internal award and finalization functions are not exposed to worker sessions.
select ok(not has_function_privilege('authenticated','private.award_achievements(uuid)','EXECUTE'),
  'authenticated workers cannot call the internal achievement award function');
select ok(not has_function_privilege('anon','private.award_achievements(uuid)','EXECUTE'),
  'anonymous users cannot call the internal achievement award function');
select ok(not has_function_privilege('authenticated',
  'private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)',
  'EXECUTE'), 'authenticated workers cannot call the internal submission finalizer');

-- All source/history tables retain row-level security.
select ok((select relrowsecurity from pg_class where oid='public.task_submissions'::regclass),
  'task submissions RLS remains enabled');
select ok((select relrowsecurity from pg_class where oid='public.wallets'::regclass),
  'wallets RLS remains enabled');
select ok((select relrowsecurity from pg_class where oid='public.achievement_definitions'::regclass),
  'achievement definitions RLS remains enabled');
select ok((select relrowsecurity from pg_class where oid='public.user_achievements'::regclass),
  'user achievements RLS remains enabled');

-- Owner-scoped policies and inactive-history exception.
select ok(exists (
  select 1 from pg_policies where schemaname='public' and tablename='task_submissions'
    and policyname='ts_select_own' and qual ilike '%worker_id%' and qual ilike '%auth.uid()%'
), 'task submissions policy is owner-scoped');
select ok(exists (
  select 1 from pg_policies where schemaname='public' and tablename='wallets'
    and policyname='wallets_select_own' and qual ilike '%user_id%' and qual ilike '%auth.uid()%'
), 'wallet policy is owner-scoped');
select ok(exists (
  select 1 from pg_policies where schemaname='public' and tablename='user_achievements'
    and policyname='ua_select_own' and qual ilike '%user_id%' and qual ilike '%auth.uid()%'
), 'achievement history policy is owner-scoped');
select ok(exists (
  select 1 from pg_policies where schemaname='public' and tablename='achievement_definitions'
    and policyname='ad_select' and qual ilike '%is_active%'
    and qual ilike '%user_achievements%' and qual ilike '%auth.uid()%'
    and qual ilike '%has_any_admin_permission%'
), 'inactive definitions are visible only through own history or rewards-admin permission');

-- Authenticated users may read their own achievement history but cannot mutate awards.
select ok(has_table_privilege('authenticated','public.user_achievements','SELECT'),
  'workers can read achievement rows subject to RLS');
select ok(not has_table_privilege('authenticated','public.user_achievements','INSERT'),
  'workers cannot insert achievement rows directly');
select ok(not has_table_privilege('authenticated','public.user_achievements','UPDATE'),
  'workers cannot update achievement rows directly');
select ok(not has_table_privilege('authenticated','public.user_achievements','DELETE'),
  'workers cannot delete achievement rows directly');

-- Existing award writer remains idempotent and approval-only.
select ok(exists (
  select 1 from pg_constraint where conrelid='public.user_achievements'::regclass
    and contype='u' and pg_get_constraintdef(oid)='UNIQUE (user_id, achievement_id)'
), 'unique user/achievement guard prevents duplicate award rows');
select ok(position('s.status = ''paid''' in lower(pg_get_functiondef('private.award_achievements(uuid)'::regprocedure))) > 0,
  'task achievement calculations count paid submissions only');
select ok(position('on conflict (user_id, achievement_id) do nothing' in lower(pg_get_functiondef('private.award_achievements(uuid)'::regprocedure))) > 0,
  'internal award writer is idempotent');
select ok(
  position('perform private.award_achievements' in lower(pg_get_functiondef('private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)'::regprocedure))) >
  position('set status = ''paid''' in lower(pg_get_functiondef('private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)'::regprocedure))
  and
  position('perform private.award_achievements' in lower(pg_get_functiondef('private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)'::regprocedure))) <
  position(E'\n  else' in lower(pg_get_functiondef('private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)'::regprocedure))),
  'achievement awarding occurs only after approval and before the rejection branch');

-- Existing milestone catalogue remains complete and active.
select is((select count(*) from public.achievement_definitions where is_active),
  12::bigint, 'all twelve existing milestone definitions remain active');
select is((select count(*) from public.achievement_definitions
  where is_active and achievement_type='tasks_completed' and threshold in (1,100,500,2000,5000,10000)),
  6::bigint, 'all six task milestone definitions remain active');
select is((select count(*) from public.achievement_definitions
  where is_active and achievement_type='earnings' and threshold in (1,5,20,50,100,500)),
  6::bigint, 'all six earnings milestone definitions remain active');

select * from finish();
rollback;
