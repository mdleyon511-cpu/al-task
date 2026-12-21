-- Phase 13.4: platform-wide admin analytics access and data-minimisation checks.
begin;
select plan(24);

select ok(to_regprocedure('public.get_admin_platform_analytics(date,date,text)') is not null,
  'public admin analytics RPC exists');
select ok(to_regprocedure('private.get_admin_platform_analytics_internal(date,date,text)') is not null,
  'private aggregate helper exists');
select is((select pronargs from pg_proc
  where oid='public.get_admin_platform_analytics(date,date,text)'::regprocedure),
  3::smallint, 'public RPC accepts only date range and granularity');
select ok(
  pg_get_function_identity_arguments('public.get_admin_platform_analytics(date,date,text)'::regprocedure)
    not ilike '%user_id%' and
  pg_get_function_identity_arguments('public.get_admin_platform_analytics(date,date,text)'::regprocedure)
    not ilike '%admin_id%',
  'public RPC does not accept caller-supplied identity');

select ok(not (select prosecdef from pg_proc
  where oid='public.get_admin_platform_analytics(date,date,text)'::regprocedure),
  'public RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
  from pg_proc where oid='public.get_admin_platform_analytics(date,date,text)'::regprocedure),
  'public RPC pins an empty search_path');
select ok((select prosecdef from pg_proc
  where oid='private.get_admin_platform_analytics_internal(date,date,text)'::regprocedure),
  'private aggregate helper is SECURITY DEFINER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
  from pg_proc where oid='private.get_admin_platform_analytics_internal(date,date,text)'::regprocedure),
  'private helper pins an empty search_path');

select ok((select prosrc ilike '%auth.uid()%'
  from pg_proc where oid='private.get_admin_platform_analytics_internal(date,date,text)'::regprocedure),
  'private helper derives actor from auth.uid()');
select ok((select prosrc ilike '%analytics.view%'
  from pg_proc where oid='private.get_admin_platform_analytics_internal(date,date,text)'::regprocedure),
  'private helper checks analytics.view in database roles');
select ok((select prosrc ilike '%insufficient_privilege%'
  from pg_proc where oid='private.get_admin_platform_analytics_internal(date,date,text)'::regprocedure),
  'private helper rejects users without analytics permission');

select ok(has_function_privilege('authenticated',
  'public.get_admin_platform_analytics(date,date,text)', 'EXECUTE'),
  'authenticated role can call the guarded public RPC');
select ok(not has_function_privilege('anon',
  'public.get_admin_platform_analytics(date,date,text)', 'EXECUTE'),
  'anonymous role cannot call the public RPC');
select ok(not has_function_privilege('service_role',
  'public.get_admin_platform_analytics(date,date,text)', 'EXECUTE'),
  'service role has no direct public RPC execute grant');

select ok(has_function_privilege('authenticated',
  'private.get_admin_platform_analytics_internal(date,date,text)', 'EXECUTE'),
  'authenticated role can reach the permission-checked private helper');
select ok(not has_function_privilege('anon',
  'private.get_admin_platform_analytics_internal(date,date,text)', 'EXECUTE'),
  'anonymous role cannot execute the private helper');
select ok(not has_function_privilege('service_role',
  'private.get_admin_platform_analytics_internal(date,date,text)', 'EXECUTE'),
  'service role has no helper execute grant');
select ok(has_schema_privilege('authenticated', 'private', 'USAGE'),
  'authenticated role has the schema usage needed for its guarded helper call');
select ok(not has_schema_privilege('anon', 'private', 'USAGE'),
  'anonymous role cannot use the private schema');

select ok(exists (select 1 from public.admin_permissions where code='analytics.view'),
  'analytics.view permission already exists');
select ok(exists (
  select 1 from public.admin_role_permissions rp
  join public.admin_roles r on r.id=rp.role_id
  join public.admin_permissions p on p.id=rp.permission_id
  where r.code='super_admin' and p.code='analytics.view'
), 'Super Admin role has analytics.view');
select ok(exists (
  select 1 from public.admin_role_permissions rp
  join public.admin_roles r on r.id=rp.role_id
  join public.admin_permissions p on p.id=rp.permission_id
  where r.code='finance_admin' and p.code='analytics.view'
), 'Finance Admin role has analytics.view');

select ok(not (select prosrc ~* '(proof_screenshot_path|proof_note|screenshot_path|target_url|tx_hash|destination_address|email|username)'
  from pg_proc where oid='private.get_admin_platform_analytics_internal(date,date,text)'::regprocedure),
  'aggregate helper never reads personal contact, target URL, or proof/evidence columns');
select ok((select prosrc ilike '%wallet_transactions%'
  from pg_proc where oid='private.get_admin_platform_analytics_internal(date,date,text)'::regprocedure),
  'finance metrics are read from the wallet ledger');

select * from finish();
rollback;
