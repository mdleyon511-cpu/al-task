-- Phase 15.3: preference-aware transactional email outbox and support events.
begin;

create table private.email_outbox (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','processing','sent','failed','skipped')),
  attempt_count smallint not null default 0 check (attempt_count between 0 and 100),
  last_error_code text check (last_error_code is null or last_error_code ~ '^[a-z_]{3,48}$'),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint email_outbox_finish_state check (
    (status in ('pending','processing') and finished_at is null)
    or (status in ('sent','failed','skipped') and finished_at is not null)
  )
);
create index email_outbox_pending_idx on private.email_outbox (created_at,id) where status='pending';
alter table private.email_outbox enable row level security;
revoke all on table private.email_outbox from public,anon,authenticated,service_role;
grant usage on schema private to service_role;

create or replace function private.email_outbox_claim(p_batch integer default 3)
returns table (
  outbox_id uuid, notification_id uuid, user_id uuid, category text,
  notification_type text, title text, message text, destination text, attempt_count integer
)
language plpgsql security definer set search_path=''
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
comment on function private.email_outbox_claim(integer) is
  'Claims at most three pending email rows using SKIP LOCKED. Private service-role worker only.';

create or replace function private.email_outbox_finish(p_id uuid,p_status text,p_error_code text default null)
returns boolean
language plpgsql security definer set search_path=''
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
comment on function private.email_outbox_finish(uuid,text,text) is
  'Finishes one processing email row with a fixed terminal status and an opaque allow-listed error code.';

revoke all on function private.email_outbox_claim(integer) from public,anon,authenticated,service_role;
revoke all on function private.email_outbox_finish(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function private.email_outbox_claim(integer) to service_role;
grant execute on function private.email_outbox_finish(uuid,text,text) to service_role;

create or replace function public.service_claim_email_outbox(p_batch integer default 3)
returns table (
  outbox_id uuid, notification_id uuid, user_id uuid, category text,
  notification_type text, title text, message text, destination text, attempt_count integer
)
language sql security invoker set search_path=''
as $function$
  select * from private.email_outbox_claim(p_batch);
$function$;

create or replace function public.service_finish_email_outbox(p_id uuid,p_status text,p_error_code text default null)
returns boolean
language sql security invoker set search_path=''
as $function$
  select private.email_outbox_finish(p_id,p_status,p_error_code);
$function$;

revoke all on function public.service_claim_email_outbox(integer) from public,anon,authenticated,service_role;
revoke all on function public.service_finish_email_outbox(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.service_claim_email_outbox(integer) to service_role;
grant execute on function public.service_finish_email_outbox(uuid,text,text) to service_role;
comment on function public.service_claim_email_outbox(integer) is
  'SECURITY INVOKER service-role-only endpoint for a bounded batch of private email outbox rows.';
comment on function public.service_finish_email_outbox(uuid,text,text) is
  'SECURITY INVOKER service-role-only endpoint for finalising one private email outbox row.';

-- The canonical Phase 08 notification writer now enqueues only after a new
-- preference-enabled, idempotent notification has actually been inserted.
create or replace function private.deliver_notification(
  p_user uuid,p_type text,p_title text,p_message text,
  p_entity_type text default null,p_entity_id uuid default null,
  p_key text default null,p_metadata jsonb default '{}'::jsonb,
  p_destination text default null,p_category text default null,p_force boolean default false
)
returns uuid
language plpgsql security definer set search_path=''
as $function$
declare
  v_cat text := coalesce(p_category,private.notification_category_for(p_type,p_entity_type,p_entity_id));
  v_dest text := coalesce(p_destination,private.notification_destination(p_type,p_entity_type,p_entity_id));
  v_id uuid;
begin
  if p_user is null then return null; end if;
  if not exists(select 1 from public.notification_categories c where c.code=v_cat) then
    raise exception 'invalid_notification_category' using errcode='check_violation';
  end if;
  if not p_force and not private.notification_enabled(p_user,v_cat) then return null; end if;

  insert into public.notifications(
    user_id,notification_type,category,title,message,
    related_entity_type,related_entity_id,destination,metadata,idempotency_key
  )
  values(
    p_user,p_type::public.notification_type,v_cat,left(btrim(p_title),200),left(btrim(p_message),2000),
    p_entity_type,p_entity_id,v_dest,coalesce(p_metadata,'{}'::jsonb),p_key
  )
  on conflict(user_id,idempotency_key) where idempotency_key is not null do nothing
  returning id into v_id;

  if v_id is not null then
    insert into private.email_outbox(notification_id) values(v_id)
    on conflict(notification_id) do nothing;
  end if;
  return v_id;
end;
$function$;
comment on function private.deliver_notification(uuid,text,text,text,text,uuid,text,jsonb,text,text,boolean) is
  'Phase 08 canonical preference-aware idempotent notification writer; Phase 15.3 queues each new notification once for transactional email.';

-- Ticket receipt notification. The email does not include the private ticket description.
create or replace function private.notify_support_ticket_created()
returns trigger language plpgsql security definer set search_path=''
as $function$
begin
  begin
    perform private.deliver_notification(
      new.user_id,'support_reply','We received your support ticket',
      'Your support ticket '||new.ticket_code||' has been created. Follow replies and status updates in AL Task.',
      'support_ticket',new.id,'support_ticket_created:'||new.id::text,
      jsonb_build_object('ticket_code',new.ticket_code),null,'support_updates'
    );
  exception when others then
    raise warning 'support ticket notification skipped (%)',sqlstate;
  end;
  return new;
end;
$function$;
create trigger support_ticket_created_notify
after insert on public.support_tickets
for each row execute function private.notify_support_ticket_created();

-- Only public Admin/system changes that need a user response or close the ticket.
-- The open -> in_progress change that accompanies a public Admin reply is omitted:
-- the separate reply notification already covers that event.
create or replace function private.notify_support_ticket_status()
returns trigger language plpgsql security definer set search_path=''
as $function$
declare v_owner uuid; v_code text;
begin
  if new.event_type<>'status_changed' or new.visibility<>'public'
     or new.actor_kind='owner'
     or new.new_value not in ('waiting_for_user','resolved') then
    return new;
  end if;

  select t.user_id,t.ticket_code into v_owner,v_code
    from public.support_tickets t where t.id=new.ticket_id;
  if v_owner is null then return new; end if;

  begin
    perform private.deliver_notification(
      v_owner,'support_reply',
      case new.new_value when 'waiting_for_user' then 'AL Task support needs your reply'
                         else 'Your support ticket was resolved' end,
      'Your support ticket '||v_code||' status changed from '
        ||coalesce(new.old_value,'previous status')||' to '||new.new_value||'.',
      'support_ticket',new.ticket_id,'support_status:'||new.id::text,
      jsonb_build_object('ticket_code',v_code,'status',new.new_value),null,'support_updates'
    );
  exception when others then
    raise warning 'support status notification skipped (%)',sqlstate;
  end;
  return new;
end;
$function$;
create trigger support_ticket_status_notify
after insert on public.support_ticket_events
for each row execute function private.notify_support_ticket_status();

revoke all on function private.notify_support_ticket_created() from public,anon,authenticated,service_role;
revoke all on function private.notify_support_ticket_status() from public,anon,authenticated,service_role;
revoke all on function private.deliver_notification(uuid,text,text,text,text,uuid,text,jsonb,text,text,boolean)
  from public,anon,authenticated,service_role;

commit;
