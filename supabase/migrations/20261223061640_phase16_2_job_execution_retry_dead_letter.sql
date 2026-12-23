-- Phase 16.2: atomic job execution, fencing leases, bounded retry and dead-letter handling.
begin;

alter table private.background_job_runs
  add column manual_retry_count smallint not null default 0,
  add constraint background_job_runs_manual_retry_bounds
    check (manual_retry_count between 0 and 3);

create table private.background_job_attempts (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references private.background_job_runs(id) on delete restrict,
  attempt_number smallint not null check (attempt_number between 1 and 64),
  worker_id text not null check (
    char_length(worker_id) between 1 and 128
    and worker_id ~ '^[A-Za-z0-9._:-]+$'
  ),
  lease_token uuid not null unique,
  status text not null check (
    status in ('running', 'succeeded', 'retry_scheduled', 'failed', 'dead_letter', 'lease_expired')
  ),
  started_at timestamptz not null default statement_timestamp(),
  finished_at timestamptz,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{2,63}$'),
  created_at timestamptz not null default statement_timestamp(),
  constraint background_job_attempts_finish_state check (
    (status = 'running' and finished_at is null)
    or
    (status <> 'running' and finished_at is not null)
  ),
  constraint background_job_attempts_run_number_unique unique (run_id, attempt_number)
);

comment on table private.background_job_attempts is
  'Auditable execution attempt history. Outcome fields are finalized once per lease and store only worker IDs, bounded durations and opaque error codes.';
comment on column private.background_job_attempts.error_code is
  'A lowercase machine code only. Never store provider messages, stack traces, credentials or personal data.';

create index background_job_attempts_run_history_idx
  on private.background_job_attempts (run_id, attempt_number desc);
create index background_job_attempts_status_history_idx
  on private.background_job_attempts (status, started_at desc);

alter table private.background_job_attempts enable row level security;
revoke all on table private.background_job_attempts from public, anon, authenticated, service_role;

-- A separate permission protects manual requeue from the general Admin dashboard.
insert into public.admin_permissions (code, section, description)
values (
  'background_jobs.retry',
  'background_jobs',
  'Manually retry failed or dead-letter background jobs (Super Admin only).'
)
on conflict (code) do update
set section = excluded.section,
    description = excluded.description;

-- Add this permission only to the existing Super Admin role. No user or role membership is created.
insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id
  from public.admin_roles r
  cross join public.admin_permissions p
 where r.code = 'super_admin'
   and p.code = 'background_jobs.retry'
