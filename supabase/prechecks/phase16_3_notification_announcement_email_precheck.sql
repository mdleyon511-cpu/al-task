-- Phase 16.3 precheck. Read-only: run before applying the migration.
select
  to_regclass('private.background_job_definitions') is not null as job_registry_present,
  to_regclass('private.background_job_runs') is not null as job_runs_present,
  to_regclass('private.email_outbox') is not null as email_outbox_present,
  to_regclass('public.notifications') is not null as notifications_present,
  to_regclass('public.announcements') is not null as announcements_present,
  to_regclass('public.announcement_deliveries') is not null as announcement_deliveries_present;

select job_key, enabled, max_attempts, timeout_seconds, batch_size
  from private.background_job_definitions
 where job_key in (
   'notifications.delivery','announcements.publish','email.outbox',
   'reservations.expire','temporary_files.cleanup','reports.triage','analytics.refresh'
 )
 order by job_key;

select
  count(*) filter (where status = 'pending')::integer as pending_email_rows,
  count(*) filter (where status = 'processing')::integer as processing_email_rows,
  count(*) filter (where status in ('sent','failed','skipped'))::integer as terminal_email_rows
from private.email_outbox;

select
  count(*) filter (where status = 'scheduled')::integer as scheduled_announcements,
  count(*) filter (where status = 'publishing')::integer as publishing_announcements,
  count(*) filter (where status = 'published')::integer as published_announcements
from public.announcements;

select
  c.relname as private_table,
  c.relrowsecurity as rls_enabled,
  has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
  has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
  has_table_privilege('service_role', c.oid, 'SELECT') as service_role_select
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'private'
  and c.relname in ('email_outbox','background_job_definitions','background_job_runs','background_job_attempts')
order by c.relname;
