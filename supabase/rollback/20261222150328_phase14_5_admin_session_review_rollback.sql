-- Phase 14.5 rollback. Does not modify Auth sessions or existing audit events.
begin;

drop function if exists public.admin_security_session_review(integer, integer);
drop function if exists private.admin_security_session_review(integer, integer);
drop view if exists public.admin_security_role_audit_view;

delete from public.admin_role_permissions
where permission_id in (
  select id from public.admin_permissions where code = 'admin_security.sessions_view'
);

delete from public.admin_permissions where code = 'admin_security.sessions_view';

commit;
