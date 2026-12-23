-- Read-only Phase 16.1 precheck. All *_missing flags should be true before applying the migration.
select
  to_regnamespace('private') is not null as private_schema_exists,
  to_regclass('private.background_job_definitions') is null as definitions_table_missing,
  to_regclass('private.background_job_runs') is null as runs_table_missing,
  to_regprocedure('private.background_job_enqueue(text,text,jsonb,timestamptz)') is null as private_enqueue_function_missing,
  to_regprocedure('public.service_enqueue_background_job(text,text,jsonb,timestamptz)') is null as public_enqueue_rpc_missing,
  has_schema_privilege('service_role', 'private', 'USAGE') as service_role_private_schema_usage,
  exists(select 1 from pg_extension where extname = 'pgmq') as pgmq_extension_present,
  exists(select 1 from pg_extension where extname = 'pg_cron') as pg_cron_extension_present;

-- Verify there is no conflicting Phase 16.1 migration version before applying:
select version, name
  from supabase_migrations.schema_migrations
 where version = '20261223060037';
