begin;
select plan(54);

select ok(to_regclass('private.background_job_attempts') is not null,
  'private execution-attempt history exists');
select ok((select relrowsecurity from pg_class where oid='private.background_job_attempts'::regclass),
  'attempt history has RLS enabled');
select ok(not has_table_privilege('anon','private.background_job_attempts','SELECT'),
  'anon cannot read attempt history');
select ok(not has_table_privilege('authenticated','private.background_job_attempts','SELECT'),
  'authenticated cannot read attempt history');
select ok(not has_table_privilege('service_role','private.background_job_attempts','SELECT'),
  'service role uses narrow RPCs rather than reading attempt rows');
select ok(exists(select 1 from pg_indexes where schemaname='private' and indexname='background_job_attempts_run_history_idx'),
  'attempt history index exists');
select ok(exists(
  select 1 from pg_constraint
   where conrelid='private.background_job_attempts'::regclass
     and conname='background_job_attempts_run_number_unique'
), 'each run has a unique monotonic attempt number');

select ok(to_regprocedure('private.background_job_claim(text,integer,integer,text[])') is not null,
  'private atomic claim function exists');
select ok((select prosecdef from pg_proc where oid='private.background_job_claim(text,integer,integer,text[])'::regprocedure),
  'private claim function uses SECURITY DEFINER');
select ok((select proconfig @> array['search_path=""'] from pg_proc
            where oid='private.background_job_claim(text,integer,integer,text[])'::regprocedure),
  'private claim function pins an empty search_path');
select ok(has_function_privilege('service_role','private.background_job_claim(text,integer,integer,text[])','EXECUTE'),
  'service role can execute private claim');
select ok(not has_function_privilege('authenticated','private.background_job_claim(text,integer,integer,text[])','EXECUTE'),
  'authenticated cannot execute private claim');
select ok(to_regprocedure('public.service_claim_background_jobs(text,integer,integer,text[])') is not null,
  'service claim RPC exists');
select ok(not (select prosecdef from pg_proc where oid='public.service_claim_background_jobs(text,integer,integer,text[])'::regprocedure),
  'public claim wrapper is SECURITY INVOKER');
select ok(has_function_privilege('service_role','public.service_claim_background_jobs(text,integer,integer,text[])','EXECUTE'),
  'service role can claim through the public wrapper');
select ok(not has_function_privilege('authenticated','public.service_claim_background_jobs(text,integer,integer,text[])','EXECUTE'),
  'authenticated cannot claim jobs');

select ok((select prosecdef from pg_proc where oid='private.background_job_heartbeat(uuid,uuid,integer)'::regprocedure),
  'private heartbeat function uses SECURITY DEFINER');
select ok(has_function_privilege('service_role','public.service_heartbeat_background_job(uuid,uuid,integer)','EXECUTE'),
  'service role can call heartbeat RPC');
select ok((select prosecdef from pg_proc where oid='private.background_job_finish(uuid,uuid,text,text,boolean)'::regprocedure),
  'private finish function uses SECURITY DEFINER');
select ok(has_function_privilege('service_role','public.service_finish_background_job(uuid,uuid,text,text,boolean)','EXECUTE'),
  'service role can call finish RPC');
select ok((select prosecdef from pg_proc where oid='private.background_job_recover_expired(integer)'::regprocedure),
  'private lease recovery uses SECURITY DEFINER');
select ok(has_function_privilege('service_role','public.service_recover_expired_background_jobs(integer)','EXECUTE'),
  'service role can call bounded recovery RPC');

select ok(exists(select 1 from public.admin_permissions where code='background_jobs.retry'),
  'dedicated manual retry permission exists');
