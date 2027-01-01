-- Staging-only dashboard account-history compatibility.
-- Isolated read-only history section of canonical Phase 05; no status-management RPCs.

begin;

create table if not exists public.network_account_events (
  id uuid primary key default gen_random_uuid(),
  user_network_account_id uuid not null references public.user_network_accounts (id) on delete restrict,
  user_id uuid not null references public.profiles (id) on delete restrict,
  network_id uuid not null references public.networks (id) on delete restrict,
  action text not null,
  previous_status public.network_account_status,
  new_status public.network_account_status not null,
  actor_type text not null,
  actor_id uuid references public.profiles (id) on delete restrict,
  replaces_account_id uuid references public.user_network_accounts (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint nae2_action_valid check (action in ('submitted', 'status_changed', 'verified', 'rejected', 'unlinked')),
  constraint nae2_actor_valid check (actor_type in ('worker', 'admin', 'system'))
);

create index if not exists nae2_account_idx on public.network_account_events (user_network_account_id, created_at);
create index if not exists nae2_user_idx on public.network_account_events (user_id, created_at desc);
create index if not exists nae2_network_idx on public.network_account_events (network_id);
create index if not exists nae2_actor_idx on public.network_account_events (actor_id) where actor_id is not null;
create index if not exists nae2_replaces_idx on public.network_account_events (replaces_account_id) where replaces_account_id is not null;

drop trigger if exists nae2_append_only on public.network_account_events;
drop trigger if exists nae2_no_truncate on public.network_account_events;
create trigger nae2_append_only before update or delete on public.network_account_events
  for each row execute function private.prevent_mutation();
create trigger nae2_no_truncate before truncate on public.network_account_events
  for each statement execute function private.prevent_mutation();

create or replace function private.record_network_account_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_type text;
  v_prev uuid;
  v_action text;
begin
  v_type := case when v_uid is null then 'system' when v_uid = new.user_id then 'worker' else 'admin' end;
  if tg_op = 'INSERT' then
    select a.id into v_prev from public.user_network_accounts a
     where a.user_id = new.user_id and a.network_id = new.network_id and a.id <> new.id
       and a.status in ('rejected', 'unlinked')
     order by a.created_at desc limit 1;
    insert into public.network_account_events (
      user_network_account_id, user_id, network_id, action, previous_status,
      new_status, actor_type, actor_id, replaces_account_id
    ) values (new.id, new.user_id, new.network_id, 'submitted', null, new.status, v_type, v_uid, v_prev);
  elsif new.status is distinct from old.status then
    v_action := case new.status when 'verified' then 'verified' when 'rejected' then 'rejected'
                                 when 'unlinked' then 'unlinked' else 'status_changed' end;
    insert into public.network_account_events (
      user_network_account_id, user_id, network_id, action, previous_status,
      new_status, actor_type, actor_id
    ) values (new.id, new.user_id, new.network_id, v_action, old.status, new.status, v_type, v_uid);
  end if;
  return null;
end;
$function$;

drop trigger if exists una_record_event_ins on public.user_network_accounts;
drop trigger if exists una_record_event_upd on public.user_network_accounts;
create trigger una_record_event_ins after insert on public.user_network_accounts
  for each row execute function private.record_network_account_event();
create trigger una_record_event_upd after update of status on public.user_network_accounts
  for each row execute function private.record_network_account_event();

insert into public.network_account_events (
  user_network_account_id, user_id, network_id, action, previous_status, new_status, actor_type, created_at
)
select a.id, a.user_id, a.network_id, 'submitted', null, a.status, 'system', a.created_at
from public.user_network_accounts a
where not exists (select 1 from public.network_account_events e where e.user_network_account_id = a.id);

alter table public.network_account_events enable row level security;
revoke all on table public.network_account_events from public, anon, authenticated;
grant select (
  id, user_network_account_id, user_id, network_id, action,
  previous_status, new_status, actor_type, replaces_account_id, created_at
) on public.network_account_events to authenticated;
grant select on public.network_account_events to service_role;

do $policies$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='network_account_events' and policyname='nae2_select_own') then
    create policy nae2_select_own on public.network_account_events for select to authenticated
      using (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='network_account_events' and policyname='nae2_select_admin') then
    create policy nae2_select_admin on public.network_account_events for select to authenticated
      using ((select private.has_admin_permission('verification.view')));
  end if;
end
$policies$;

revoke all on function private.record_network_account_event() from public, anon, authenticated, service_role;

comment on table public.network_account_events is
  'Append-only worker-readable history of network-account lifecycle events; actor_id is not selectable by workers.';
comment on function private.record_network_account_event() is
  'SECURITY DEFINER trigger: records account creation and status changes with actor identity derived from auth.uid().';

commit;