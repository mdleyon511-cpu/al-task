
-- Phase A.3.7.3 — append-only network-account event read boundary.
-- Requires the Phase05 network_account_events table and append-only triggers.
-- Synthetic Auth/profiles/accounts/events are created only in this transaction
-- and are completely rolled back.

begin;

do $preflight$
begin
  if to_regclass('public.network_account_events') is null then
    raise exception 'A3.7.3 test: Phase05 network_account_events table is missing';
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgrelid='public.network_account_events'::regclass
      and tgname='nae2_append_only'
      and tgenabled='O'
      and not tgisinternal
  ) or not exists (
    select 1 from pg_trigger
    where tgrelid='public.network_account_events'::regclass
      and tgname='nae2_no_truncate'
      and tgenabled='O'
      and not tgisinternal
  ) then
    raise exception 'A3.7.3 test: append-only event triggers are missing or disabled';
  end if;

  if exists (
    select 1 from auth.users
    where id in (
      'f0000000-0000-4000-8000-000000007373',
      'f0000000-0000-4000-8000-000000007374',
      'f0000000-0000-4000-8000-000000007375'
    )
  ) then
    raise exception 'A3.7.3 test: synthetic Auth UUID collision';
  end if;

  if exists (
    select 1 from public.networks
    where slug='a373-event-history-test'
  ) then
    raise exception 'A3.7.3 test: synthetic network slug collision';
  end if;
end;
$preflight$;

do $acl$
declare
  v_col record;
