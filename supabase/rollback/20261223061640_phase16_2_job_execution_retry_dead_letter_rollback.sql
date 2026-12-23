-- Phase 16.2 rollback. Refuses to delete any execution attempt history.
begin;

do $guard$
begin
  if to_regclass('private.background_job_attempts') is not null
     and exists (select 1 from private.background_job_attempts) then
    raise exception 'phase16_2_rollback_blocked_attempt_history_exists'
      using errcode='object_not_in_prerequisite_state';
  end if;
  if to_regclass('private.background_job_runs') is not null
     and exists (
       select 1 from private.background_job_runs
        where status='running'
           or manual_retry_count > 0
     ) then
    raise exception 'phase16_2_rollback_blocked_active_or_manually_retried_jobs'
      using errcode='object_not_in_prerequisite_state';
  end if;
  if exists (
    select 1 from public.admin_role_permissions rp
    join public.admin_permissions p on p.id=rp.permission_id
    join public.admin_roles r on r.id=rp.role_id
    where p.code='background_jobs.retry' and r.code <> 'super_admin'
  ) then
    raise exception 'phase16_2_rollback_blocked_permission_assigned_to_other_roles'
      using errcode='object_not_in_prerequisite_state';
  end if;
end;
$guard$;

drop function if exists public.service_claim_background_jobs(text, integer, integer, text[]);
drop function if exists public.service_heartbeat_background_job(uuid, uuid, integer);
drop function if exists public.service_finish_background_job(uuid, uuid, text, text, boolean);
drop function if exists public.service_recover_expired_background_jobs(integer);
drop function if exists public.admin_retry_background_job(uuid, text);
drop function if exists private.background_job_claim(text, integer, integer, text[]);
drop function if exists private.background_job_heartbeat(uuid, uuid, integer);
drop function if exists private.background_job_finish(uuid, uuid, text, text, boolean);
drop function if exists private.background_job_recover_expired(integer);
drop function if exists private.admin_retry_background_job(uuid, text);

delete from public.admin_role_permissions
 where permission_id in (select id from public.admin_permissions where code='background_jobs.retry');
delete from public.admin_permissions where code='background_jobs.retry';

drop table if exists private.background_job_attempts;
alter table private.background_job_runs
  drop constraint if exists background_job_runs_manual_retry_bounds,
  drop column if exists manual_retry_count;

commit;
