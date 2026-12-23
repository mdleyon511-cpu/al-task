-- Phase 16.4: bounded reservation expiry, non-punitive report triage,
-- explicit temporary-object cleanup, and analytics query-statistics maintenance.
begin;

-- Reservation expiry keeps the existing authoritative status transition but
-- caps row locks and work per invocation.
create or replace function private.expire_task_reservations(p_batch integer default 100)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  if p_batch is null or p_batch not between 1 and 500 then
    raise exception 'invalid_reservation_expiry_batch' using errcode = 'check_violation';
  end if;

  with picked as (
    select r.id
      from public.task_reservations r
     where r.status = 'active'
       and r.expires_at <= statement_timestamp()
     order by r.expires_at, r.id
     limit p_batch
     for update skip locked
  ),
  changed as (
    update public.task_reservations r
       set status = 'expired',
           released_at = statement_timestamp(),
           release_reason = 'expired',
           updated_at = statement_timestamp()
      from picked p
     where r.id = p.id
       and r.status = 'active'
       and r.expires_at <= statement_timestamp()
    returning r.id
  )
  select count(*)::integer into v_count from changed;

  return v_count;
end;
$function$;

create or replace function public.service_expire_task_reservations(p_batch integer default 100)
returns integer
language sql
security invoker
set search_path = ''
as $function$
  select private.expire_task_reservations(p_batch);
$function$;

revoke all on function private.expire_task_reservations(integer) from public, anon, authenticated, service_role;
grant execute on function private.expire_task_reservations(integer) to service_role;
revoke all on function public.service_expire_task_reservations(integer) from public, anon, authenticated, service_role;
grant execute on function public.service_expire_task_reservations(integer) to service_role;

comment on function private.expire_task_reservations(integer) is
  'Service-only bounded expiry for active task reservations. Locks at most the requested batch with SKIP LOCKED.';

-- Report triage only annotates the review queue. It never changes report
-- status, reviewer assignment, account status, balances, or moderation outcomes.
alter table public.account_reports
  add column triage_priority text not null default 'new',
  add column triaged_at timestamptz,
  add constraint account_reports_triage_priority_check
    check (triage_priority in ('new', 'aging', 'overdue'));

alter table public.task_issue_reports
  add column triage_priority text not null default 'new',
  add column triaged_at timestamptz,
  add constraint task_issue_reports_triage_priority_check
    check (triage_priority in ('new', 'aging', 'overdue'));

create index account_reports_open_triage_idx
  on public.account_reports (created_at, id)
  where status in ('open', 'in_review');
create index task_issue_reports_open_triage_idx
  on public.task_issue_reports (created_at, id)
  where review_status::text = 'open';

comment on column public.account_reports.triage_priority is
  'Age-only queue hint (new/aging/overdue); never a moderation decision or account restriction.';
comment on column public.task_issue_reports.triage_priority is
  'Age-only queue hint (new/aging/overdue); never a campaign or account action.';

create or replace function private.triage_open_reports(p_batch integer default 50)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := statement_timestamp();
  v_account_batch integer;
  v_issue_batch integer;
  v_account_count integer := 0;
  v_issue_count integer := 0;
begin
  if p_batch is null or p_batch not between 2 and 500 then
    raise exception 'invalid_report_triage_batch' using errcode = 'check_violation';
  end if;

  v_account_batch := greatest(1, p_batch / 2);
  v_issue_batch := p_batch - v_account_batch;

  with picked as (
    select r.id,
      case
        when r.created_at <= v_now - interval '72 hours' then 'overdue'
        when r.created_at <= v_now - interval '24 hours' then 'aging'
        else 'new'
      end as next_priority
    from public.account_reports r
    where r.status in ('open', 'in_review')
      and (
        r.triaged_at is null
        or r.triage_priority is distinct from
          case
            when r.created_at <= v_now - interval '72 hours' then 'overdue'
            when r.created_at <= v_now - interval '24 hours' then 'aging'
            else 'new'
          end
      )
    order by r.created_at, r.id
    limit v_account_batch
    for update skip locked
  ),
  changed as (
    update public.account_reports r
       set triage_priority = p.next_priority,
           triaged_at = v_now
      from picked p
     where r.id = p.id
    returning r.id
  )
  select count(*)::integer into v_account_count from changed;

  if v_issue_batch > 0 then
    with picked as (
      select r.id,
        case
          when r.created_at <= v_now - interval '72 hours' then 'overdue'
          when r.created_at <= v_now - interval '24 hours' then 'aging'
          else 'new'
        end as next_priority
      from public.task_issue_reports r
      where r.review_status::text = 'open'
        and (
          r.triaged_at is null
          or r.triage_priority is distinct from
            case
              when r.created_at <= v_now - interval '72 hours' then 'overdue'
              when r.created_at <= v_now - interval '24 hours' then 'aging'
              else 'new'
            end
        )
      order by r.created_at, r.id
      limit v_issue_batch
      for update skip locked
    ),
    changed as (
      update public.task_issue_reports r
         set triage_priority = p.next_priority,
             triaged_at = v_now
        from picked p
       where r.id = p.id
      returning r.id
    )
    select count(*)::integer into v_issue_count from changed;
  end if;

  return v_account_count + v_issue_count;
