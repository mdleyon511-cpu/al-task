begin;
select plan(42);

select ok(to_regclass('private.background_job_definitions') is not null,
  'private job definition registry exists');
select ok(to_regclass('private.background_job_runs') is not null,
  'private job run store exists');
select ok((select relrowsecurity from pg_class where oid='private.background_job_definitions'::regclass),
  'job definitions have RLS enabled');
select ok((select relrowsecurity from pg_class where oid='private.background_job_runs'::regclass),
  'job runs have RLS enabled');

select ok(not has_table_privilege('anon','private.background_job_definitions','SELECT'),
  'anon cannot read the private job registry');
select ok(not has_table_privilege('authenticated','private.background_job_definitions','SELECT'),
  'authenticated cannot read the private job registry');
select ok(not has_table_privilege('service_role','private.background_job_definitions','SELECT'),
  'service role must use the narrow enqueue RPC for job definitions');
select ok(not has_table_privilege('anon','private.background_job_runs','SELECT'),
  'anon cannot read private job runs');
select ok(not has_table_privilege('authenticated','private.background_job_runs','SELECT'),
  'authenticated cannot read private job runs');
select ok(not has_table_privilege('service_role','private.background_job_runs','SELECT'),
  'service role cannot read private run rows directly');

select is((select count(*)::integer from private.background_job_definitions), 7,
  'only the seven reviewed Phase 16 job types are registered');
select ok(not exists(select 1 from private.background_job_definitions where enabled),
  'all job types remain disabled until their handlers are deployed');
select ok(not exists(select 1 from private.background_job_definitions where max_attempts not between 1 and 8),
  'all default retry limits are bounded');
select ok(not exists(select 1 from private.background_job_definitions where timeout_seconds not between 5 and 600),
  'all default timeouts are bounded');
select ok(not exists(select 1 from private.background_job_definitions where batch_size not between 1 and 100),
  'all default batches are bounded');

select ok(exists(
  select 1 from pg_constraint
   where conrelid='private.background_job_runs'::regclass
     and conname='background_job_runs_idempotency_unique' and contype='u'
), 'job key and idempotency key have a unique constraint');
select ok(to_regclass('private.background_job_runs_ready_idx') is not null,
  'pending job claim index exists');
select ok(to_regclass('private.background_job_runs_lease_idx') is not null,
  'running lease-expiry index exists');
select ok(to_regclass('private.background_job_runs_history_idx') is not null,
  'job history index exists');
select ok(to_regclass('private.background_job_runs_dead_letter_idx') is not null,
  'dead-letter lookup index exists');

select ok(to_regprocedure('private.background_job_enqueue(text,text,jsonb,timestamptz)') is not null,
  'private enqueue implementation exists');
select ok((select prosecdef from pg_proc where oid='private.background_job_enqueue(text,text,jsonb,timestamptz)'::regprocedure),
  'private enqueue implementation is SECURITY DEFINER');
select ok((select proconfig @> array['search_path=""'] from pg_proc
            where oid='private.background_job_enqueue(text,text,jsonb,timestamptz)'::regprocedure),
  'private enqueue implementation pins an empty search_path');
select ok(has_function_privilege('service_role','private.background_job_enqueue(text,text,jsonb,timestamptz)','EXECUTE'),
  'service_role can execute the private enqueue implementation');
select ok(not has_function_privilege('authenticated','private.background_job_enqueue(text,text,jsonb,timestamptz)','EXECUTE'),
  'authenticated cannot execute the private enqueue implementation');

select ok(to_regprocedure('public.service_enqueue_background_job(text,text,jsonb,timestamptz)') is not null,
  'public service enqueue wrapper exists');
select ok(not (select prosecdef from pg_proc
                where oid='public.service_enqueue_background_job(text,text,jsonb,timestamptz)'::regprocedure),
  'public service enqueue wrapper is SECURITY INVOKER');
select ok(has_function_privilege('service_role','public.service_enqueue_background_job(text,text,jsonb,timestamptz)','EXECUTE'),
  'service_role can execute the public enqueue wrapper');
select ok(not has_function_privilege('authenticated','public.service_enqueue_background_job(text,text,jsonb,timestamptz)','EXECUTE'),
  'authenticated cannot execute the public enqueue wrapper');
select is((select count(*)::integer from pg_policies
            where schemaname='private'
              and tablename in ('background_job_definitions','background_job_runs')), 0,
  'private job tables have no client-facing RLS policies');

select ok(exists(select 1 from private.background_job_definitions where job_key='notifications.delivery'),
  'notification delivery job is allow-listed');
select ok(exists(select 1 from private.background_job_definitions where job_key='announcements.publish'),
  'announcement publishing job is allow-listed');
select ok(exists(select 1 from private.background_job_definitions where job_key='email.outbox'),
  'email outbox job is allow-listed');
select ok(exists(select 1 from private.background_job_definitions where job_key='reservations.expire'),
  'reservation cleanup job is allow-listed');
select ok(exists(select 1 from private.background_job_definitions where job_key='temporary_files.cleanup'),
  'temporary-file cleanup job is allow-listed');
select ok(exists(select 1 from private.background_job_definitions where job_key='reports.triage'),
  'report triage job is allow-listed');
select ok(exists(select 1 from private.background_job_definitions where job_key='analytics.refresh'),
  'analytics refresh job is allow-listed');

update private.background_job_definitions
   set enabled = true, updated_at = statement_timestamp()
 where job_key = 'notifications.delivery';

create temporary table phase16_first_enqueue as
select * from private.background_job_enqueue(
  'notifications.delivery', 'phase16-regression-idem-0001',
  jsonb_build_object('test', true), statement_timestamp()
);
create temporary table phase16_second_enqueue as
select * from private.background_job_enqueue(
  'notifications.delivery', 'phase16-regression-idem-0001',
  jsonb_build_object('test', 'duplicate'), statement_timestamp()
);

select ok((select was_created from phase16_first_enqueue),
  'first enqueue creates a new pending run');
select ok(not (select was_created from phase16_second_enqueue),
  'repeated enqueue is reported as a duplicate');
select is((select job_run_id from phase16_first_enqueue),
          (select job_run_id from phase16_second_enqueue),
  'duplicate enqueue returns the original run id');
select is((select job_status from phase16_second_enqueue), 'pending',
  'duplicate enqueue reports the existing run state');
select is((select count(*)::integer from private.background_job_runs
            where job_key='notifications.delivery'
              and idempotency_key='phase16-regression-idem-0001'), 1,
  'repeated enqueue leaves exactly one durable run row');

select * from finish();
rollback;
