-- Phase 16.5 read-only precheck: no rows or configuration are changed.
select current_database() as database_name, current_setting('server_version') as postgres_version;
select to_regclass('private.background_job_definitions') is not null as job_definitions_present,
       to_regclass('private.background_job_runs') is not null as job_runs_present,
       to_regclass('private.background_job_attempts') is not null as job_attempts_present,
       to_regclass('private.temporary_file_cleanup_queue') is not null as cleanup_queue_present;
select code, section from public.admin_permissions
where code in ('background_jobs.view', 'background_jobs.retry') order by code;
select r.code as role_code, p.code as permission_code
from public.admin_role_permissions rp
join public.admin_roles r on r.id=rp.role_id
join public.admin_permissions p on p.id=rp.permission_id
where p.code in ('background_jobs.view', 'background_jobs.retry')
order by r.code, p.code;
select d.job_key, d.enabled,
       count(r.id) filter(where r.status='pending')::integer as pending,
       count(r.id) filter(where r.status='running')::integer as running,
       count(r.id) filter(where r.status='failed')::integer as failed,
       count(r.id) filter(where r.status='dead_letter')::integer as dead_letter
from private.background_job_definitions d
left join private.background_job_runs r on r.job_key=d.job_key
group by d.job_key,d.enabled order by d.job_key;
select status, count(*)::integer as queue_items
from private.temporary_file_cleanup_queue group by status order by status;
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='private' and c.relname in
('background_job_definitions','background_job_runs','background_job_attempts','temporary_file_cleanup_queue')
order by c.relname;
