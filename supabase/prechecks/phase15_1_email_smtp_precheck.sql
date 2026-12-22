-- Read-only precheck for Phase 15.1. This script makes no changes.
select
  exists(select 1 from public.admin_permissions where code = 'email.smtp_manage') as smtp_permission_exists,
  exists(
    select 1 from public.admin_role_permissions rp
    join public.admin_roles r on r.id = rp.role_id
    join public.admin_permissions p on p.id = rp.permission_id
    where r.code = 'super_admin' and p.code = 'email.smtp_manage'
  ) as super_admin_has_permission,
  exists(
    select 1 from public.admin_role_permissions rp
    join public.admin_roles r on r.id = rp.role_id
    join public.admin_permissions p on p.id = rp.permission_id
    where r.code <> 'super_admin' and p.code = 'email.smtp_manage'
  ) as another_role_has_permission,
  to_regclass('private.admin_email_smtp_test_limits') is not null as cooldown_table_exists,
  to_regprocedure('private.claim_admin_smtp_test()') is not null as private_claim_function_exists,
  to_regprocedure('public.admin_claim_smtp_test()') is not null as public_claim_function_exists;

select
  c.relrowsecurity as cooldown_rls_enabled,
  has_table_privilege('authenticated', 'private.admin_email_smtp_test_limits', 'SELECT') as authenticated_can_read_cooldown,
  has_table_privilege('anon', 'private.admin_email_smtp_test_limits', 'SELECT') as anon_can_read_cooldown
from pg_class c
where c.oid = to_regclass('private.admin_email_smtp_test_limits');
