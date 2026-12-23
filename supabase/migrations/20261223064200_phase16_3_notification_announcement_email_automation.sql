-- Phase 16.3: idempotent notification fan-out, announcement automation and leased email delivery.
begin;

-- The existing private outbox remains the only email queue. These fields add
-- claim fencing and bounded retry without creating a second delivery table.
alter table private.email_outbox
  add column available_at timestamptz not null default statement_timestamp(),
  add column max_attempts smallint not null default 3,
  add column lease_token uuid,
  add column lease_expires_at timestamptz;

update private.email_outbox
   set lease_token = gen_random_uuid(),
       lease_expires_at = coalesce(started_at, created_at) + interval '60 seconds',
       available_at = coalesce(started_at, created_at)
 where status = 'processing';

alter table private.email_outbox
  add constraint email_outbox_max_attempts_check check (max_attempts between 1 and 5),
  add constraint email_outbox_lease_state_check check (
    (status = 'processing' and lease_token is not null and lease_expires_at is not null)
    or
    (status <> 'processing' and lease_token is null and lease_expires_at is null)
  );

create index email_outbox_due_idx
  on private.email_outbox (available_at, created_at, id)
  where status = 'pending';
create index email_outbox_lease_expiry_idx
  on private.email_outbox (lease_expires_at, id)
  where status = 'processing';

-- Only the three implemented handlers are enabled. Cleanup, report triage,
-- reservation expiry and analytics remain disabled for Phase 16.4.
update private.background_job_definitions
   set enabled = true, updated_at = statement_timestamp()
 where job_key in ('notifications.delivery', 'announcements.publish', 'email.outbox');

