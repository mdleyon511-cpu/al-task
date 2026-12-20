-- Phase 13.2: worker analytics RPC security, UTC buckets and date limits.
begin;
select plan(21);

select ok(to_regprocedure('public.get_my_worker_analytics(date,date,text)') is not null,
  'worker analytics RPC exists');
select is((select pronargs from pg_proc
  where oid='public.get_my_worker_analytics(date,date,text)'::regprocedure),
  3::smallint, 'RPC accepts only from, to and granularity arguments');
select ok(
  pg_get_function_identity_arguments('public.get_my_worker_analytics(date,date,text)'::regprocedure)
    not ilike '%user_id%' and
  pg_get_function_identity_arguments('public.get_my_worker_analytics(date,date,text)'::regprocedure)
    not ilike '%worker_id%',
  'RPC never accepts a caller-supplied owner identity');
select ok(not (select prosecdef from pg_proc
  where oid='public.get_my_worker_analytics(date,date,text)'::regprocedure),
  'analytics RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
  from pg_proc where oid='public.get_my_worker_analytics(date,date,text)'::regprocedure),
  'analytics RPC pins an empty search_path');
select ok(has_function_privilege('authenticated',
  'public.get_my_worker_analytics(date,date,text)','EXECUTE'),
  'authenticated users can execute worker analytics');
select ok(not has_function_privilege('anon',
  'public.get_my_worker_analytics(date,date,text)','EXECUTE'),
  'anonymous users cannot execute worker analytics');
select ok(not has_function_privilege('service_role',
  'public.get_my_worker_analytics(date,date,text)','EXECUTE'),
  'service_role has no worker-facing analytics execute grant');
select ok((select count(*) = 3 and bool_and(relrowsecurity)
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname in
    ('task_submissions','wallet_transactions','wallets')),
  'all three worker analytics source tables keep RLS enabled');
select ok(exists (select 1 from pg_policies
  where schemaname='public' and tablename='task_submissions'
    and policyname='ts_select_own'
    and qual ilike '%worker_id%' and qual ilike '%auth.uid()%'),
  'task analytics remains scoped to the caller worker_id');
select ok(exists (select 1 from pg_policies
  where schemaname='public' and tablename='wallet_transactions'
    and policyname='wt_select_own'
    and qual ilike '%user_id%' and qual ilike '%auth.uid()%'),
  'reward ledger analytics remains scoped to the caller user_id');
select ok(exists (select 1 from pg_policies
  where schemaname='public' and tablename='wallets'
    and policyname='wallets_select_own'
    and qual ilike '%user_id%' and qual ilike '%auth.uid()%'),
  'wallet source remains scoped to the caller user_id');

set local role authenticated;
set local "request.jwt.claims" to
  '{"sub":"13000000-0000-4000-8000-000000000001","role":"authenticated"}';

select is((public.get_my_worker_analytics('2026-12-01','2026-12-03','day')
  ->'summary'->>'submitted'), '0',
  'worker with no task rows gets zero submissions');
select is((public.get_my_worker_analytics('2026-12-01','2026-12-03','day')
  ->'summary'->>'earned_units'), '0.00000000',
  'empty reward ledger returns exact zero earnings');
select is(jsonb_array_length(public.get_my_worker_analytics(
  '2026-12-01','2026-12-03','day')->'trend'), 3,
  'daily trend returns each calendar bucket, including empty days');
select is(public.get_my_worker_analytics(
  '2026-12-01','2026-12-03','day')->'trend'->0->>'bucket_start',
  '2026-12-01', 'daily buckets are UTC calendar dates');
select is(jsonb_array_length(public.get_my_worker_analytics(
  '2026-11-30','2026-12-31','month')->'trend'), 2,
  'monthly grouping returns one bucket per UTC calendar month');
select throws_ok($$select public.get_my_worker_analytics(
  '2026-12-01','2026-12-03','year')$$,
  '22023', 'invalid_granularity',
  'unsupported grouping is rejected');
select throws_ok($$select public.get_my_worker_analytics(
  '2026-01-01','2027-01-02','day')$$,
  '22007', 'invalid_date_range',
  'ranges longer than 366 inclusive days are rejected');
reset role;

set local role authenticated;
set local "request.jwt.claims" to '{"role":"authenticated"}';
select throws_ok($$select public.get_my_worker_analytics(
  '2026-12-01','2026-12-03','day')$$,
  '28000', 'not_authenticated',
  'RPC rejects a request without auth.uid()');
reset role;

select * from finish();
rollback;
