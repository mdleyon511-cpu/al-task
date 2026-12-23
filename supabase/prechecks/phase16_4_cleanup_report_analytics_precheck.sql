-- Phase 16.4 read-only precheck. Run before applying the migration.
select
  to_regclass('private.background_job_definitions') is not null as job_registry_present,
  to_regclass('private.background_job_runs') is not null as job_runs_present,
  to_regclass('public.task_reservations') is not null as task_reservations_present,
  to_regprocedure('public.release_expired_reservations()') is not null as legacy_expiry_rpc_present,
  to_regclass('public.account_reports') is not null as account_reports_present,
  to_regclass('public.task_issue_reports') is not null as task_issue_reports_present;

select job_key, enabled, batch_size, timeout_seconds
  from private.background_job_definitions
 where job_key in (
   'reservations.expire', 'temporary_files.cleanup', 'reports.triage', 'analytics.refresh'
 )
 order by job_key;

select
  exists(select 1 from storage.buckets where id = 'temporary-files') as temporary_bucket_already_exists,
  (select count(*)::integer from pg_matviews) as existing_materialized_view_count,
  (select count(*)::integer from private.background_job_runs r
    where r.job_key in ('reservations.expire','temporary_files.cleanup','reports.triage','analytics.refresh')) as prior_phase16_4_runs;

select
  table_name,
  column_name,
  data_type
from information_schema.columns
where table_schema = 'public'
  and table_name in ('account_reports','task_issue_reports')
  and column_name in ('triage_priority','triaged_at')
order by table_name, column_name;

-- Existing private storage buckets are durable evidence/profile/support data.
select id, public
  from storage.buckets
 where id in ('profile-avatars','account-appeals','support-attachments')
 order by id;
