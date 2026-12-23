-- Phase 16.1 rollback.
-- This deliberately refuses to drop run history. Export/reconcile queued or completed jobs first.
begin;

do $guard$
begin
  if to_regclass('private.background_job_runs') is not null
     and exists (select 1 from private.background_job_runs) then
    raise exception 'phase16_1_rollback_blocked_job_runs_exist'
      using errcode = 'object_not_in_prerequisite_state';
  end if;
end;
$guard$;

drop function if exists public.service_enqueue_background_job(text, text, jsonb, timestamptz);
drop function if exists private.background_job_enqueue(text, text, jsonb, timestamptz);
drop table if exists private.background_job_runs;
drop table if exists private.background_job_definitions;

commit;
