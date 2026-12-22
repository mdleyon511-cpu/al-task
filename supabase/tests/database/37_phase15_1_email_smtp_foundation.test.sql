begin;
select plan(14);
select ok(exists(select 1 from public.admin_permissions where code = 'email.smtp_manage'),
  'the dedicated SMTP management permission exists');
select ok((
  select count(*) = 1
  from public.admin_role_permissions rp
  join public.admin_roles r on r.id = rp.role_id
  join public.admin_permissions p on p.id = rp.permission_id
  where r.code = 'super_admin' and p.code = 'email.smtp_manage'
), 'the existing Super Admin role receives the SMTP permission');
select ok(not exists(
  select 1
  from public.admin_role_permissions rp
  join public.admin_roles r on r.id = rp.role_id
  join public.admin_permissions p on p.id = rp.permission_id
  where r.code <> 'super_admin' and p.code = 'email.smtp_manage'
), 'no other Admin role receives the SMTP permission');
select ok(to_regclass('private.admin_email_smtp_test_limits') is not null,
  'the private SMTP cooldown table exists');
select ok((select relrowsecurity from pg_class where oid = 'private.admin_email_smtp_test_limits'::regclass),
  'the private cooldown table has RLS enabled');
select ok(not has_table_privilege('authenticated', 'private.admin_email_smtp_test_limits', 'SELECT'),
  'authenticated users cannot read cooldown rows directly');
select ok(not has_table_privilege('anon', 'private.admin_email_smtp_test_limits', 'SELECT'),
  'anon users cannot read cooldown rows');
select ok((select prosecdef from pg_proc where oid = 'private.claim_admin_smtp_test()'::regprocedure),
  'the private cooldown claim uses SECURITY DEFINER');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.claim_admin_smtp_test()'::regprocedure),
  'the private cooldown claim pins an empty search path');
select ok(has_function_privilege('authenticated', 'private.claim_admin_smtp_test()', 'EXECUTE'),
  'authenticated can reach the private implementation only through the protected wrapper');
select ok(not (select prosecdef from pg_proc where oid = 'public.admin_claim_smtp_test()'::regprocedure),
  'the public cooldown endpoint is SECURITY INVOKER');
select ok(has_function_privilege('authenticated', 'public.admin_claim_smtp_test()', 'EXECUTE'),
  'authenticated can call the protected wrapper');
select ok(not has_function_privilege('anon', 'public.admin_claim_smtp_test()', 'EXECUTE'),
  'anon cannot call the protected wrapper');
select ok(not has_function_privilege('service_role', 'public.admin_claim_smtp_test()', 'EXECUTE'),
  'service_role is not granted the public wrapper explicitly');
select * from finish();
rollback;
