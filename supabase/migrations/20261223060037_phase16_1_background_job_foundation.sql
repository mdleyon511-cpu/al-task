-- Phase 16.1: private, idempotent background-job registry and enqueue foundation.
-- Processing, retries, leases and scheduling are intentionally added in Phase 16.2+.
begin;

create table private.background_job_definitions (
  job_key text primary key,
  description text not null,
  enabled boolean not null default false,
  payload_version smallint not null default 1,
  max_attempts smallint not null default 3,
  timeout_seconds smallint not null default 60,
  batch_size smallint not null default 10,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  constraint background_job_definitions_key_format
    check (job_key ~ '^[a-z][a-z0-9_.-]{2,63}$'),
  constraint background_job_definitions_description_length
    check (char_length(description) between 1 and 240),
  constraint background_job_definitions_payload_version
    check (payload_version between 1 and 100),
  constraint background_job_definitions_attempts
    check (max_attempts between 1 and 8),
  constraint background_job_definitions_timeout
    check (timeout_seconds between 5 and 600),
  constraint background_job_definitions_batch
    check (batch_size between 1 and 100)
);

comment on table private.background_job_definitions is
  'Allow-listed AL Task background job types. Disabled until a matching server-side handler is deployed.';
comment on column private.background_job_definitions.enabled is
  'Controls whether trusted services may enqueue this job type; it does not create a schedule or run a worker.';

insert into private.background_job_definitions
  (job_key, description, enabled, payload_version, max_attempts, timeout_seconds, batch_size)
values
  ('notifications.delivery', 'Dispatch bounded notification delivery work created by trusted notification flows.', false, 1, 4, 60, 50),
  ('announcements.publish', 'Publish due scheduled announcements and process bounded delivery batches.', false, 1, 3, 120, 5),
  ('email.outbox', 'Deliver preference-aware transactional email from the existing private email outbox.', false, 1, 5, 60, 3),
  ('reservations.expire', 'Release expired task reservations while preserving campaign and reservation lock order.', false, 1, 3, 30, 100),
  ('temporary_files.cleanup', 'Remove only explicitly approved, unreferenced temporary objects after retention checks.', false, 1, 3, 120, 25),
  ('reports.triage', 'Organize report-processing work without automated account restrictions or moderation decisions.', false, 1, 3, 60, 25),
  ('analytics.refresh', 'Refresh only derived analytics data when a later phase establishes a safe refresh target.', false, 1, 3, 180, 10)
on conflict (job_key) do nothing;

