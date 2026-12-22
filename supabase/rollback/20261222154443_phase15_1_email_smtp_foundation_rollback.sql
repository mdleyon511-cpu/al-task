-- Rollback Phase 15.1 SMTP foundation. Does not touch existing Admin audit history.
begin;
drop function if exists public.admin_claim_smtp_test();
drop function if exists private.claim_admin_smtp_test();
drop table if exists private.admin_email_smtp_test_limits;
delete from public.admin_role_permissions
where permission_id in (select id from public.admin_permissions where code = 'email.smtp_manage');
delete from public.admin_permissions where code = 'email.smtp_manage';
commit;
