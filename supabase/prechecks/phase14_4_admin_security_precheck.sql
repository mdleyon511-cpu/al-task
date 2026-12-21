-- Phase 14.4 — read-only precheck. No rows or schema are modified.
select
  (select count(*) from public.admin_roles where code = 'super_admin' and is_system) as super_admin_system_role_count,
  (select count(*) from public.admin_user_roles ur join public.admin_roles r on r.id = ur.role_id where r.code = 'super_admin') as current_super_admin_members,
  (select count(*) from public.admin_permissions where code = 'admin_security.manage') as admin_security_manage_permission_count,
  (select count(*) from public.admin_permissions where code = 'admin_security.view') as admin_security_view_permission_count,
  (select count(*) from public.admin_permissions where code = 'admin_security.roles_manage') as admin_security_roles_manage_permission_count,
  has_table_privilege('anon', 'public.admin_user_roles', 'INSERT') as anon_can_insert_admin_membership,
  has_table_privilege('authenticated', 'public.admin_user_roles', 'INSERT') as authenticated_can_insert_admin_membership,
  has_table_privilege('authenticated', 'public.admin_role_permissions', 'INSERT') as authenticated_can_insert_role_permissions,
  has_table_privilege('authenticated', 'public.admin_role_permissions', 'DELETE') as authenticated_can_delete_role_permissions,
  has_table_privilege('authenticated', 'public.admin_roles', 'INSERT') as authenticated_can_insert_roles,
  has_table_privilege('authenticated', 'public.admin_roles', 'UPDATE') as authenticated_can_update_roles,
  has_table_privilege('authenticated', 'public.admin_roles', 'DELETE') as authenticated_can_delete_roles;
