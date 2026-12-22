begin;
select plan(13);

select ok(exists(select 1 from public.admin_permissions where code='admin_security.sessions_view'),
  'the dedicated session-review permission exists');
select ok(exists(
  select 1 from public.admin_role_permissions rp
  join public.admin_roles r on r.id=rp.role_id
  join public.admin_permissions p on p.id=rp.permission_id
  where r.code='super_admin' and p.code='admin_security.sessions_view'
), 'the existing Super Admin role receives session-review permission');
select ok(not exists(
  select 1 from public.admin_role_permissions rp
  join public.admin_roles r on r.id=rp.role_id
  join public.admin_permissions p on p.id=rp.permission_id
  where r.code <> 'super_admin' and p.code='admin_security.sessions_view'
), 'no non-Super-Admin role receives session-review permission');
select ok(not has_table_privilege('authenticated','auth.sessions','SELECT'),
  'authenticated users cannot read Auth sessions directly');
select ok(not has_table_privilege('anon','public.admin_security_role_audit_view','SELECT'),
  'anon cannot read the role audit view');
select ok(has_table_privilege('authenticated','public.admin_security_role_audit_view','SELECT'),
  'authenticated API role can access the view subject to the underlying RLS policy');
select ok(not has_function_privilege('anon','public.admin_security_session_review(integer,integer)','EXECUTE'),
  'anon cannot invoke the session review RPC');
select ok(has_function_privilege('authenticated','public.admin_security_session_review(integer,integer)','EXECUTE'),
  'authenticated can invoke the protected wrapper');
select ok(not (select prosecdef from pg_proc where oid='public.admin_security_session_review(integer,integer)'::regprocedure),
  'public session review wrapper is SECURITY INVOKER');
select ok((select prosecdef from pg_proc where oid='private.admin_security_session_review(integer,integer)'::regprocedure),
  'private session review implementation is SECURITY DEFINER');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid='private.admin_security_session_review(integer,integer)'::regprocedure),
  'private session review implementation pins an empty search path');
select ok(to_regclass('public.admin_security_role_audit_view') is not null,
  'the scoped role audit view exists');
select ok((select reloptions @> array['security_invoker=true'] from pg_class where oid='public.admin_security_role_audit_view'::regclass),
  'the role audit view honors underlying RLS with security_invoker');

select * from finish();
rollback;
