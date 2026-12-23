-- Phase 16.5: permission-guarded job health, cleanup recovery and backup readiness.
begin;

insert into public.admin_permissions (code, section, description)
values ('background_jobs.view', 'background_jobs',
        'View background job health, queue lag and safe operational failure codes.')
on conflict (code) do update
set section = excluded.section, description = excluded.description;

insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id
from public.admin_roles r cross join public.admin_permissions p
where r.code = 'super_admin' and p.code = 'background_jobs.view'
on conflict (role_id, permission_id) do nothing;

alter table private.temporary_file_cleanup_queue
  add column manual_retry_count smallint not null default 0,
  add constraint temporary_file_cleanup_manual_retry_bounds
    check (manual_retry_count between 0 and 3);

create or replace function private.admin_background_jobs_health()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('background_jobs.view');
  v_now timestamptz := statement_timestamp();
  v_jobs jsonb;
  v_queue jsonb;
  v_attempts jsonb;
  v_recent_failures jsonb;
  v_cleanup jsonb;
  v_cleanup_dead_letters jsonb;
begin
  select coalesce(jsonb_agg(j.job_doc order by j.job_key), '[]'::jsonb)
    into v_jobs
    from (
      select d.job_key,
             jsonb_build_object(
               'job_key', d.job_key, 'description', d.description,
               'enabled', d.enabled, 'max_attempts', d.max_attempts,
               'batch_size', d.batch_size, 'timeout_seconds', d.timeout_seconds,
               'pending', s.pending, 'running', s.running,
               'failed', s.failed, 'dead_letter', s.dead_letter,
               'active_leases', s.active_leases, 'expired_leases', s.expired_leases,
               'oldest_due_pending_at', s.oldest_due_pending_at,
               'last_success_at', s.last_success_at
             ) as job_doc
      from private.background_job_definitions d
      left join lateral (
        select
          count(*) filter (where r.status = 'pending')::integer as pending,
          count(*) filter (where r.status = 'running')::integer as running,
          count(*) filter (where r.status = 'failed')::integer as failed,
          count(*) filter (where r.status = 'dead_letter')::integer as dead_letter,
          count(*) filter (where r.status = 'running' and r.lease_expires_at > v_now)::integer as active_leases,
          count(*) filter (where r.status = 'running' and r.lease_expires_at <= v_now)::integer as expired_leases,
          min(r.available_at) filter (where r.status = 'pending' and r.available_at <= v_now) as oldest_due_pending_at,
          max(r.finished_at) filter (where r.status = 'succeeded') as last_success_at
        from private.background_job_runs r
        where r.job_key = d.job_key
      ) s on true
    ) j;

  select jsonb_build_object(
    'pending', count(*) filter (where r.status = 'pending')::integer,
    'pending_due', count(*) filter (where r.status = 'pending' and r.available_at <= v_now)::integer,
    'running', count(*) filter (where r.status = 'running')::integer,
    'active_leases', count(*) filter (where r.status = 'running' and r.lease_expires_at > v_now)::integer,
    'expired_leases', count(*) filter (where r.status = 'running' and r.lease_expires_at <= v_now)::integer,
    'failed', count(*) filter (where r.status = 'failed')::integer,
    'dead_letter', count(*) filter (where r.status = 'dead_letter')::integer,
    'oldest_due_at', min(r.available_at) filter (where r.status = 'pending' and r.available_at <= v_now),
    'queue_lag_seconds', greatest(
      0,
      coalesce(
        extract(epoch from v_now - min(r.available_at) filter (
          where r.status = 'pending' and r.available_at <= v_now
        ))::bigint,
        0
      )
    )
  )
  into v_queue
  from private.background_job_runs r;

  select jsonb_build_object(
    'total', count(*)::integer,
    'succeeded', count(*) filter (where a.status = 'succeeded')::integer,
    'retry_scheduled', count(*) filter (where a.status = 'retry_scheduled')::integer,
    'failed', count(*) filter (where a.status = 'failed')::integer,
    'dead_letter', count(*) filter (where a.status = 'dead_letter')::integer,
    'lease_expired', count(*) filter (where a.status = 'lease_expired')::integer
  )
  into v_attempts
  from private.background_job_attempts a
  where a.started_at >= v_now - interval '24 hours';

  select coalesce(jsonb_agg(f.failure_doc order by f.occurred_at desc), '[]'::jsonb)
  into v_recent_failures
  from (
    select coalesce(r.last_error_at, r.finished_at, r.updated_at) as occurred_at,
           jsonb_build_object(
             'id', r.id, 'job_key', r.job_key, 'status', r.status,
             'job_enabled', d.enabled, 'attempt_count', r.attempt_count,
             'max_attempts', r.max_attempts, 'manual_retry_count', r.manual_retry_count,
             'last_error_code', r.last_error_code, 'last_error_at', r.last_error_at,
             'created_at', r.created_at, 'finished_at', r.finished_at
           ) as failure_doc
    from private.background_job_runs r
    join private.background_job_definitions d on d.job_key = r.job_key
    where r.status in ('failed', 'dead_letter')
    order by coalesce(r.last_error_at, r.finished_at, r.updated_at) desc
    limit 20
  ) f;

  select jsonb_build_object(
    'pending', count(*) filter (where q.status = 'pending')::integer,
    'pending_due', count(*) filter (where q.status = 'pending' and q.available_at <= v_now)::integer,
    'processing', count(*) filter (where q.status = 'processing')::integer,
    'active_leases', count(*) filter (where q.status = 'processing' and q.lease_expires_at > v_now)::integer,
    'expired_leases', count(*) filter (where q.status = 'processing' and q.lease_expires_at <= v_now)::integer,
    'dead_letter', count(*) filter (where q.status = 'dead_letter')::integer,
    'oldest_due_at', min(q.available_at) filter (where q.status = 'pending' and q.available_at <= v_now)
  )
  into v_cleanup
  from private.temporary_file_cleanup_queue q;

  select coalesce(jsonb_agg(c.cleanup_doc order by c.completed_at desc nulls last), '[]'::jsonb)
  into v_cleanup_dead_letters
  from (
    select q.completed_at,
           jsonb_build_object(
             'id', q.id, 'status', q.status, 'attempt_count', q.attempt_count,
             'max_attempts', q.max_attempts, 'manual_retry_count', q.manual_retry_count,
             'last_error_code', q.last_error_code, 'created_at', q.created_at,
             'completed_at', q.completed_at, 'cleanup_job_enabled', coalesce(d.enabled, false)
           ) as cleanup_doc
    from private.temporary_file_cleanup_queue q
    left join private.background_job_definitions d on d.job_key = 'temporary_files.cleanup'
    where q.status = 'dead_letter'
    order by q.completed_at desc nulls last
    limit 20
  ) c;

  return jsonb_build_object(
    'generated_at', v_now, 'jobs', v_jobs, 'queue', v_queue,
    'attempts_24h', v_attempts, 'recent_failures', v_recent_failures,
    'cleanup', v_cleanup, 'cleanup_dead_letters', v_cleanup_dead_letters
  );