begin
  if has_table_privilege('anon','public.network_account_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('service_role','public.network_account_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'A3.7.3 test: anon/service_role has a direct event-table grant';
  end if;

  if has_table_privilege('authenticated','public.network_account_events','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'A3.7.3 test: authenticated has direct event-table write/structural access';
  end if;

  if not has_column_privilege('authenticated','public.network_account_events','id','SELECT')
     or not has_column_privilege('authenticated','public.network_account_events','user_id','SELECT')
     or not has_column_privilege('authenticated','public.network_account_events','action','SELECT')
     or has_column_privilege('authenticated','public.network_account_events','actor_id','SELECT')
     or has_column_privilege('authenticated','public.network_account_events','network_id','SELECT')
     or has_column_privilege('authenticated','public.network_account_events','actor_type','SELECT')
     or has_column_privilege('authenticated','public.network_account_events','replaces_account_id','SELECT') then
    raise exception 'A3.7.3 test: event-history SELECT column allow-list is incorrect';
  end if;

  for v_col in
    select a.attname as column_name
    from pg_attribute a
    where a.attrelid='public.network_account_events'::regclass
      and a.attnum>0 and not a.attisdropped
  loop
    if has_column_privilege('anon','public.network_account_events',v_col.column_name,'SELECT')
       or has_column_privilege('service_role','public.network_account_events',v_col.column_name,'SELECT') then
      raise exception 'A3.7.3 test: anon/service_role can read event column %',v_col.column_name;
    end if;
  end loop;

  if (select count(*) from pg_policies where schemaname='public' and tablename='network_account_events') <> 1
     or not exists (
       select 1 from pg_policies
       where schemaname='public' and tablename='network_account_events'
         and policyname='nae2_select_own_or_admin' and cmd='SELECT'
     ) then
    raise exception 'A3.7.3 test: expected exactly one combined owner/Admin SELECT policy';
  end if;

  if to_regprocedure('public.admin_list_network_account_events(uuid)') is not null
     and (
       has_function_privilege('anon','public.admin_list_network_account_events(uuid)','EXECUTE')
       or has_function_privilege('authenticated','public.admin_list_network_account_events(uuid)','EXECUTE')
       or has_function_privilege('service_role','public.admin_list_network_account_events(uuid)','EXECUTE')
     ) then
    raise exception 'A3.7.3 test: actor_id Admin history RPC remains API-executable before separate review';
  end if;
end;
$acl$;

-- Suppress Auth bootstrap only while adding synthetic identities, preventing
-- unrelated profile/wallet bootstrap effects. Restore normal triggers before
-- the event rows and all RLS read/write assertions.
set local session_replication_role=replica;

insert into auth.users (
  id,aud,role,email,created_at,updated_at,is_sso_user,is_anonymous
) values
  ('f0000000-0000-4000-8000-000000007373','authenticated','authenticated','a373-owner@example.invalid',now(),now(),false,false),
  ('f0000000-0000-4000-8000-000000007374','authenticated','authenticated','a373-stranger@example.invalid',now(),now(),false,false),
  ('f0000000-0000-4000-8000-000000007375','authenticated','authenticated','a373-moderator@example.invalid',now(),now(),false,false);

insert into public.profiles (id,username,country,preferred_language)
values
  ('f0000000-0000-4000-8000-000000007373','a373_owner','Bangladesh','en'),
  ('f0000000-0000-4000-8000-000000007374','a373_stranger','Bangladesh','en'),
  ('f0000000-0000-4000-8000-000000007375','a373_moderator','Bangladesh','en');

insert into public.user_roles(user_id,role)
values
  ('f0000000-0000-4000-8000-000000007373','worker'),
  ('f0000000-0000-4000-8000-000000007374','worker'),
  ('f0000000-0000-4000-8000-000000007375','worker');

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'f0000000-0000-4000-8000-000000007375',id,null
from public.admin_roles
where code='moderator';

insert into public.networks (
  id,name,slug,logo_url,sort_order,is_enabled,min_public_posts
) values (
  'f1000000-0000-4000-8000-000000007373',
  'A3.7.3 Test Network','a373-event-history-test',null,9998,true,3
);

insert into public.user_network_accounts (
  id,user_id,network_id,account_username,account_url,normalized_identifier,
  status,declared_profile_photo,declared_profile_public
) values
  ('f2000000-0000-4000-8000-000000007373','f0000000-0000-4000-8000-000000007373','f1000000-0000-4000-8000-000000007373','a373_owner',null,'a373-owner-network-identifier','pending',true,true),
  ('f2000000-0000-4000-8000-000000007374','f0000000-0000-4000-8000-000000007374','f1000000-0000-4000-8000-000000007373','a373_stranger',null,'a373-stranger-network-identifier','pending',true,true);

-- This fixture bypasses only triggers during privileged fixture insertion.
-- The append-only and no-truncate triggers are restored before API role tests.
insert into public.network_account_events (
  id,user_network_account_id,user_id,network_id,action,previous_status,
  new_status,actor_type,actor_id,replaces_account_id,created_at
) values
  ('f3000000-0000-4000-8000-000000007373','f2000000-0000-4000-8000-000000007373','f0000000-0000-4000-8000-000000007373','f1000000-0000-4000-8000-000000007373','submitted',null,'pending','admin','f0000000-0000-4000-8000-000000007375',null,now()),
  ('f3000000-0000-4000-8000-000000007374','f2000000-0000-4000-8000-000000007374','f0000000-0000-4000-8000-000000007374','f1000000-0000-4000-8000-000000007373','submitted',null,'pending','system',null,null,now());

set local session_replication_role=origin;

-- anon has no direct SELECT.
set local role anon;
do $anon_denial$
begin
  begin
    perform id from public.network_account_events;
    raise exception 'A3.7.3 test: anon unexpectedly read account event history';
  exception when insufficient_privilege then
    null;
  end;
end;
$anon_denial$;
reset role;

-- Owner sees own events only, cannot see another user's event, and actor_id is
-- unavailable even to a signed-in Admin without the separately reviewed RPC.
set local role authenticated;
set local request.jwt.claim.sub='f0000000-0000-4000-8000-000000007373';

do $owner_checks$
declare
  v_count integer;
begin
  select count(id) into v_count from public.network_account_events;
  if v_count <> 1 then
    raise exception 'A3.7.3 test: owner sees %, expected only own event row',v_count;
  end if;

  select count(id) into v_count from public.network_account_events
  where id='f3000000-0000-4000-8000-000000007374';
  if v_count <> 0 then
    raise exception 'A3.7.3 test: owner can read stranger event row';
  end if;

  begin
    perform actor_id from public.network_account_events;
    raise exception 'A3.7.3 test: actor_id was directly selectable';
  exception when insufficient_privilege then
    null;
  end;

  begin
    insert into public.network_account_events (
      user_network_account_id,user_id,network_id,action,new_status,actor_type
    ) values (
      'f2000000-0000-4000-8000-000000007373',
      auth.uid(),
      'f1000000-0000-4000-8000-000000007373',
      'status_changed','pending','worker'
    );
    raise exception 'A3.7.3 test: owner directly inserted an event';
  exception when insufficient_privilege then
    null;
  end;

  begin
    update public.network_account_events
       set action='changed'
     where id='f3000000-0000-4000-8000-000000007373';
    raise exception 'A3.7.3 test: owner directly updated append-only event';
  exception when insufficient_privilege then
    null;
  end;

  begin
    delete from public.network_account_events
    where id='f3000000-0000-4000-8000-000000007373';
    raise exception 'A3.7.3 test: owner directly deleted append-only event';
  exception when insufficient_privilege then
    null;
  end;

  begin
    execute 'truncate table public.network_account_events';
    raise exception 'A3.7.3 test: owner truncated append-only event history';
  exception when insufficient_privilege then
    null;
  end;
end;
$owner_checks$;
reset role;

-- A different user sees only their own event row.
set local role authenticated;
set local request.jwt.claim.sub='f0000000-0000-4000-8000-000000007374';

do $stranger_checks$
declare v_count integer;
begin
  select count(id) into v_count from public.network_account_events;
  if v_count <> 1 then
    raise exception 'A3.7.3 test: stranger sees %, expected exactly own event',v_count;
  end if;

  select count(id) into v_count from public.network_account_events
  where id='f3000000-0000-4000-8000-000000007373';
  if v_count <> 0 then
    raise exception 'A3.7.3 test: stranger can read owner event';
  end if;
end;
$stranger_checks$;
reset role;

-- Moderator has the existing verification.view permission and can read all
-- history rows through the single combined policy, but actor_id remains hidden.
set local role authenticated;
set local request.jwt.claim.sub='f0000000-0000-4000-8000-000000007375';

do $moderator_checks$
declare v_count integer;
begin
  if not private.has_admin_permission('verification.view') then
    raise exception 'A3.7.3 test: synthetic Moderator lacks verification.view';
  end if;

  select count(id) into v_count from public.network_account_events;
  if v_count <> 2 then
    raise exception 'A3.7.3 test: verification Admin sees %, expected 2 events',v_count;
  end if;

  begin
    perform actor_id from public.network_account_events;
    raise exception 'A3.7.3 test: Admin can directly select actor_id';
  exception when insufficient_privilege then
    null;
  end;

  if to_regprocedure('public.admin_list_network_account_events(uuid)') is not null
     and has_function_privilege('authenticated','public.admin_list_network_account_events(uuid)','EXECUTE') then
    raise exception 'A3.7.3 test: actor_id Admin history RPC is unexpectedly callable';
  end if;
end;
$moderator_checks$;
reset role;

-- service_role bypasses RLS but still has no direct table privilege.
set local role service_role;
do $service_denial$
begin
  begin
    perform id from public.network_account_events;
    raise exception 'A3.7.3 test: service_role unexpectedly read account event history';
  exception when insufficient_privilege then
    null;
  end;
end;
$service_denial$;
reset role;

-- No synthetic Auth user/profile/admin/account/event row is committed.
rollback;
