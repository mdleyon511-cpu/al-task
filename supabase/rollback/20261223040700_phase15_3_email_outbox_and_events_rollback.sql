-- Phase 15.3 rollback: remove only Phase 15.3 outbox objects.
-- The additive campaign_status enum label is intentionally retained.
begin;
drop trigger if exists support_ticket_created_notify on public.support_tickets;
drop trigger if exists support_ticket_status_notify on public.support_ticket_events;
drop function if exists private.notify_support_ticket_created();
drop function if exists private.notify_support_ticket_status();
drop function if exists public.service_claim_email_outbox(integer);
drop function if exists public.service_finish_email_outbox(uuid,text,text);
drop function if exists private.email_outbox_claim(integer);
drop function if exists private.email_outbox_finish(uuid,text,text);

create or replace function private.deliver_notification(
 p_user uuid,p_type text,p_title text,p_message text,
 p_entity_type text default null,p_entity_id uuid default null,
 p_key text default null,p_metadata jsonb default '{}'::jsonb,
 p_destination text default null,p_category text default null,p_force boolean default false
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
 v_cat text:=coalesce(p_category,private.notification_category_for(p_type,p_entity_type,p_entity_id));
 v_dest text:=coalesce(p_destination,private.notification_destination(p_type,p_entity_type,p_entity_id));
 v_id uuid;
begin
 if p_user is null then return null; end if;
 if not exists(select 1 from public.notification_categories c where c.code=v_cat) then
  raise exception 'invalid_notification_category' using errcode='check_violation';
 end if;
 if not p_force and not private.notification_enabled(p_user,v_cat) then return null; end if;
 insert into public.notifications(user_id,notification_type,category,title,message,related_entity_type,related_entity_id,destination,metadata,idempotency_key)
 values(p_user,p_type::public.notification_type,v_cat,left(btrim(p_title),200),left(btrim(p_message),2000),p_entity_type,p_entity_id,v_dest,coalesce(p_metadata,'{}'::jsonb),p_key)
 on conflict(user_id,idempotency_key) where idempotency_key is not null do nothing
 returning id into v_id;
 return v_id;
end;
$function$;
comment on function private.deliver_notification(uuid,text,text,text,text,uuid,text,jsonb,text,text,boolean) is
 'Phase 08 canonical preference-aware idempotent notification writer.';
drop table if exists private.email_outbox;
commit;