create or replace function private.email_outbox_claim_v2(
  p_batch integer default 3,
  p_outbox_id uuid default null
)
returns table (
  outbox_id uuid,
  notification_id uuid,
  user_id uuid,
  category text,
  notification_type text,
  title text,
  message text,
  destination text,
  attempt_count integer,
  lease_token uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_batch integer := least(greatest(coalesce(p_batch, 3), 1), 3);
  v_claim record;
begin
  update private.email_outbox e
     set status = 'skipped',
         finished_at = clock_timestamp(),
         last_error_code = 'preference_disabled',
         lease_token = null,
         lease_expires_at = null
    from public.notifications n
   where n.id = e.notification_id
     and (p_outbox_id is null or e.id = p_outbox_id)
     and (
       e.status = 'pending'
       or (e.status = 'processing' and e.lease_expires_at <= clock_timestamp())
     )
     and not private.notification_enabled(n.user_id, n.category);

  update private.email_outbox e
     set status = 'failed',
         finished_at = clock_timestamp(),
         last_error_code = 'email_lease_exhausted',
         lease_token = null,
         lease_expires_at = null
   where (p_outbox_id is null or e.id = p_outbox_id)
     and e.status = 'processing'
     and e.lease_expires_at <= clock_timestamp()
     and e.attempt_count >= e.max_attempts;

  if p_outbox_id is not null then
    perform private.background_job_enqueue(
      'email.outbox',
      'email-lease:' || e.id::text || ':' || e.attempt_count::text,
      jsonb_build_object('outbox_id', e.id),
      e.lease_expires_at
    )
    from private.email_outbox e
    where e.id = p_outbox_id
      and e.status = 'processing'
      and e.lease_expires_at > clock_timestamp()
      and e.attempt_count < e.max_attempts;
  end if;

  for v_claim in
    with picked as (
      select e.id
        from private.email_outbox e
       where (p_outbox_id is null or e.id = p_outbox_id)
         and e.attempt_count < e.max_attempts
         and (
           (e.status = 'pending' and e.available_at <= clock_timestamp())
           or
           (e.status = 'processing' and e.lease_expires_at <= clock_timestamp())
         )
       order by e.available_at, e.created_at, e.id
       for update skip locked
       limit v_batch
    ),
    claimed as (
      update private.email_outbox e
         set status = 'processing',
             attempt_count = e.attempt_count + 1,
             started_at = clock_timestamp(),
             finished_at = null,
             last_error_code = null,
             lease_token = gen_random_uuid(),
             lease_expires_at = clock_timestamp() + interval '60 seconds'
        from picked p
       where e.id = p.id
       returning e.id as claimed_id, e.notification_id,
                 e.attempt_count, e.lease_token, e.lease_expires_at
    )
    select c.claimed_id, c.notification_id, n.user_id, n.category,
           n.notification_type::text as notification_type,
           n.title, n.message, n.destination,
           c.attempt_count::integer as attempt_count,
           c.lease_token, c.lease_expires_at
      from claimed c
      join public.notifications n on n.id = c.notification_id
     order by c.claimed_id
  loop
    -- A durable delayed recovery run is created atomically with every claim.
    -- If the SMTP process or serverless request disappears before finishing,
    -- this run can reclaim the outbox row after the fencing lease expires.
    perform private.background_job_enqueue(
      'email.outbox',
      'email-lease:' || v_claim.claimed_id::text || ':' || v_claim.attempt_count::text,
      jsonb_build_object('outbox_id', v_claim.claimed_id),
      v_claim.lease_expires_at
    );

    outbox_id := v_claim.claimed_id;
    notification_id := v_claim.notification_id;
    user_id := v_claim.user_id;
    category := v_claim.category;
    notification_type := v_claim.notification_type;
    title := v_claim.title;
    message := v_claim.message;
    destination := v_claim.destination;
    attempt_count := v_claim.attempt_count;
    lease_token := v_claim.lease_token;
    return next;
  end loop;
end;
$function$;

comment on function private.email_outbox_claim_v2(integer, uuid) is
  'Claims a bounded email outbox batch with a per-claim fencing token, preference recheck and stale-lease recovery.';

create or replace function private.email_outbox_claim(p_batch integer default 3)
returns table (
  outbox_id uuid,
  notification_id uuid,
  user_id uuid,
  category text,
  notification_type text,
  title text,
  message text,
  destination text,
  attempt_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  return query
  select c.outbox_id, c.notification_id, c.user_id, c.category,
         c.notification_type, c.title, c.message, c.destination, c.attempt_count
    from private.email_outbox_claim_v2(p_batch, null::uuid) c;
end;
$function$;

create or replace function private.email_outbox_finish_v2(
  p_id uuid,
  p_lease_token uuid,
  p_status text,
  p_error_code text default null,
  p_retryable boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row private.email_outbox%rowtype;
  v_next timestamptz;
  v_delay integer;
begin
  if p_id is null
     or p_lease_token is null
     or p_status is null
     or p_status not in ('sent', 'failed', 'skipped') then
    raise exception 'invalid_email_outbox_result' using errcode = 'check_violation';
  end if;

  if p_status = 'failed' and coalesce(p_error_code, '') !~ '^[a-z_]{3,48}$' then
    raise exception 'invalid_email_error_code' using errcode = 'check_violation';
  end if;

  if p_retryable and (
    p_status <> 'failed'
    or p_error_code not in ('smtp_timeout', 'smtp_connection_failed', 'provider_error', 'recipient_lookup_failed')
  ) then
    raise exception 'invalid_email_retry_policy' using errcode = 'check_violation';
  end if;

  select e.* into v_row
    from private.email_outbox e
   where e.id = p_id
     and e.status = 'processing'
     and e.lease_token = p_lease_token
     and e.lease_expires_at > clock_timestamp()
   for update;

  if not found then
    return 'lease_lost';
  end if;

  if p_status = 'failed' and p_retryable and v_row.attempt_count < v_row.max_attempts then
    v_delay := least(300, 15 * power(2::numeric, greatest(0, v_row.attempt_count - 1)))::integer;
    v_next := clock_timestamp() + make_interval(secs => v_delay);

    update private.email_outbox e
       set status = 'pending',
           available_at = v_next,
           last_error_code = p_error_code,
           lease_token = null,
           lease_expires_at = null,
           finished_at = null
     where e.id = p_id;

    perform private.background_job_enqueue(
      'email.outbox',
      'email-retry:' || p_id::text || ':' || v_row.attempt_count::text,
      jsonb_build_object('outbox_id', p_id),
      v_next
    );
    return 'retry_scheduled';
  end if;

  update private.email_outbox e
     set status = p_status,
         last_error_code = case when p_status = 'failed' then p_error_code else null end,
         finished_at = clock_timestamp(),
         lease_token = null,
         lease_expires_at = null
   where e.id = p_id;

  return p_status;
end;
$function$;

create or replace function private.email_outbox_finish(p_id uuid, p_status text, p_error_code text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_token uuid;
  v_outcome text;
  v_retryable boolean;
begin
  select e.lease_token into v_token
    from private.email_outbox e
   where e.id = p_id and e.status = 'processing';

  if v_token is null then
    return false;
  end if;

  v_retryable := p_status = 'failed'
    and p_error_code in ('smtp_timeout', 'smtp_connection_failed', 'provider_error', 'recipient_lookup_failed');

  v_outcome := private.email_outbox_finish_v2(p_id, v_token, p_status, p_error_code, v_retryable);
  return v_outcome in ('sent', 'failed', 'skipped', 'retry_scheduled');
end;
$function$;

create or replace function public.service_claim_email_outbox_v2(
  p_batch integer default 3,
  p_outbox_id uuid default null
)
returns table (
  outbox_id uuid,
  notification_id uuid,
  user_id uuid,
  category text,
  notification_type text,
  title text,
  message text,
  destination text,
  attempt_count integer,
  lease_token uuid
)
language sql
security invoker
set search_path = ''
as $function$
  select * from private.email_outbox_claim_v2(p_batch, p_outbox_id);
$function$;

create or replace function public.service_finish_email_outbox_v2(
  p_id uuid,
  p_lease_token uuid,
  p_status text,
  p_error_code text default null,
  p_retryable boolean default false
)
returns text
language sql
security invoker
set search_path = ''
as $function$
  select private.email_outbox_finish_v2(p_id, p_lease_token, p_status, p_error_code, p_retryable);
$function$;

create or replace function private.notification_delivery_process(p_notification_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_notification public.notifications%rowtype;
  v_outbox private.email_outbox%rowtype;
  v_available timestamptz;
begin
  if p_notification_id is null then
    raise exception 'invalid_notification_delivery_id' using errcode = 'check_violation';
  end if;

  select n.* into v_notification
    from public.notifications n
   where n.id = p_notification_id;

  if not found then
    return jsonb_build_object('state', 'not_found');
  end if;

  if not private.notification_enabled(v_notification.user_id, v_notification.category) then
    update private.email_outbox e
       set status = 'skipped',
           finished_at = clock_timestamp(),
           last_error_code = 'preference_disabled',
           lease_token = null,
           lease_expires_at = null
     where e.notification_id = p_notification_id
       and e.status = 'pending';
    return jsonb_build_object('state', 'skipped_preference');
  end if;

  insert into private.email_outbox(notification_id)
  values (p_notification_id)
  on conflict (notification_id) do nothing;

  select e.* into v_outbox
    from private.email_outbox e
   where e.notification_id = p_notification_id;

  if not found then
    raise exception 'notification_email_outbox_unavailable' using errcode = 'data_exception';
  end if;

  if v_outbox.status = 'pending' then
    v_available := greatest(v_outbox.available_at, statement_timestamp());
    perform private.background_job_enqueue(
      'email.outbox',
      'email:' || v_outbox.id::text,
      jsonb_build_object('outbox_id', v_outbox.id),
      v_available
    );
  elsif v_outbox.status = 'processing' and v_outbox.lease_expires_at is not null then
    perform private.background_job_enqueue(
      'email.outbox',
      'email-lease:' || v_outbox.id::text || ':' || v_outbox.attempt_count::text,
      jsonb_build_object('outbox_id', v_outbox.id),
      greatest(v_outbox.lease_expires_at, statement_timestamp())
    );
  end if;

  return jsonb_build_object('state', v_outbox.status, 'outbox_id', v_outbox.id);
end;
$function$;

create or replace function public.service_process_notification_delivery(p_notification_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select private.notification_delivery_process(p_notification_id);
$function$;

create or replace function private.announcement_publish_job(
  p_announcement_id uuid,
  p_job_run_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_announcement public.announcements%rowtype;
  v_result jsonb := '{}'::jsonb;
  v_status text;
  v_scheduled timestamptz;
  v_expires timestamptz;
  v_next timestamptz;
  v_next_key text;
begin
  if p_announcement_id is null or p_job_run_id is null then
    raise exception 'invalid_announcement_job_request' using errcode = 'check_violation';
  end if;

  select a.* into v_announcement
    from public.announcements a
   where a.id = p_announcement_id
   for update;

  if not found then
    return jsonb_build_object('state', 'not_found');
  end if;

  if v_announcement.status not in ('scheduled', 'publishing', 'published') then
    return jsonb_build_object('state', 'already_terminal', 'status', v_announcement.status);
  end if;

  if v_announcement.status = 'published' then
    if v_announcement.expires_at is null then
      return jsonb_build_object('state', 'already_published');
    end if;

    if v_announcement.expires_at > clock_timestamp() then
      v_next := least(v_announcement.expires_at, statement_timestamp() + interval '29 days 23 hours');
      v_next_key := 'announcement-expire-wait:' || p_announcement_id::text || ':' || p_job_run_id::text;
      perform private.background_job_enqueue(
        'announcements.publish', v_next_key,
        jsonb_build_object('announcement_id', p_announcement_id), v_next
      );
      return jsonb_build_object('state', 'waiting_expiry', 'available_at', v_next);
    end if;

    update public.announcement_deliveries d
       set state = 'skipped_expired', updated_at = clock_timestamp()
     where d.announcement_id = p_announcement_id and d.state = 'pending';
    update public.announcements a
       set status = 'expired', expired_at = clock_timestamp()
     where a.id = p_announcement_id and a.status = 'published';
    perform private.announcement_log(
      p_announcement_id, null, 'expired_automatically', 'published', 'expired',
      private.announcement_counts(p_announcement_id)
    );
    return jsonb_build_object('state', 'expired');
  end if;

  if v_announcement.status = 'scheduled'
     and v_announcement.scheduled_for is not null
     and v_announcement.scheduled_for > clock_timestamp() then
    v_next := least(v_announcement.scheduled_for, statement_timestamp() + interval '29 days 23 hours');
    v_next_key := 'announcement-wait:' || p_announcement_id::text || ':' || p_job_run_id::text;
    perform private.background_job_enqueue(
      'announcements.publish', v_next_key,
      jsonb_build_object('announcement_id', p_announcement_id), v_next
    );
    return jsonb_build_object('state', 'waiting', 'available_at', v_next);
  end if;

  if v_announcement.status = 'scheduled' then
    perform private.announcement_begin_publish(
      p_announcement_id, null, 'published_by_background_job'
    );
  end if;

  v_result := private.announcement_process_batch(p_announcement_id, 200);

  select a.status, a.scheduled_for, a.expires_at
    into v_status, v_scheduled, v_expires
    from public.announcements a
   where a.id = p_announcement_id;

  if v_status = 'publishing' then
    v_next := statement_timestamp() + interval '5 seconds';
    v_next_key := 'announcement-more:' || p_announcement_id::text || ':' || p_job_run_id::text;
  elsif v_status = 'scheduled' and v_scheduled is not null and v_scheduled > clock_timestamp() then
    v_next := least(v_scheduled, statement_timestamp() + interval '29 days 23 hours');
    v_next_key := 'announcement-wait:' || p_announcement_id::text || ':' || p_job_run_id::text;
  elsif v_status = 'published' and v_expires is not null then
    v_next := greatest(
      statement_timestamp(),
      least(v_expires, statement_timestamp() + interval '29 days 23 hours')
    );
    v_next_key := 'announcement-expire:' || p_announcement_id::text || ':'
      || floor(extract(epoch from v_expires))::bigint::text;
  else
    return coalesce(v_result, '{}'::jsonb) || jsonb_build_object('status', v_status);
  end if;

  perform private.background_job_enqueue(
    'announcements.publish', v_next_key,
    jsonb_build_object('announcement_id', p_announcement_id), v_next
  );

  return coalesce(v_result, '{}'::jsonb)
    || jsonb_build_object('status', v_status, 'continuation_enqueued', true);
end;
$function$;

create or replace function public.service_process_announcement_job(
  p_announcement_id uuid,
  p_job_run_id uuid
)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select private.announcement_publish_job(p_announcement_id, p_job_run_id);
$function$;

create or replace function private.queue_notification_delivery_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  begin
    perform private.background_job_enqueue(
      'notifications.delivery',
      'notification:' || new.id::text,
      jsonb_build_object('notification_id', new.id),
      statement_timestamp()
    );
  exception when others then
    raise warning 'notification dispatch enqueue skipped (%)', sqlstate;
  end;
  return new;
end;
$function$;

drop trigger if exists notifications_background_delivery_job on public.notifications;
create trigger notifications_background_delivery_job
after insert on public.notifications
for each row execute function private.queue_notification_delivery_job();

create or replace function private.queue_announcement_publish_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_available timestamptz;
  v_key text;
begin
  if new.status = 'scheduled' and new.scheduled_for is not null then
    v_available := greatest(
      statement_timestamp(),
      least(new.scheduled_for, statement_timestamp() + interval '29 days 23 hours')
    );
    v_key := 'announcement:' || new.id::text || ':'
      || floor(extract(epoch from new.scheduled_for))::bigint::text || ':'
      || new.revision::text;
  elsif new.status = 'published' and new.expires_at is not null then
    v_available := greatest(
      statement_timestamp(),
      least(new.expires_at, statement_timestamp() + interval '29 days 23 hours')
    );
    v_key := 'announcement-expire:' || new.id::text || ':'
      || floor(extract(epoch from new.expires_at))::bigint::text;
  else
    return new;
  end if;

  begin
    perform private.background_job_enqueue(
      'announcements.publish', v_key,
      jsonb_build_object('announcement_id', new.id),
      v_available
    );
  exception when others then
    raise warning 'announcement dispatch enqueue skipped (%)', sqlstate;
  end;

  return new;
end;
$function$;

drop trigger if exists announcements_background_publish_job on public.announcements;
create trigger announcements_background_publish_job
after insert or update on public.announcements
for each row execute function private.queue_announcement_publish_job();

revoke all on function private.email_outbox_claim_v2(integer, uuid) from public, anon, authenticated, service_role;
revoke all on function private.email_outbox_finish_v2(uuid, uuid, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.notification_delivery_process(uuid) from public, anon, authenticated, service_role;
revoke all on function private.announcement_publish_job(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.queue_notification_delivery_job() from public, anon, authenticated, service_role;
revoke all on function private.queue_announcement_publish_job() from public, anon, authenticated, service_role;

grant execute on function private.email_outbox_claim_v2(integer, uuid) to service_role;
grant execute on function private.email_outbox_finish_v2(uuid, uuid, text, text, boolean) to service_role;
grant execute on function private.notification_delivery_process(uuid) to service_role;
grant execute on function private.announcement_publish_job(uuid, uuid) to service_role;

revoke all on function public.service_claim_email_outbox_v2(integer, uuid) from public, anon, authenticated, service_role;
revoke all on function public.service_finish_email_outbox_v2(uuid, uuid, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.service_process_notification_delivery(uuid) from public, anon, authenticated, service_role;
revoke all on function public.service_process_announcement_job(uuid, uuid) from public, anon, authenticated, service_role;

grant execute on function public.service_claim_email_outbox_v2(integer, uuid) to service_role;
grant execute on function public.service_finish_email_outbox_v2(uuid, uuid, text, text, boolean) to service_role;
grant execute on function public.service_process_notification_delivery(uuid) to service_role;
grant execute on function public.service_process_announcement_job(uuid, uuid) to service_role;

do $backfill$
declare
  e record;
  a record;
  v_available timestamptz;
  v_key text;
begin
  for e in
    select x.id, x.available_at
      from private.email_outbox x
     where x.status = 'pending'
     order by x.available_at, x.id
  loop
    perform private.background_job_enqueue(
      'email.outbox',
      'email:' || e.id::text,
      jsonb_build_object('outbox_id', e.id),
      greatest(e.available_at, statement_timestamp())
    );
  end loop;

  for e in
    select x.id, x.lease_expires_at, x.attempt_count
      from private.email_outbox x
     where x.status = 'processing'
       and x.attempt_count < x.max_attempts
     order by x.lease_expires_at, x.id
  loop
    perform private.background_job_enqueue(
      'email.outbox',
      'email-lease:' || e.id::text || ':' || e.attempt_count::text,
      jsonb_build_object('outbox_id', e.id),
      greatest(e.lease_expires_at, statement_timestamp())
    );
  end loop;


  for a in
    select x.id, x.status, x.scheduled_for, x.expires_at, x.revision
      from public.announcements x
     where x.status in ('scheduled','publishing')
        or (x.status = 'published' and x.expires_at is not null)
     order by coalesce(x.scheduled_for, x.published_at, x.created_at), x.id
  loop
    if a.status = 'scheduled' and a.scheduled_for is not null then
      v_available := greatest(
        statement_timestamp(),
        least(a.scheduled_for, statement_timestamp() + interval '29 days 23 hours')
      );
      v_key := 'announcement:' || a.id::text || ':'
        || floor(extract(epoch from a.scheduled_for))::bigint::text || ':'
        || a.revision::text;
    elsif a.status = 'publishing' then
      v_available := statement_timestamp();
      v_key := 'announcement-resume:' || a.id::text || ':' || a.revision::text;
    elsif a.status = 'published' and a.expires_at is not null then
      v_available := greatest(
        statement_timestamp(),
        least(a.expires_at, statement_timestamp() + interval '29 days 23 hours')
      );
      v_key := 'announcement-expire:' || a.id::text || ':'
        || floor(extract(epoch from a.expires_at))::bigint::text;
    else
      continue;
    end if;

    perform private.background_job_enqueue(
      'announcements.publish', v_key,
      jsonb_build_object('announcement_id', a.id),
      v_available
    );
  end loop;
end;
$backfill$;

commit;
