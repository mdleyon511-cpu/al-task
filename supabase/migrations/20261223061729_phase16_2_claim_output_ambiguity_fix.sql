-- Phase 16.2 follow-up: qualify INSERT RETURNING columns that share RETURNS TABLE output names.
begin;
create or replace function private.background_job_claim(
  p_worker_id text,
  p_batch integer default 10,
  p_lease_seconds integer default 60,
  p_job_keys text[] default '{}'::text[]
)
returns table (
  job_run_id uuid,
  job_key text,
  payload jsonb,
  payload_version smallint,
  attempt_count smallint,
  max_attempts smallint,
  timeout_seconds smallint,
  attempt_number smallint,
  lease_token uuid,
  lease_expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_worker_id is null
     or char_length(p_worker_id) not between 1 and 128
     or p_worker_id !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'invalid_background_worker_id' using errcode = 'check_violation';
  end if;
  if p_batch is null or p_batch not between 1 and 100 then
    raise exception 'invalid_background_job_batch' using errcode = 'check_violation';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 5 and 600 then
    raise exception 'invalid_background_job_lease' using errcode = 'check_violation';
  end if;
  if p_job_keys is null or cardinality(p_job_keys) not between 1 and 7 then
    raise exception 'invalid_background_job_handler_keys' using errcode = 'check_violation';
  end if;
  if exists (
    select 1
      from unnest(p_job_keys) as requested(job_key)
     where requested.job_key is null
        or not exists (
          select 1 from private.background_job_definitions d
           where d.job_key = requested.job_key
        )
  ) then
    raise exception 'unregistered_background_job_handler' using errcode = 'check_violation';
  end if;

  return query
  with picked as (
    select r.id
      from private.background_job_runs r
      join private.background_job_definitions d on d.job_key = r.job_key
     where r.status = 'pending'
       and r.available_at <= clock_timestamp()
       and r.attempt_count < r.max_attempts
       and d.enabled
       and r.job_key = any (p_job_keys)
     order by r.available_at, r.created_at, r.id
     for update of r skip locked
     limit p_batch
  ),
  claimed as (
    update private.background_job_runs r
       set status = 'running',
           attempt_count = r.attempt_count + 1,
           claimed_by = p_worker_id,
           lease_token = gen_random_uuid(),
           lease_expires_at = clock_timestamp()
             + make_interval(secs => least(p_lease_seconds, r.timeout_seconds)),
           started_at = clock_timestamp(),
           finished_at = null,
           updated_at = clock_timestamp()
      from picked p
     where r.id = p.id
     returning r.*
  ),
  logged as (
    insert into private.background_job_attempts as attempt_row (
      run_id, attempt_number, worker_id, lease_token, status, started_at
    )
    select
      c.id,
      (
        select (coalesce(max(a.attempt_number), 0) + 1)::smallint
          from private.background_job_attempts a
         where a.run_id = c.id
      ),
      c.claimed_by,
      c.lease_token,
      'running',
      c.started_at
    from claimed c
    returning attempt_row.run_id, attempt_row.attempt_number
  )
  select
    c.id,
    c.job_key,
    c.payload,
    c.payload_version,
    c.attempt_count,
    c.max_attempts,
    c.timeout_seconds,
    l.attempt_number,
    c.lease_token,
    c.lease_expires_at
  from claimed c
  join logged l on l.run_id = c.id
  order by c.available_at, c.created_at, c.id;
end;
$function$;
commit;