end;
$function$;

comment on function private.admin_background_jobs_health() is
  'Permission-checked aggregated monitoring only. Excludes job payloads, lease tokens, object paths, worker IDs and user data.';

create or replace function private.admin_retry_temporary_file_cleanup(
  p_cleanup_id uuid, p_change_reason text
)
returns table (cleanup_id uuid, cleanup_status text, manual_retry_count smallint)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('background_jobs.retry');
  v_row private.temporary_file_cleanup_queue%rowtype;
  v_reason text := btrim(coalesce(p_change_reason, ''));
  v_retry_count smallint;
begin
  if p_cleanup_id is null
     or char_length(v_reason) not between 8 and 500
     or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_temporary_cleanup_retry_request' using errcode = 'check_violation';
  end if;

  if not exists (
    select 1 from private.background_job_definitions d
    where d.job_key = 'temporary_files.cleanup' and d.enabled
  ) then
    raise exception 'temporary_cleanup_handler_disabled' using errcode = 'restrict_violation';
  end if;

  select q.* into v_row
  from private.temporary_file_cleanup_queue q
  where q.id = p_cleanup_id
  for update;

  if not found then
    raise exception 'temporary_cleanup_not_found' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'dead_letter' then
    raise exception 'temporary_cleanup_not_retryable' using errcode = 'restrict_violation';
  end if;
  if v_row.manual_retry_count >= 3 then
    raise exception 'temporary_cleanup_manual_retry_limit_reached' using errcode = 'restrict_violation';
  end if;

  v_retry_count := v_row.manual_retry_count + 1;

  update private.temporary_file_cleanup_queue q
  set status = 'pending', attempt_count = 0, manual_retry_count = v_retry_count,
      available_at = clock_timestamp(), lease_token = null, lease_expires_at = null,
      last_error_code = null, completed_at = null
  where q.id = v_row.id;

  perform private.log_admin_activity(
    'temporary_file_cleanup_manual_retry', 'temporary_file_cleanup', v_row.id::text,
    jsonb_build_object(
      'status', v_row.status, 'attemptCount', v_row.attempt_count,
      'manualRetryCount', v_row.manual_retry_count, 'lastErrorCode', v_row.last_error_code
    ),
    jsonb_build_object(
      'status', 'pending', 'attemptCount', 0,
      'manualRetryCount', v_retry_count, 'lastErrorCode', null
    ),
    jsonb_build_object('changeReason', v_reason)
  );

  return query select v_row.id, 'pending'::text, v_retry_count;
end;
$function$;

comment on function private.admin_retry_temporary_file_cleanup(uuid, text) is
  'Audited Super Admin retry for dead-letter temporary cleanup items; requires a reason and is limited to three manual retries.';

create or replace function public.admin_background_jobs_health()
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select private.admin_background_jobs_health();
$function$;

create or replace function public.admin_retry_temporary_file_cleanup(
  p_cleanup_id uuid, p_change_reason text
)
returns table (cleanup_id uuid, cleanup_status text, manual_retry_count smallint)
language sql
security invoker
set search_path = ''
as $function$
  select * from private.admin_retry_temporary_file_cleanup(p_cleanup_id, p_change_reason);
$function$;

comment on function public.admin_background_jobs_health() is
  'Authenticated Admin read API; private implementation enforces background_jobs.view on every call.';
comment on function public.admin_retry_temporary_file_cleanup(uuid, text) is
  'Authenticated Admin recovery API; private implementation enforces background_jobs.retry and writes an audit entry.';

revoke all on function private.admin_background_jobs_health() from public, anon, service_role;
revoke all on function private.admin_retry_temporary_file_cleanup(uuid, text) from public, anon, service_role;
grant execute on function private.admin_background_jobs_health() to authenticated;
grant execute on function private.admin_retry_temporary_file_cleanup(uuid, text) to authenticated;
revoke all on function public.admin_background_jobs_health() from public, anon, service_role;
revoke all on function public.admin_retry_temporary_file_cleanup(uuid, text) from public, anon, service_role;
grant execute on function public.admin_background_jobs_health() to authenticated;
grant execute on function public.admin_retry_temporary_file_cleanup(uuid, text) to authenticated;

commit;
