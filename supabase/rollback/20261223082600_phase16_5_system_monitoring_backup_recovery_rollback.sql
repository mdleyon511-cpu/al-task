-- Phase 16.5 rollback. Refuses to remove recovery history after any manual cleanup retry.
begin;
do $guard$
begin
  if exists (select 1 from private.temporary_file_cleanup_queue where manual_retry_count > 0) then
    raise exception 'phase16_5_rollback_refused_cleanup_retry_history_exists';
  end if;
  if exists (select 1 from public.admin_activity_logs where action = 'temporary_file_cleanup_manual_retry') then
    raise exception 'phase16_5_rollback_refused_manual_retry_audit_exists';
  end if;
  if exists (
    select 1 from public.admin_role_permissions rp
    join public.admin_permissions p on p.id = rp.permission_id
    join public.admin_roles r on r.id = rp.role_id
    where p.code = 'background_jobs.view' and r.code <> 'super_admin'
  ) then
    raise exception 'phase16_5_rollback_refused_monitor_permission_in_use';
  end if;
end;
$guard$;
drop function if exists public.admin_retry_temporary_file_cleanup(uuid, text);
drop function if exists public.admin_background_jobs_health();
drop function if exists private.admin_retry_temporary_file_cleanup(uuid, text);
drop function if exists private.admin_background_jobs_health();
delete from public.admin_role_permissions rp
using public.admin_permissions p, public.admin_roles r
where rp.permission_id = p.id and rp.role_id = r.id
  and p.code = 'background_jobs.view' and r.code = 'super_admin';
delete from public.admin_permissions where code = 'background_jobs.view';
alter table private.temporary_file_cleanup_queue
  drop constraint if exists temporary_file_cleanup_manual_retry_bounds,
  drop column if exists manual_retry_count;
commit;