end;
$function$;

create or replace function public.service_triage_open_reports(p_batch integer default 50)
returns integer
language sql
security invoker
set search_path = ''
as $function$
  select private.triage_open_reports(p_batch);
$function$;

revoke all on function private.triage_open_reports(integer) from public, anon, authenticated, service_role;
grant execute on function private.triage_open_reports(integer) to service_role;
revoke all on function public.service_triage_open_reports(integer) from public, anon, authenticated, service_role;
grant execute on function public.service_triage_open_reports(integer) to service_role;

comment on function private.triage_open_reports(integer) is
  'Age-only, bounded triage of open account and task reports. No status, assignment, profile, balance or moderation changes.';

-- A dedicated private bucket is the only place the cleanup worker can remove
-- objects from. Existing avatar, appeal, proof and support buckets are untouched.
do $bucket$
begin
  if exists (
    select 1 from storage.buckets b
     where b.id = 'temporary-files' and b.public
  ) then
    raise exception 'temporary_files_bucket_must_be_private';
  end if;
end;
$bucket$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'temporary-files',
  'temporary-files',
  false,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']::text[]
)
on conflict (id) do nothing;

create table private.temporary_file_cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null default 'temporary-files'
    references storage.buckets(id) on delete restrict,
  object_path text not null,
  delete_after timestamptz not null,
  status text not null default 'pending',
  available_at timestamptz not null default statement_timestamp(),
  attempt_count smallint not null default 0,
  max_attempts smallint not null default 4,
  lease_token uuid,
  lease_expires_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default statement_timestamp(),
  completed_at timestamptz,
  constraint temporary_file_cleanup_bucket_only
    check (bucket_id = 'temporary-files'),
  constraint temporary_file_cleanup_path_format
    check (
      object_path ~ '^tmp/[A-Za-z0-9_-]{1,80}/[A-Za-z0-9_.-]{1,180}$'
      and object_path !~ '(^|/)\.\.?(/|$)'
    ),
  constraint temporary_file_cleanup_status
    check (status in ('pending', 'processing', 'deleted', 'failed')),
  constraint temporary_file_cleanup_attempts
    check (max_attempts between 1 and 5 and attempt_count between 0 and max_attempts),
  constraint temporary_file_cleanup_error
    check (last_error_code is null or last_error_code in ('storage_remove_failed', 'storage_unavailable')),
  constraint temporary_file_cleanup_lease_state
    check (
      (status = 'processing' and lease_token is not null and lease_expires_at is not null)
      or
      (status <> 'processing' and lease_token is null and lease_expires_at is null)
    ),
  constraint temporary_file_cleanup_terminal_state
    check (
      (status in ('deleted', 'failed') and completed_at is not null)
      or
      (status in ('pending', 'processing') and completed_at is null)
    ),
  constraint temporary_file_cleanup_object_unique unique (bucket_id, object_path)
);

create index temporary_file_cleanup_due_idx
  on private.temporary_file_cleanup_queue (available_at, delete_after, id)
  where status = 'pending';
create index temporary_file_cleanup_lease_idx
  on private.temporary_file_cleanup_queue (lease_expires_at, id)
  where status = 'processing';

alter table private.temporary_file_cleanup_queue enable row level security;
revoke all on table private.temporary_file_cleanup_queue from public, anon, authenticated, service_role;

comment on table private.temporary_file_cleanup_queue is
  'Explicit allow-listed temporary object cleanup queue. Only objects in the private temporary-files bucket and tmp/<owner>/<filename> path are eligible.';

