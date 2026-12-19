-- Phase 10: allow a restricted or suspended owner to open and continue a Support review request.
-- This is deliberately narrow: it does not relax support access for other tickets or expose table writes.
-- The owner must be authenticated, own a Worker/Advertiser mode, and have a non-active account_status.
-- Support still handles the ticket in the existing Admin Helpdesk; no account action is taken automatically.

create or replace function public.trust_create_support_review_ticket(
  p_ticket_id uuid,
  p_create_key text,
  p_panel_role public.app_role,
  p_subject text,
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := private.require_user();
  v_status public.account_status;
  v_number bigint;
  v_existing_id uuid;
  v_existing_number bigint;
  v_subject text := 'Account review request: ' || btrim(coalesce(p_subject, ''));
begin
  if p_ticket_id is null or coalesce(p_create_key, '') !~ '^[A-Za-z0-9_-]{16,64}$' then
    raise exception 'invalid_request' using errcode = 'check_violation';
  end if;
  if char_length(btrim(coalesce(p_subject, ''))) not between 5 and 120
     or char_length(btrim(coalesce(p_description, ''))) not between 20 and 3000 then
    raise exception 'review_request_details_invalid' using errcode = 'check_violation';
  end if;
  if p_panel_role is null or p_panel_role not in ('worker'::public.app_role, 'advertiser'::public.app_role) then
    raise exception 'invalid_panel_role' using errcode = 'check_violation';
  end if;

  select p.account_status into v_status
    from public.profiles p where p.id = v_uid for update;
  if not found then
    raise exception 'profile_not_found' using errcode = 'no_data_found';
  end if;
  if v_status not in ('restricted'::public.account_status, 'suspended'::public.account_status) then
    raise exception 'review_support_only_for_restricted_accounts' using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.user_roles ur
     where ur.user_id = v_uid and ur.role = p_panel_role
  ) then
    raise exception 'invalid_panel_role' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('trust_support_review:' || v_uid::text, 0));
  select t.id, t.ticket_number into v_existing_id, v_existing_number
    from public.support_tickets t
   where t.user_id = v_uid and t.create_key = p_create_key;
  if v_existing_id is not null then
    return jsonb_build_object('ticket_id', v_existing_id, 'ticket_number', v_existing_number, 'duplicate', true);
  end if;
  if (select count(*) from public.support_tickets t
       where t.user_id = v_uid and t.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;

  insert into public.support_tickets (
    id, user_id, panel_role, subject, category, description, create_key
  ) values (
    p_ticket_id, v_uid, p_panel_role, v_subject, 'account_verification', btrim(p_description), p_create_key
  ) returning ticket_number into v_number;

  perform private.support_log_event(
    p_ticket_id, 'created', 'owner', 'public', null, 'open', null,
    jsonb_build_object('category', 'account_verification', 'panel_role', p_panel_role::text, 'source', 'phase10_trust_review')
  );
  return jsonb_build_object('ticket_id', p_ticket_id, 'ticket_number', v_number, 'duplicate', false);
end;
$function$;

create or replace function public.trust_support_review_ticket(p_ticket_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := private.require_user();
  v_ticket public.support_tickets%rowtype;
begin
  select t.* into v_ticket
    from public.support_tickets t
   where t.id = p_ticket_id
     and t.user_id = v_uid
     and t.category = 'account_verification'
     and t.subject like 'Account review request:%';
  if not found then
    raise exception 'support_review_ticket_not_found' using errcode = 'no_data_found';
  end if;

  return jsonb_build_object(
    'ticket', jsonb_build_object(
      'id', v_ticket.id,
      'ticket_number', v_ticket.ticket_number,
      'subject', v_ticket.subject,
      'description', v_ticket.description,
      'status', v_ticket.status::text,
      'panel_role', v_ticket.panel_role::text,
      'created_at', v_ticket.created_at,
      'updated_at', v_ticket.updated_at
    ),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'sender', m.sender_type::text, 'mine', m.sender_id = v_uid,
        'body', m.body, 'created_at', m.created_at
      ) order by m.created_at, m.id)
      from public.support_messages m where m.ticket_id = v_ticket.id
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event_type', e.event_type, 'actor_kind', e.actor_kind,
        'old_value', e.old_value, 'new_value', e.new_value, 'created_at', e.created_at
      ) order by e.created_at, e.id)
      from public.support_ticket_events e
      where e.ticket_id = v_ticket.id and e.visibility = 'public'
        and e.event_type <> 'attachment_added'
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.trust_support_review_reply(
  p_ticket_id uuid,
  p_idem_key text,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := private.require_user();
  v_ticket public.support_tickets%rowtype;
  v_message_id uuid;
begin
  if coalesce(p_idem_key, '') !~ '^[A-Za-z0-9_-]{16,64}$' then
    raise exception 'invalid_request' using errcode = 'check_violation';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then
    raise exception 'invalid_message' using errcode = 'check_violation';
  end if;

  select t.* into v_ticket
    from public.support_tickets t
   where t.id = p_ticket_id
     and t.user_id = v_uid
     and t.category = 'account_verification'
     and t.subject like 'Account review request:%'
   for update;
  if not found then
    raise exception 'support_review_ticket_not_found' using errcode = 'no_data_found';
  end if;

  select m.id into v_message_id
    from public.support_messages m
   where m.ticket_id = v_ticket.id and m.sender_id = v_uid and m.idempotency_key = p_idem_key;
  if v_message_id is not null then
    return jsonb_build_object('message_id', v_message_id, 'duplicate', true, 'status', v_ticket.status::text);
  end if;
  if v_ticket.status::text in ('closed', 'resolved') then
    raise exception 'ticket_not_replyable' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.support_messages m
       where m.sender_id = v_uid and m.sender_type = 'user'
         and m.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;

  insert into public.support_messages (ticket_id, sender_id, sender_type, body, idempotency_key)
  values (v_ticket.id, v_uid, 'user', btrim(p_body), p_idem_key)
  returning id into v_message_id;

  perform private.support_log_event(v_ticket.id, 'user_reply', 'owner', 'public', null, null, v_message_id,
    jsonb_build_object('source', 'phase10_trust_review'));

  if v_ticket.status::text = 'waiting_for_user' then
    perform set_config('al.support_op', 'user_reply', true);
    update public.support_tickets set status = 'in_progress' where id = v_ticket.id;
    perform set_config('al.support_op', '', true);
    perform private.support_log_event(v_ticket.id, 'status_changed', 'system', 'public',
      'waiting_for_user', 'in_progress', null, jsonb_build_object('reason', 'user_reply'));
  end if;

  return jsonb_build_object(
    'message_id', v_message_id,
    'duplicate', false,
    'status', (select t.status::text from public.support_tickets t where t.id = v_ticket.id)
  );
end;
$function$;

revoke all on function public.trust_create_support_review_ticket(uuid, text, public.app_role, text, text) from public, anon, authenticated, service_role;
revoke all on function public.trust_support_review_ticket(uuid) from public, anon, authenticated, service_role;
revoke all on function public.trust_support_review_reply(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.trust_create_support_review_ticket(uuid, text, public.app_role, text, text) to authenticated;
grant execute on function public.trust_support_review_ticket(uuid) to authenticated;
grant execute on function public.trust_support_review_reply(uuid, text, text) to authenticated;

comment on function public.trust_create_support_review_ticket(uuid, text, public.app_role, text, text)
  is 'Phase 10: restricted/suspended account owners can create a narrowly scoped account-review Support ticket. No account state changes.';
comment on function public.trust_support_review_ticket(uuid)
  is 'Phase 10: returns only the caller-owned restricted-account review ticket and its public conversation.';
comment on function public.trust_support_review_reply(uuid, text, text)
  is 'Phase 10: lets the owner of a restricted-account review ticket reply without unlocking other account features.';