select ok(exists(
  select 1 from public.admin_role_permissions rp
  join public.admin_roles r on r.id=rp.role_id
  join public.admin_permissions p on p.id=rp.permission_id
  where r.code='super_admin' and p.code='background_jobs.retry'
), 'existing Super Admin receives the manual retry permission');
select ok(not exists(
  select 1 from public.admin_role_permissions rp
  join public.admin_roles r on r.id=rp.role_id
  join public.admin_permissions p on p.id=rp.permission_id
  where r.code <> 'super_admin' and p.code='background_jobs.retry'
), 'no other Admin role receives the manual retry permission');
select ok((select prosecdef from pg_proc where oid='private.admin_retry_background_job(uuid,text)'::regprocedure),
  'private manual retry implementation uses SECURITY DEFINER');
select ok(not (select prosecdef from pg_proc where oid='public.admin_retry_background_job(uuid,text)'::regprocedure),
  'public manual retry wrapper is SECURITY INVOKER');
select ok(has_function_privilege('authenticated','private.admin_retry_background_job(uuid,text)','EXECUTE'),
  'authenticated can reach the permission-checked private retry implementation');
select ok(has_function_privilege('authenticated','public.admin_retry_background_job(uuid,text)','EXECUTE'),
  'authenticated can call the guarded retry RPC');
select ok(not has_function_privilege('anon','public.admin_retry_background_job(uuid,text)','EXECUTE'),
  'anon cannot call manual retry');
select ok(not has_function_privilege('service_role','public.admin_retry_background_job(uuid,text)','EXECUTE'),
  'service role is not granted the human Admin retry RPC');

update private.background_job_definitions
   set enabled=true, max_attempts=4
 where job_key='notifications.delivery';
create temporary table p16_2_success_enqueued as
select * from private.background_job_enqueue(
  'notifications.delivery','pgtap16-2-success-0001',jsonb_build_object('case','success'),statement_timestamp()
);
create temporary table p16_2_success_claimed as
select * from private.background_job_claim(
  'phase16-test-worker-success',5,30,array['notifications.delivery']
);
select ok((select was_created from p16_2_success_enqueued),
  'test notification job is enqueued once');
select is((select count(*)::integer from p16_2_success_claimed),1,
  'atomic claim returns the pending job');
select is((select status from private.background_job_runs where id=(select job_run_id from p16_2_success_claimed)),
  'running','claim changes the run to running');
select is((select count(*)::integer from private.background_job_attempts where run_id=(select job_run_id from p16_2_success_claimed)),1,
  'claim creates the first execution attempt');
select ok(private.background_job_heartbeat(
  (select job_run_id from p16_2_success_claimed),
  (select lease_token from p16_2_success_claimed),30
), 'a live lease can be extended');
select ok(private.background_job_finish(
  (select job_run_id from p16_2_success_claimed),
  (select lease_token from p16_2_success_claimed),
  'succeeded',null,false
), 'the matching live lease can finish successfully');
select is((select status from private.background_job_runs where id=(select job_run_id from p16_2_success_claimed)),
  'succeeded','successful execution becomes terminal');
select is((select status from private.background_job_attempts where run_id=(select job_run_id from p16_2_success_claimed)),
  'succeeded','success is recorded in the attempt history');

update private.background_job_definitions
   set enabled=true, max_attempts=4
 where job_key='announcements.publish';
create temporary table p16_2_retry_enqueued as
select * from private.background_job_enqueue(
  'announcements.publish','pgtap16-2-retry-0001',jsonb_build_object('case','retry'),statement_timestamp()
);
create temporary table p16_2_retry_claim1 as
select * from private.background_job_claim(
  'phase16-test-worker-retry1',5,30,array['announcements.publish']
);
select ok(private.background_job_finish(
  (select job_run_id from p16_2_retry_claim1),
  (select lease_token from p16_2_retry_claim1),
  'failed','test_retryable',true
), 'retryable failure is accepted');
select is((select status from private.background_job_runs where id=(select job_run_id from p16_2_retry_claim1)),
  'pending','retryable failure returns the run to pending');
select is((select last_error_code from private.background_job_runs where id=(select job_run_id from p16_2_retry_claim1)),
  'test_retryable','only the safe error code is stored');
update private.background_job_runs
   set available_at=statement_timestamp()
 where id=(select job_run_id from p16_2_retry_claim1);