create or replace function private.schedule_temporary_file_cleanup(
  p_object_path text,
  p_delete_after timestamptz default statement_timestamp() + interval '24 hours'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
begin
  if p_object_path is null
     or p_object_path !~ '^tmp/[A-Za-z0-9_-]{1,80}/[A-Za-z0-9_.-]{1,180}$'
     or p_object_path ~ '(^|/)\.\.?(/|$)' then
    raise exception 'invalid_temporary_object_path' using errcode = 'check_violation';
  end if;

  if p_delete_after is null
     or p_delete_after < statement_timestamp() + interval '1 minute'
     or p_delete_after > statement_timestamp() + interval '30 days' then
    raise exception 'invalid_temporary_object_retention' using errcode = 'check_violation';
  end if;

  insert into private.temporary_file_cleanup_queue (bucket_id, object_path, delete_after)
  values ('temporary-files', p_object_path, p_delete_after)
  on conflict (bucket_id, object_path) do nothing
  returning id into v_id;

  if v_id is null then
    select q.id into v_id
      from private.temporary_file_cleanup_queue q
     where q.bucket_id = 'temporary-files'
       and q.object_path = p_object_path;
  end if;

  return v_id;
end;
$function$;

create or replace function private.claim_temporary_file_cleanup(
  p_batch integer default 25,
  p_lease_seconds integer default 90
)
returns table (
  cleanup_id uuid,
  bucket_id text,
  object_path text,
  lease_token uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_batch is null or p_batch not between 1 and 100
     or p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
    raise exception 'invalid_temporary_file_cleanup_claim' using errcode = 'check_violation';
  end if;

  update private.temporary_file_cleanup_queue q
     set status = 'failed',
         completed_at = statement_timestamp(),
         last_error_code = 'storage_remove_failed',
         lease_token = null,
         lease_expires_at = null
   where q.status = 'processing'
     and q.lease_expires_at <= statement_timestamp()
     and q.attempt_count >= q.max_attempts;

  return query
  with picked as (
    select q.id
      from private.temporary_file_cleanup_queue q
     where q.delete_after <= statement_timestamp()
       and q.available_at <= statement_timestamp()
       and q.attempt_count < q.max_attempts
       and (
         q.status = 'pending'
         or (q.status = 'processing' and q.lease_expires_at <= statement_timestamp())
       )
     order by q.delete_after, q.created_at, q.id
     limit p_batch
     for update skip locked
  ),
  claimed as (
    update private.temporary_file_cleanup_queue q
       set status = 'processing',
           attempt_count = q.attempt_count + 1,
           lease_token = gen_random_uuid(),
           lease_expires_at = statement_timestamp() + make_interval(secs => p_lease_seconds)
      from picked p
     where q.id = p.id
    returning q.id, q.bucket_id, q.object_path, q.lease_token
  )
  select c.id, c.bucket_id, c.object_path, c.lease_token
    from claimed c
   order by c.id;
end;
$function$;

create or replace function private.finish_temporary_file_cleanup(
  p_cleanup_id uuid,
  p_lease_token uuid,
  p_succeeded boolean,
  p_error_code text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row private.temporary_file_cleanup_queue%rowtype;
  v_delay integer;
begin
  if p_cleanup_id is null or p_lease_token is null or p_succeeded is null then
    raise exception 'invalid_temporary_file_cleanup_result' using errcode = 'check_violation';
  end if;

  if not p_succeeded and coalesce(p_error_code, '') not in ('storage_remove_failed', 'storage_unavailable') then
    raise exception 'invalid_temporary_file_cleanup_error' using errcode = 'check_violation';
  end if;

  select q.* into v_row
    from private.temporary_file_cleanup_queue q
   where q.id = p_cleanup_id
     and q.status = 'processing'
     and q.lease_token = p_lease_token
     and q.lease_expires_at > statement_timestamp()
   for update;

  if not found then
    return 'lease_lost';
  end if;

  if p_succeeded then
    update private.temporary_file_cleanup_queue q
       set status = 'deleted',
           completed_at = statement_timestamp(),
           lease_token = null,
           lease_expires_at = null,
           last_error_code = null
     where q.id = p_cleanup_id;
    return 'deleted';
  end if;

  if v_row.attempt_count < v_row.max_attempts then
    v_delay := least(300, 30 * power(2::numeric, greatest(0, v_row.attempt_count - 1)))::integer;
    update private.temporary_file_cleanup_queue q
       set status = 'pending',
           available_at = statement_timestamp() + make_interval(secs => v_delay),
           lease_token = null,
           lease_expires_at = null,
           last_error_code = p_error_code
     where q.id = p_cleanup_id;
    return 'retry_scheduled';
  end if;

  update private.temporary_file_cleanup_queue q
     set status = 'failed',
         completed_at = statement_timestamp(),
         lease_token = null,
         lease_expires_at = null,
         last_error_code = p_error_code
   where q.id = p_cleanup_id;
  return 'failed';
end;
$function$;

create or replace function public.service_schedule_temporary_file_cleanup(
  p_object_path text,
  p_delete_after timestamptz default statement_timestamp() + interval '24 hours'
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select private.schedule_temporary_file_cleanup(p_object_path, p_delete_after);
$function$;

create or replace function public.service_claim_temporary_file_cleanup(
  p_batch integer default 25,
  p_lease_seconds integer default 90
)
returns table (cleanup_id uuid, bucket_id text, object_path text, lease_token uuid)
language sql
security invoker
set search_path = ''
as $function$
  select * from private.claim_temporary_file_cleanup(p_batch, p_lease_seconds);
$function$;

create or replace function public.service_finish_temporary_file_cleanup(
  p_cleanup_id uuid,
  p_lease_token uuid,
  p_succeeded boolean,
  p_error_code text default null
)
returns text
language sql
security invoker
set search_path = ''
as $function$
  select private.finish_temporary_file_cleanup(p_cleanup_id, p_lease_token, p_succeeded, p_error_code);
$function$;

revoke all on function private.schedule_temporary_file_cleanup(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.claim_temporary_file_cleanup(integer, integer) from public, anon, authenticated, service_role;
revoke all on function private.finish_temporary_file_cleanup(uuid, uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function private.schedule_temporary_file_cleanup(text, timestamptz) to service_role;
grant execute on function private.claim_temporary_file_cleanup(integer, integer) to service_role;
grant execute on function private.finish_temporary_file_cleanup(uuid, uuid, boolean, text) to service_role;

revoke all on function public.service_schedule_temporary_file_cleanup(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.service_claim_temporary_file_cleanup(integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.service_finish_temporary_file_cleanup(uuid, uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.service_schedule_temporary_file_cleanup(text, timestamptz) to service_role;
grant execute on function public.service_claim_temporary_file_cleanup(integer, integer) to service_role;
grant execute on function public.service_finish_temporary_file_cleanup(uuid, uuid, boolean, text) to service_role;

-- No materialized views exist in this project: analytics responses are live
-- aggregates. Refreshing planner statistics keeps their source queries tuned
-- without creating stale dashboard snapshots or duplicating financial data.
create or replace function private.refresh_analytics_planner_statistics()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  execute 'analyze public.profiles';
  execute 'analyze public.user_roles';
  execute 'analyze public.campaigns';
  execute 'analyze public.task_submissions';
  execute 'analyze public.wallet_transactions';
  execute 'analyze public.task_reservations';
  execute 'analyze public.account_reports';
  execute 'analyze public.task_issue_reports';
  execute 'analyze public.support_tickets';
  return 9;
end;
$function$;

create or replace function public.service_refresh_analytics_statistics()
returns integer
language sql
security invoker
set search_path = ''
as $function$
  select private.refresh_analytics_planner_statistics();
$function$;

revoke all on function private.refresh_analytics_planner_statistics() from public, anon, authenticated, service_role;
grant execute on function private.refresh_analytics_planner_statistics() to service_role;
revoke all on function public.service_refresh_analytics_statistics() from public, anon, authenticated, service_role;
grant execute on function public.service_refresh_analytics_statistics() to service_role;

-- These four handlers now have implementations and are enabled together.
update private.background_job_definitions
   set enabled = true,
       batch_size = case job_key
         when 'reservations.expire' then 100
         when 'temporary_files.cleanup' then 10
         when 'reports.triage' then 50
         when 'analytics.refresh' then 9
         else batch_size
       end,
       timeout_seconds = case job_key
         when 'reservations.expire' then 30
         when 'temporary_files.cleanup' then 120
         when 'reports.triage' then 60
         when 'analytics.refresh' then 180
         else timeout_seconds
       end,
       updated_at = statement_timestamp()
 where job_key in (
   'reservations.expire',
   'temporary_files.cleanup',
   'reports.triage',
   'analytics.refresh'
 );

-- One bootstrap run per recurring job. The server handlers enqueue each next
-- slot idempotently after a successful bounded pass.
select * from private.background_job_enqueue(
  'reservations.expire', 'phase16.4-bootstrap:reservations', '{}'::jsonb, statement_timestamp()
);
select * from private.background_job_enqueue(
  'temporary_files.cleanup', 'phase16.4-bootstrap:temporary-files', '{}'::jsonb, statement_timestamp()
);
select * from private.background_job_enqueue(
  'reports.triage', 'phase16.4-bootstrap:reports', '{}'::jsonb, statement_timestamp()
);
select * from private.background_job_enqueue(
  'analytics.refresh', 'phase16.4-bootstrap:analytics', '{}'::jsonb, statement_timestamp()
);

commit;
