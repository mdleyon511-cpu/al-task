-- Phase 14.5 — read-only precheck. No rows or schema are modified.
select
  (select count(*) from public.admin_permissions where code = 'admin_security.sessions_view') as session_permission_count,
  (select count(*) from public.admin_role_permissions rp
    join public.admin_roles r on r.id = rp.role_id
    join public.admin_permissions p on p.id = rp.permission_id
   where p.code = 'admin_security.sessions_view' and r.code = 'super_admin') as super_admin_grant_count,
  (select count(*) from public.admin_role_permissions rp
    join public.admin_roles r on r.id = rp.role_id
    join public.admin_permissions p on p.id = rp.permission_id
   where p.code = 'admin_security.sessions_view' and r.code <> 'super_admin') as non_super_admin_grant_count,
  has_function_privilege('anon', 'public.admin_security_session_review(integer,integer)', 'EXECUTE') as anon_can_review_sessions,
  has_function_privilege('authenticated', 'public.admin_security_session_review(integer,integer)', 'EXECUTE') as authenticated_can_invoke_wrapper,
  has_table_privilege('authenticated', 'auth.sessions', 'SELECT') as authenticated_can_read_auth_sessions_directly,
  has_table_privilege('authenticated', 'public.admin_security_role_audit_view', 'SELECT') as authenticated_can_read_role_audit_view;