create temporary table p16_2_retry_claim2 as
select * from private.background_job_claim(
  'phase16-test-worker-retry2',5,30,array['announcements.publish']
);
select is((select attempt_count from p16_2_retry_claim2),2::smallint,
  'automatic retry increments the attempt count');
select is((select attempt_number from p16_2_retry_claim2),2::smallint,
  'attempt log numbering remains monotonic');
select ok(private.background_job_finish(
  (select job_run_id from p16_2_retry_claim2),
  (select lease_token from p16_2_retry_claim2),
  'failed','test_permanent',false
), 'non-retryable failure is accepted');
select is((select status from private.background_job_runs where id=(select job_run_id from p16_2_retry_claim2)),
  'failed','non-retryable failure becomes terminal failed');
select is((select status from private.background_job_attempts where run_id=(select job_run_id from p16_2_retry_claim2) and attempt_number=2),
  'failed','permanent failure is recorded on the attempt');

update private.background_job_definitions
   set enabled=true, max_attempts=1
 where job_key='email.outbox';
create temporary table p16_2_dead_enqueued as
select * from private.background_job_enqueue(
  'email.outbox','pgtap16-2-dead-0001',jsonb_build_object('case','dead-letter'),statement_timestamp()
);
create temporary table p16_2_dead_claimed as
select * from private.background_job_claim(
  'phase16-test-worker-dead',5,30,array['email.outbox']
);
select ok(private.background_job_finish(
  (select job_run_id from p16_2_dead_claimed),
  (select lease_token from p16_2_dead_claimed),
  'failed','test_exhausted',true
), 'exhausted retryable failure is accepted');
select is((select status from private.background_job_runs where id=(select job_run_id from p16_2_dead_claimed)),
  'dead_letter','the retry ceiling moves the run to dead-letter');
select is((select status from private.background_job_attempts where run_id=(select job_run_id from p16_2_dead_claimed)),
  'dead_letter','dead-letter outcome is stored on its attempt');

update private.background_job_definitions
   set enabled=true, max_attempts=2
 where job_key='reservations.expire';
create temporary table p16_2_recovery_enqueued as
select * from private.background_job_enqueue(
  'reservations.expire','pgtap16-2-expired-0001',jsonb_build_object('case','expired-lease'),statement_timestamp()
);
create temporary table p16_2_recovery_claim1 as
select * from private.background_job_claim(
  'phase16-test-worker-expired1',5,30,array['reservations.expire']
);
update private.background_job_runs
   set lease_expires_at=statement_timestamp()-interval '1 second'
 where id=(select job_run_id from p16_2_recovery_claim1);
create temporary table p16_2_recovered1 as
select * from private.background_job_recover_expired(10);
select is((select requeued from p16_2_recovered1),1,
  'expired first attempt is safely requeued');
select is((select status from private.background_job_attempts where run_id=(select job_run_id from p16_2_recovery_claim1)),
  'lease_expired','expired attempt is recorded in history');
update private.background_job_runs
   set available_at=statement_timestamp()
 where id=(select job_run_id from p16_2_recovery_claim1);
create temporary table p16_2_recovery_claim2 as
select * from private.background_job_claim(
  'phase16-test-worker-expired2',5,30,array['reservations.expire']
);
update private.background_job_runs
   set lease_expires_at=statement_timestamp()-interval '1 second'
 where id=(select job_run_id from p16_2_recovery_claim2);
create temporary table p16_2_recovered2 as
select * from private.background_job_recover_expired(10);
select is((select dead_lettered from p16_2_recovered2),1,
  'expired final attempt is moved to dead-letter instead of looping');
select is((select status from private.background_job_runs where id=(select job_run_id from p16_2_recovery_claim2)),
  'dead_letter','recovery leaves exhausted run in dead-letter');
select is((select count(*)::integer from private.background_job_attempts where run_id=(select job_run_id from p16_2_recovery_claim2)),2,
  'recovery keeps both attempt records');

select * from finish();
rollback;
