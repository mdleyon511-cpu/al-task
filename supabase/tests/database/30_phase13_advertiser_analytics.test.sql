-- Phase 13.3: advertiser analytics security, aggregation and date-range checks.
begin;
select plan(27);

select ok(to_regprocedure('public.get_my_advertiser_analytics(date,date,text)') is not null,
  'public advertiser analytics RPC exists');
select ok(to_regprocedure('private.get_my_advertiser_analytics_internal(date,date,text)') is not null,
  'private aggregate helper exists');
select is((select pronargs from pg_proc
  where oid='public.get_my_advertiser_analytics(date,date,text)'::regprocedure),
  3::smallint, 'public RPC accepts only dates and granularity');
select ok(
  pg_get_function_identity_arguments('public.get_my_advertiser_analytics(date,date,text)'::regprocedure)
    not ilike '%user_id%' and
  pg_get_function_identity_arguments('public.get_my_advertiser_analytics(date,date,text)'::regprocedure)
    not ilike '%advertiser_id%',
  'public RPC does not accept a caller-supplied owner identity');
select ok(not (select prosecdef from pg_proc
  where oid='public.get_my_advertiser_analytics(date,date,text)'::regprocedure),
  'public RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
  from pg_proc where oid='public.get_my_advertiser_analytics(date,date,text)'::regprocedure),
  'public RPC pins an empty search_path');
select ok((select prosecdef from pg_proc
  where oid='private.get_my_advertiser_analytics_internal(date,date,text)'::regprocedure),
  'private aggregate helper is SECURITY DEFINER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
  from pg_proc where oid='private.get_my_advertiser_analytics_internal(date,date,text)'::regprocedure),
  'private helper pins an empty search_path');
select ok(has_function_privilege('authenticated',
  'public.get_my_advertiser_analytics(date,date,text)','EXECUTE'),
  'authenticated users can execute advertiser analytics');
select ok(not has_function_privilege('anon',
  'public.get_my_advertiser_analytics(date,date,text)','EXECUTE'),
  'anonymous users cannot execute advertiser analytics');
select ok(not has_function_privilege('service_role',
  'public.get_my_advertiser_analytics(date,date,text)','EXECUTE'),
  'service_role is not granted the advertiser-facing RPC');
select ok(has_function_privilege('authenticated',
  'private.get_my_advertiser_analytics_internal(date,date,text)','EXECUTE'),
  'authenticated role can call the private helper through the public wrapper');
select ok(not has_function_privilege('anon',
  'private.get_my_advertiser_analytics_internal(date,date,text)','EXECUTE'),
  'anon cannot execute the private helper');
select ok(not has_function_privilege('service_role',
  'private.get_my_advertiser_analytics_internal(date,date,text)','EXECUTE'),
  'service_role has no private helper execute grant');
select ok((select relrowsecurity from pg_class where oid='public.campaigns'::regclass),
  'campaigns table RLS remains enabled');
select ok(exists (select 1 from pg_policies
  where schemaname='public' and tablename='campaigns'
    and policyname='campaigns_select_own'
    and qual ilike '%advertiser_id%' and qual ilike '%auth.uid()%'),
  'campaigns retains its advertiser owner policy');
select ok((select relrowsecurity from pg_class where oid='public.task_submissions'::regclass),
  'task submissions RLS remains enabled');
select ok(not exists (select 1 from pg_policies
  where schemaname='public' and tablename='task_submissions'
    and policyname='ts_select_advertiser_campaigns'),
  'no broad advertiser SELECT policy exposes raw task proof rows');

set local role authenticated;
set local "request.jwt.claims" to
  '{"sub":"13300000-0000-4000-8000-000000000001","role":"authenticated"}';

select is((public.get_my_advertiser_analytics('2026-12-01','2026-12-03','day')
  ->'summary'->>'campaign_count'), '0',
  'advertiser with no campaign rows receives zero campaign count');
select is(jsonb_array_length(public.get_my_advertiser_analytics(
  '2026-12-01','2026-12-03','day')->'trend'), 3,
  'daily trend includes each calendar day, even empty periods');
select is(jsonb_array_length(public.get_my_advertiser_analytics(
  '2026-12-01','2026-12-03','day')->'network_breakdown'), 0,
  'empty advertiser has no network groups');
select is(jsonb_array_length(public.get_my_advertiser_analytics(
  '2026-12-01','2026-12-03','day')->'recent_campaigns'), 0,
  'empty advertiser has no recent campaigns');
select is(jsonb_array_length(public.get_my_advertiser_analytics(
  '2026-11-30','2026-12-13','week')->'trend'), 2,
  'weekly grouping returns Monday-start week buckets');
select is(jsonb_array_length(public.get_my_advertiser_analytics(
  '2026-11-30','2026-12-31','month')->'trend'), 2,
  'monthly grouping returns one bucket per calendar month');
select throws_ok($$select public.get_my_advertiser_analytics(
  '2026-12-01','2026-12-03','year')$$,
  '22023', 'invalid_granularity',
  'unsupported grouping is rejected');
select throws_ok($$select public.get_my_advertiser_analytics(
  '2025-12-31','2027-01-01','day')$$,
  '22007', 'invalid_date_range',
  'date ranges beyond 366 inclusive days are rejected');
reset role;

set local role authenticated;
set local "request.jwt.claims" to '{"role":"authenticated"}';
select throws_ok($$select public.get_my_advertiser_analytics(
  '2026-12-01','2026-12-03','day')$$,
  '28000', 'not_authenticated',
  'RPC rejects a request without auth.uid()');
reset role;

select * from finish();
rollback;
