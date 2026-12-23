-- Guarded Phase 16.4 rollback. It refuses to erase triage decisions,
-- queued temporary files, stored temporary objects, or executed job history.
begin;

do $guard$
begin
  if exists (
    select 1
      from private.background_job_runs r
     where r.job_key in ('reservations.expire','temporary_files.cleanup','reports.triage','analytics.refresh')
       and not (
         r.idempotency_key like 'phase16.4-bootstrap:%'
         and r.status = 'pending'
         and r.attempt_count = 0
       )
  ) then
    raise exception 'phase16_4_rollback_blocked_job_history_exists';
  end if;

  if exists (
    select 1
      from private.background_job_attempts a
      join private.background_job_runs r on r.id = a.run_id
     where r.job_key in ('reservations.expire','temporary_files.cleanup','reports.triage','analytics.refresh')
  ) then
    raise exception 'phase16_4_rollback_blocked_job_attempts_exist';
  end if;

  if exists (select 1 from private.temporary_file_cleanup_queue) then
    raise exception 'phase16_4_rollback_blocked_temporary_queue_history_exists';
  end if;

  if exists (select 1 from storage.objects where bucket_id = 'temporary-files') then
    raise exception 'phase16_4_rollback_blocked_temporary_objects_exist';
  end if;

  if exists (
    select 1 from public.account_reports where triaged_at is not null
  ) or exists (
    select 1 from public.task_issue_reports where triaged_at is not null
  ) then
    raise exception 'phase16_4_rollback_blocked_report_triage_metadata_exists';
  end if;
end;
$guard$;

update private.background_job_definitions
   set enabled = false,
       updated_at = statement_timestamp()
 where job_key in ('reservations.expire','temporary_files.cleanup','reports.triage','analytics.refresh');

delete from private.background_job_runs
 where job_key in ('reservations.expire','temporary_files.cleanup','reports.triage','analytics.refresh')
   and idempotency_key like 'phase16.4-bootstrap:%'
   and status = 'pending'
   and attempt_count = 0;

drop function if exists public.service_expire_task_reservations(integer);
drop function if exists private.expire_task_reservations(integer);
drop function if exists public.service_triage_open_reports(integer);
drop function if exists private.triage_open_reports(integer);
drop function if exists public.service_schedule_temporary_file_cleanup(text,timestamptz);
drop function if exists public.service_claim_temporary_file_cleanup(integer,integer);
drop function if exists public.service_finish_temporary_file_cleanup(uuid,uuid,boolean,text);
drop function if exists private.schedule_temporary_file_cleanup(text,timestamptz);
drop function if exists private.claim_temporary_file_cleanup(integer,integer);
drop function if exists private.finish_temporary_file_cleanup(uuid,uuid,boolean,text);
drop function if exists public.service_refresh_analytics_statistics();
drop function if exists private.refresh_analytics_planner_statistics();

drop table private.temporary_file_cleanup_queue;

alter table public.account_reports
  drop column triage_priority,
  drop column triaged_at;
alter table public.task_issue_reports
  drop column triage_priority,
  drop column triaged_at;

delete from storage.buckets where id = 'temporary-files';

commit;