create table private.background_job_runs (
  id uuid primary key default gen_random_uuid(),
  job_key text not null references private.background_job_definitions(job_key) on update restrict on delete restrict,
  idempotency_key text not null,
  status text not null default 'pending',
  payload jsonb not null default '{}'::jsonb,
  payload_version smallint not null,
  attempt_count smallint not null default 0,
  max_attempts smallint not null,
  timeout_seconds smallint not null,
  available_at timestamptz not null default statement_timestamp(),
  claimed_by text,
  lease_token uuid,
  lease_expires_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  last_error_code text,
  last_error_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  constraint background_job_runs_status
    check (status in ('pending', 'running', 'succeeded', 'failed', 'dead_letter', 'cancelled')),
  constraint background_job_runs_idempotency_format
    check (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  constraint background_job_runs_payload_object
    check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 8192),
  constraint background_job_runs_payload_version
    check (payload_version between 1 and 100),
  constraint background_job_runs_attempt_bounds
    check (max_attempts between 1 and 8 and attempt_count between 0 and max_attempts),
  constraint background_job_runs_timeout_bounds
    check (timeout_seconds between 5 and 600),
  constraint background_job_runs_claim_state
    check (
      (status = 'running' and claimed_by is not null and lease_token is not null and lease_expires_at is not null)
      or
      (status <> 'running' and claimed_by is null and lease_token is null and lease_expires_at is null)
    ),
  constraint background_job_runs_claimed_by_format
    check (claimed_by is null or (char_length(claimed_by) between 1 and 128 and claimed_by ~ '^[A-Za-z0-9._:-]+$')),
  constraint background_job_runs_terminal_state
    check (
      (status in ('succeeded', 'failed', 'dead_letter', 'cancelled') and finished_at is not null)
      or
      (status in ('pending', 'running') and finished_at is null)
    ),
  constraint background_job_runs_error_code
    check (last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{2,63}$'),
  constraint background_job_runs_idempotency_unique unique (job_key, idempotency_key)
);

comment on table private.background_job_runs is
  'Durable background-job run records. Payloads are small JSON objects; secrets and raw provider responses must never be stored.';
comment on column private.background_job_runs.lease_token is
  'Fencing token reserved for the Phase 16.2 worker; stale workers must not complete a reclaimed lease.';

create index background_job_runs_ready_idx
  on private.background_job_runs (available_at, created_at, id)
  where status = 'pending';
create index background_job_runs_lease_idx
  on private.background_job_runs (lease_expires_at, id)
  where status = 'running';
create index background_job_runs_history_idx
  on private.background_job_runs (job_key, created_at desc, id desc);
create index background_job_runs_dead_letter_idx
  on private.background_job_runs (finished_at desc, id)
  where status = 'dead_letter';

alter table private.background_job_definitions enable row level security;
alter table private.background_job_runs enable row level security;

-- No direct Data API/table access, including service_role. Trusted workers use the narrow RPC only.
revoke all on table private.background_job_definitions from public, anon, authenticated, service_role;
revoke all on table private.background_job_runs from public, anon, authenticated, service_role;
grant usage on schema private to service_role;

create or replace function private.background_job_enqueue(
  p_job_key text,
  p_idempotency_key text,
  p_payload jsonb default '{}'::jsonb,
  p_available_at timestamptz default statement_timestamp()
)
returns table (job_run_id uuid, was_created boolean, job_status text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_definition private.background_job_definitions%rowtype;
  v_run_id uuid;
  v_existing_status text;
begin
  if p_job_key is null or p_job_key !~ '^[a-z][a-z0-9_.-]{2,63}$' then
    raise exception 'invalid_background_job_key' using errcode = 'check_violation';
  end if;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' then
    raise exception 'invalid_background_job_idempotency_key' using errcode = 'check_violation';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192 then
    raise exception 'invalid_background_job_payload' using errcode = 'check_violation';
  end if;
  if p_available_at is null
     or p_available_at < statement_timestamp() - interval '10 minutes'
     or p_available_at > statement_timestamp() + interval '30 days' then
    raise exception 'invalid_background_job_available_at' using errcode = 'check_violation';
  end if;

  select d.* into v_definition
    from private.background_job_definitions d
   where d.job_key = p_job_key and d.enabled
   for share;
  if not found then
    raise exception 'background_job_not_registered_or_disabled' using errcode = 'check_violation';
  end if;

  insert into private.background_job_runs (
    job_key, idempotency_key, payload, payload_version,
    max_attempts, timeout_seconds, available_at
  )
  values (
    v_definition.job_key, p_idempotency_key, p_payload, v_definition.payload_version,
    v_definition.max_attempts, v_definition.timeout_seconds, p_available_at
  )
  on conflict (job_key, idempotency_key) do nothing
  returning id into v_run_id;

  if v_run_id is not null then
    return query select v_run_id, true, 'pending'::text;
    return;
  end if;

  select r.id, r.status into v_run_id, v_existing_status
    from private.background_job_runs r
   where r.job_key = p_job_key and r.idempotency_key = p_idempotency_key;
  if not found then
    raise exception 'background_job_idempotency_conflict' using errcode = 'unique_violation';
  end if;

  return query select v_run_id, false, v_existing_status;
end;
$function$;

comment on function private.background_job_enqueue(text, text, jsonb, timestamptz) is
  'Idempotent allow-listed enqueue endpoint. Server-side service-role only; no user-controlled handler names or raw secrets.';

create or replace function public.service_enqueue_background_job(
  p_job_key text,
  p_idempotency_key text,
  p_payload jsonb default '{}'::jsonb,
  p_available_at timestamptz default statement_timestamp()
)
returns table (job_run_id uuid, was_created boolean, job_status text)
language sql
security invoker
set search_path = ''
as $function$
  select queued.job_run_id, queued.was_created, queued.job_status
    from private.background_job_enqueue(p_job_key, p_idempotency_key, p_payload, p_available_at) queued;
$function$;

comment on function public.service_enqueue_background_job(text, text, jsonb, timestamptz) is
  'SECURITY INVOKER, service-role-only RPC. Enqueues only a registered and enabled job key with an idempotency key.';

revoke all on function private.background_job_enqueue(text, text, jsonb, timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.background_job_enqueue(text, text, jsonb, timestamptz) to service_role;

revoke all on function public.service_enqueue_background_job(text, text, jsonb, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.service_enqueue_background_job(text, text, jsonb, timestamptz) to service_role;

commit;