on conflict (role_id, permission_id) do nothing;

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
    insert into private.background_job_attempts (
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
    returning run_id, attempt_number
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

comment on function private.background_job_claim(text, integer, integer, text[]) is
  'Atomically claims only enabled handler keys using FOR UPDATE SKIP LOCKED and creates a unique fenced attempt record.';

create or replace function private.background_job_heartbeat(
  p_run_id uuid,
  p_lease_token uuid,
  p_extend_seconds integer default 30
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_alive boolean := false;
begin
  if p_run_id is null or p_lease_token is null
     or p_extend_seconds is null or p_extend_seconds not between 5 and 300 then
    raise exception 'invalid_background_job_heartbeat' using errcode = 'check_violation';
  end if;

  update private.background_job_runs r
     set lease_expires_at = least(
           clock_timestamp() + make_interval(secs => p_extend_seconds),
           r.started_at + make_interval(secs => r.timeout_seconds)
         ),
         updated_at = clock_timestamp()
   where r.id = p_run_id
     and r.status = 'running'
     and r.lease_token = p_lease_token
     and r.lease_expires_at > clock_timestamp()
     and r.started_at + make_interval(secs => r.timeout_seconds) > clock_timestamp()
  returning r.lease_expires_at > clock_timestamp() into v_alive;

  return coalesce(v_alive, false);
end;
$function$;

comment on function private.background_job_heartbeat(uuid, uuid, integer) is
  'Extends a live matching lease only; never revives an expired or replaced fencing token and never exceeds the job timeout.';

create or replace function private.background_job_finish(
  p_run_id uuid,
  p_lease_token uuid,
  p_outcome text,
  p_error_code text default null,
  p_retryable boolean default true
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run private.background_job_runs%rowtype;
  v_now timestamptz := clock_timestamp();
  v_status text;
  v_delay integer := 0;
  v_attempt_status text;
begin
  if p_run_id is null or p_lease_token is null
     or p_outcome not in ('succeeded', 'failed')
     or p_retryable is null then
    raise exception 'invalid_background_job_outcome' using errcode = 'check_violation';
  end if;
  if p_outcome = 'failed' and (
    p_error_code is null or p_error_code !~ '^[a-z][a-z0-9_]{2,63}$'
  ) then
    raise exception 'invalid_background_job_error_code' using errcode = 'check_violation';
  end if;
  if p_outcome = 'succeeded' and p_error_code is not null then
    raise exception 'unexpected_background_job_error_code' using errcode = 'check_violation';
  end if;

  select r.* into v_run
    from private.background_job_runs r
   where r.id = p_run_id
     and r.status = 'running'
     and r.lease_token = p_lease_token
     and r.lease_expires_at > v_now
   for update;

  if not found then
    return false;
  end if;

  if p_outcome = 'succeeded' then
    v_status := 'succeeded';
  elsif p_retryable and v_run.attempt_count < v_run.max_attempts then
    v_status := 'pending';
    v_delay := least(
      300,
      (5 * power(2::numeric, greatest(0, v_run.attempt_count - 1)))::integer
    );
  elsif p_retryable then
    v_status := 'dead_letter';
  else
    v_status := 'failed';
  end if;

  if v_status = 'pending' then
    v_attempt_status := 'retry_scheduled';
  else
    v_attempt_status := v_status;
  end if;

  update private.background_job_runs r
     set status = v_status,
         available_at = case
           when v_status = 'pending' then v_now + make_interval(secs => v_delay)
           else r.available_at
         end,
         claimed_by = null,
         lease_token = null,
         lease_expires_at = null,
         finished_at = case
           when v_status in ('succeeded', 'failed', 'dead_letter') then v_now
           else null
         end,
         last_error_code = case when p_outcome = 'succeeded' then null else p_error_code end,
         last_error_at = case when p_outcome = 'succeeded' then null else v_now end,
         updated_at = v_now
   where r.id = v_run.id;

  update private.background_job_attempts a
     set status = v_attempt_status,
         finished_at = v_now,
         duration_ms = greatest(
           0,
           floor(extract(epoch from (v_now - a.started_at)) * 1000)
         )::integer,
         error_code = case when p_outcome = 'succeeded' then null else p_error_code end
   where a.run_id = v_run.id
     and a.lease_token = p_lease_token
     and a.status = 'running';

  return true;
end;
$function$;

comment on function private.background_job_finish(uuid, uuid, text, text, boolean) is
  'Completes a run only with its active fencing token. Retryable failures use bounded exponential backoff; exhausted runs enter dead-letter.';

create or replace function private.background_job_recover_expired(p_batch integer default 50)
returns table (requeued integer, dead_lettered integer, attempts_closed integer)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_batch is null or p_batch not between 1 and 100 then
    raise exception 'invalid_background_recovery_batch' using errcode = 'check_violation';
  end if;

  return query
  with expired as (
    select r.id, r.lease_token, r.started_at, r.attempt_count, r.max_attempts
      from private.background_job_runs r
     where r.status = 'running'
       and r.lease_expires_at <= clock_timestamp()
     order by r.lease_expires_at, r.id
     for update skip locked
     limit p_batch
  ),
  moved as (
    update private.background_job_runs r
       set status = case
             when e.attempt_count >= e.max_attempts then 'dead_letter'
             else 'pending'
           end,
           available_at = case
             when e.attempt_count >= e.max_attempts then r.available_at
             else clock_timestamp() + make_interval(secs => least(
               300,
               (5 * power(2::numeric, greatest(0, e.attempt_count - 1)))::integer
             ))
           end,
           claimed_by = null,
           lease_token = null,
           lease_expires_at = null,
           finished_at = case
             when e.attempt_count >= e.max_attempts then clock_timestamp()
             else null
           end,
           last_error_code = 'worker_lease_expired',
           last_error_at = clock_timestamp(),
           updated_at = clock_timestamp()
      from expired e
     where r.id = e.id
     returning r.id, r.status, e.lease_token
  ),
  logged as (
    update private.background_job_attempts a
       set status = 'lease_expired',
           finished_at = clock_timestamp(),
           duration_ms = greatest(
             0,
             floor(extract(epoch from (clock_timestamp() - a.started_at)) * 1000)
           )::integer,
           error_code = 'worker_lease_expired'
      from moved m
     where a.run_id = m.id
       and a.lease_token = m.lease_token
       and a.status = 'running'
     returning a.id
  ),
  counts as (
    select
      count(*) filter (where m.status = 'pending')::integer as requeued,
      count(*) filter (where m.status = 'dead_letter')::integer as dead_lettered
    from moved m
  ),
  log_counts as (
    select count(*)::integer as attempts_closed from logged
  )
  select counts.requeued, counts.dead_lettered, log_counts.attempts_closed
    from counts cross join log_counts;
end;
$function$;

comment on function private.background_job_recover_expired(integer) is
  'Recovers expired worker leases in bounded SKIP LOCKED batches. Exhausted attempts are dead-lettered, never looped forever.';

create or replace function private.admin_retry_background_job(
  p_run_id uuid,
  p_change_reason text
)
returns table (job_run_id uuid, job_status text, manual_retry_count smallint)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('background_jobs.retry');
  v_run private.background_job_runs%rowtype;
  v_reason text := btrim(coalesce(p_change_reason, ''));
  v_retry_count smallint;
begin
  if p_run_id is null
     or char_length(v_reason) not between 8 and 500
     or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_background_job_retry_request' using errcode = 'check_violation';
  end if;

  select r.* into v_run
    from private.background_job_runs r
   where r.id = p_run_id
   for update;

  if not found then
    raise exception 'background_job_run_not_found' using errcode = 'no_data_found';
  end if;
  if v_run.status not in ('failed', 'dead_letter') then
    raise exception 'background_job_not_retryable' using errcode = 'restrict_violation';
  end if;
  if v_run.manual_retry_count >= 3 then
    raise exception 'background_job_manual_retry_limit_reached' using errcode = 'restrict_violation';
  end if;
  if not exists (
    select 1 from private.background_job_definitions d
     where d.job_key = v_run.job_key and d.enabled
  ) then
    raise exception 'background_job_handler_disabled' using errcode = 'restrict_violation';
  end if;

  v_retry_count := v_run.manual_retry_count + 1;

  update private.background_job_runs r
     set status = 'pending',
         attempt_count = 0,
         manual_retry_count = v_retry_count,
         available_at = clock_timestamp(),
         claimed_by = null,
         lease_token = null,
         lease_expires_at = null,
         finished_at = null,
         updated_at = clock_timestamp()
   where r.id = v_run.id;

  perform private.log_admin_activity(
    'background_job_manual_retry',
    'background_job_run',
    v_run.id::text,
    jsonb_build_object(
      'jobKey', v_run.job_key,
      'status', v_run.status,
      'attemptCount', v_run.attempt_count,
      'manualRetryCount', v_run.manual_retry_count
    ),
    jsonb_build_object(
      'jobKey', v_run.job_key,
      'status', 'pending',
      'attemptCount', 0,
      'manualRetryCount', v_retry_count
    ),
    jsonb_build_object('changeReason', v_reason)
  );

  return query select v_run.id, 'pending'::text, v_retry_count;
end;
$function$;

comment on function private.admin_retry_background_job(uuid, text) is
  'Reason-bearing, permission-guarded manual retry. Only failed/dead-letter runs can be requeued, at most three times.';

-- Private implementations are callable only through the documented role-specific wrappers.
revoke all on function private.background_job_claim(text, integer, integer, text[]) from public, anon, authenticated, service_role;
revoke all on function private.background_job_heartbeat(uuid, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function private.background_job_finish(uuid, uuid, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.background_job_recover_expired(integer) from public, anon, authenticated, service_role;
revoke all on function private.admin_retry_background_job(uuid, text) from public, anon, authenticated, service_role;

grant execute on function private.background_job_claim(text, integer, integer, text[]) to service_role;
grant execute on function private.background_job_heartbeat(uuid, uuid, integer) to service_role;
grant execute on function private.background_job_finish(uuid, uuid, text, text, boolean) to service_role;
grant execute on function private.background_job_recover_expired(integer) to service_role;
grant usage on schema private to authenticated;
grant execute on function private.admin_retry_background_job(uuid, text) to authenticated;

create or replace function public.service_claim_background_jobs(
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
language sql
security invoker
set search_path = ''
as $function$
  select * from private.background_job_claim(p_worker_id, p_batch, p_lease_seconds, p_job_keys);
$function$;

create or replace function public.service_heartbeat_background_job(
  p_run_id uuid,
  p_lease_token uuid,
  p_extend_seconds integer default 30
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select private.background_job_heartbeat(p_run_id, p_lease_token, p_extend_seconds);
$function$;

create or replace function public.service_finish_background_job(
  p_run_id uuid,
  p_lease_token uuid,
  p_outcome text,
  p_error_code text default null,
  p_retryable boolean default true
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select private.background_job_finish(p_run_id, p_lease_token, p_outcome, p_error_code, p_retryable);
$function$;

create or replace function public.service_recover_expired_background_jobs(p_batch integer default 50)
returns table (requeued integer, dead_lettered integer, attempts_closed integer)
language sql
security invoker
set search_path = ''
as $function$
  select * from private.background_job_recover_expired(p_batch);
$function$;

create or replace function public.admin_retry_background_job(p_run_id uuid, p_change_reason text)
returns table (job_run_id uuid, job_status text, manual_retry_count smallint)
language sql
security invoker
set search_path = ''
as $function$
  select * from private.admin_retry_background_job(p_run_id, p_change_reason);
$function$;

revoke all on function public.service_claim_background_jobs(text, integer, integer, text[]) from public, anon, authenticated, service_role;
revoke all on function public.service_heartbeat_background_job(uuid, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.service_finish_background_job(uuid, uuid, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.service_recover_expired_background_jobs(integer) from public, anon, authenticated, service_role;
revoke all on function public.admin_retry_background_job(uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.service_claim_background_jobs(text, integer, integer, text[]) to service_role;
grant execute on function public.service_heartbeat_background_job(uuid, uuid, integer) to service_role;
grant execute on function public.service_finish_background_job(uuid, uuid, text, text, boolean) to service_role;
grant execute on function public.service_recover_expired_background_jobs(integer) to service_role;
grant execute on function public.admin_retry_background_job(uuid, text) to authenticated;

comment on function public.service_claim_background_jobs(text, integer, integer, text[]) is
  'SECURITY INVOKER, service-role-only atomic claim RPC for registered handler keys.';
comment on function public.service_heartbeat_background_job(uuid, uuid, integer) is
  'SECURITY INVOKER, service-role-only lease heartbeat RPC.';
comment on function public.service_finish_background_job(uuid, uuid, text, text, boolean) is
  'SECURITY INVOKER, service-role-only fenced completion/failure RPC.';
comment on function public.service_recover_expired_background_jobs(integer) is
  'SECURITY INVOKER, service-role-only bounded stale-lease recovery RPC.';
comment on function public.admin_retry_background_job(uuid, text) is
  'SECURITY INVOKER, authenticated Admin RPC; private implementation checks background_jobs.retry and audits the reason.';

commit;
