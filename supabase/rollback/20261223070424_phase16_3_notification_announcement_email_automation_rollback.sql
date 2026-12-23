-- Phase 16.3 guarded rollback. This refuses to remove data after a job has been used.
begin;

do $guard$
begin
  if exists (
    select 1 from private.background_job_runs r
     where r.job_key in ('notifications.delivery','announcements.publish','email.outbox')
  ) then
    raise exception 'phase16_3_rollback_blocked_job_history_exists';
  end if;

  if exists (
    select 1 from private.email_outbox e
     where e.lease_token is not null
        or e.lease_expires_at is not null
        or e.available_at > clock_timestamp()
  ) then
    raise exception 'phase16_3_rollback_blocked_email_lease_or_retry_exists';
  end if;
end;
$guard$;

drop trigger if exists notifications_background_delivery_job on public.notifications;
drop trigger if exists announcements_background_publish_job on public.announcements;

update private.background_job_definitions
   set enabled = false, updated_at = statement_timestamp()
 where job_key in ('notifications.delivery','announcements.publish','email.outbox');

drop function if exists public.service_process_announcement_job(uuid,uuid);
drop function if exists public.service_process_notification_delivery(uuid);
drop function if exists public.service_finish_email_outbox_v2(uuid,uuid,text,text,boolean);
drop function if exists public.service_claim_email_outbox_v2(integer,uuid);

drop function if exists private.queue_announcement_publish_job();
drop function if exists private.queue_notification_delivery_job();
drop function if exists private.announcement_publish_job(uuid,uuid);
drop function if exists private.notification_delivery_process(uuid);
drop function if exists private.email_outbox_finish_v2(uuid,uuid,text,text,boolean);
drop function if exists private.email_outbox_claim_v2(integer,uuid);

-- Restore the exact Phase 15.3 claim function and terminal finish behavior.
create or replace function private.email_outbox_claim(p_batch integer default 3)
returns table (
  outbox_id uuid, notification_id uuid, user_id uuid, category text,
  notification_type text, title text, message text, destination text, attempt_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare v_batch integer := least(greatest(coalesce(p_batch,3),1),3);
begin
  return query
  with picked as (
    select e.id from private.email_outbox e
    where e.status='pending'
    order by e.created_at,e.id
    for update skip locked
    limit v_batch
  ),
  claimed as (
    update private.email_outbox e
       set status='processing', attempt_count=e.attempt_count+1,
           started_at=statement_timestamp(), last_error_code=null
      from picked p where e.id=p.id
      returning e.id,e.notification_id,e.attempt_count
  )
  select c.id,n.id,n.user_id,n.category,n.notification_type::text,
         n.title,n.message,n.destination,c.attempt_count::integer
    from claimed c join public.notifications n on n.id=c.notification_id
   order by n.created_at,n.id;
end;
$function$;

create or replace function private.email_outbox_finish(p_id uuid,p_status text,p_error_code text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare v_rows integer;
begin
  if p_id is null or p_status is null or p_status not in ('sent','failed','skipped') then
    raise exception 'invalid_email_outbox_result' using errcode='check_violation';
  end if;
  if p_status='failed' and coalesce(p_error_code,'') !~ '^[a-z_]{3,48}$' then
    raise exception 'invalid_email_error_code' using errcode='check_violation';
  end if;
  update private.email_outbox
     set status=p_status,
         last_error_code=case when p_status='failed' then p_error_code else null end,
         finished_at=statement_timestamp()
   where id=p_id and status='processing';
  get diagnostics v_rows=row_count;
  return v_rows=1;
end;
$function$;

drop index if exists private.email_outbox_lease_expiry_idx;
drop index if exists private.email_outbox_due_idx;
alter table private.email_outbox
  drop constraint if exists email_outbox_lease_state_check,
  drop constraint if exists email_outbox_max_attempts_check,
  drop column if exists lease_expires_at,
  drop column if exists lease_token,
  drop column if exists max_attempts,
  drop column if exists available_at;

commit;
