-- Read-only Phase 16.2 precheck. New Phase 16.2 objects/columns should be absent.
select
  to_regclass('private.background_job_runs') is not null as phase16_1_runs_present,
  to_regclass('private.background_job_attempts') is null as attempts_table_missing,
  not exists (
    select 1 from information_schema.columns
     where table_schema='private' and table_name='background_job_runs'
       and column_name='manual_retry_count'
  ) as manual_retry_column_missing,
  to_regprocedure('private.background_job_claim(text,integer,integer,text[])') is null as claim_function_missing,
  to_regprocedure('private.background_job_heartbeat(uuid,uuid,integer)') is null as heartbeat_function_missing,
  to_regprocedure('private.background_job_finish(uuid,uuid,text,text,boolean)') is null as finish_function_missing,
  to_regprocedure('private.background_job_recover_expired(integer)') is null as recovery_function_missing,
  to_regprocedure('private.admin_retry_background_job(uuid,text)') is null as admin_retry_function_missing,
  to_regprocedure('public.service_claim_background_jobs(text,integer,integer,text[])') is null as claim_rpc_missing,
  to_regprocedure('public.admin_retry_background_job(uuid,text)') is null as admin_retry_rpc_missing,
  not exists (select 1 from public.admin_permissions where code='background_jobs.retry') as retry_permission_missing,
  exists (select 1 from public.admin_roles where code='super_admin') as existing_super_admin_role_present;

select version, name
  from supabase_migrations.schema_migrations
 where name in ('phase16_2_job_execution_retry_dead_letter','phase16_2_claim_output_ambiguity_fix')
 order by version desc;
