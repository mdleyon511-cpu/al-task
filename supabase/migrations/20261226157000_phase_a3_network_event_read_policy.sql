
-- Phase A.3.7.3 — Least-privilege authenticated network-account event history.
--
-- The Phase05 migration grants the entire network_account_events table to
-- service_role and a wider safe-column set to authenticated. The app data
-- adapter reads only EVENT_COLUMNS. Keep the owner/Admin history path narrow,
-- remove service_role read access, and never expose actor_id through Data API.
--
-- Requires the Phase05 append-only event table/triggers. This migration is
-- intentionally unapplied to the current partial Staging schema until those
-- prerequisites exist.

do $preflight$
declare
  v_trigger record;
begin
  if to_regclass('public.network_account_events') is null then
    raise exception 'A3.7.3 preflight: public.network_account_events is missing';
  end if;

  if not (select c.relrowsecurity
          from pg_class c
          where c.oid='public.network_account_events'::regclass) then
    raise exception 'A3.7.3 preflight: network_account_events does not have RLS enabled';
  end if;

  if to_regprocedure('private.prevent_mutation()') is null then
    raise exception 'A3.7.3 preflight: append-only guard function is missing';
  end if;

  for v_trigger in
    select tgname,tgenabled,tgfoid::regprocedure::text as function_name
    from pg_trigger
    where tgrelid='public.network_account_events'::regclass
      and not tgisinternal
      and tgname in ('nae2_append_only','nae2_no_truncate')
  loop
    if v_trigger.tgenabled <> 'O'
       or v_trigger.function_name <> 'private.prevent_mutation()' then
      raise exception 'A3.7.3 preflight: event history guard trigger % is disabled or bound to an unexpected function',v_trigger.tgname;
    end if;
  end loop;

  if (select count(*)
      from pg_trigger
      where tgrelid='public.network_account_events'::regclass
        and not tgisinternal
        and tgname in ('nae2_append_only','nae2_no_truncate')) <> 2 then
    raise exception 'A3.7.3 preflight: both append-only and no-truncate triggers are required';
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='network_account_events'
      and policyname='nae2_select_own' and cmd='SELECT'
  ) or not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='network_account_events'
      and policyname='nae2_select_admin' and cmd='SELECT'
  ) then
    raise exception 'A3.7.3 preflight: expected Phase05 owner/Admin SELECT policies are missing';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='network_account_events' and column_name='actor_id'
  ) then
    raise exception 'A3.7.3 preflight: actor_id column is missing; unexpected history schema';
  end if;
end;
$preflight$;

-- Remove table-level and historical column-level grants from all API roles.
revoke all privileges on table public.network_account_events
  from public, anon, authenticated, service_role;

do $revoke_column_privileges$
declare
  v_columns text;
begin
  select string_agg(format('%I',a.attname),', ' order by a.attnum)
    into v_columns
  from pg_attribute a
  where a.attrelid='public.network_account_events'::regclass
    and a.attnum>0 and not a.attisdropped;

  execute format(
    'revoke all privileges (%s) on table public.network_account_events from public, anon, authenticated, service_role',
    v_columns
  );
end;
$revoke_column_privileges$;

drop policy nae2_select_own on public.network_account_events;
drop policy nae2_select_admin on public.network_account_events;

-- These are the exact columns consumed by EVENT_COLUMNS plus user_id, which
-- the owner-scoped RLS predicate evaluates. actor_id/network_id/actor_type/
-- replaces_account_id remain unavailable via direct Data API SELECT.
grant select (
  id,
  user_network_account_id,
  user_id,
  action,
  previous_status,
  new_status,
  created_at
) on table public.network_account_events to authenticated;

create policy nae2_select_own_or_admin
  on public.network_account_events for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_admin_permission('verification.view'))
  );

-- Re-assert the A3.1/A3.6 default-deny rule after Phase05's explicit
-- function grants. No Admin RPC is reopened by this migration; each future
-- API grant requires its own reviewed permission-specific migration.
do $revoke_admin_rpcs$
declare
  v_proc record;
begin
  for v_proc in
    select p.oid::regprocedure::text as signature
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.prokind='f'
      and p.proname like 'admin\_%' escape '\\'
  loop
    execute format(
      'revoke all on function %s from public, anon, authenticated, service_role',
      v_proc.signature
    );
  end loop;
end;
$revoke_admin_rpcs$;

do $verify$
declare
  v_column record;
  v_policy_count integer;
begin
  if has_table_privilege('anon','public.network_account_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('service_role','public.network_account_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'A3.7.3 verification: anon/service_role has a direct event-table grant';
  end if;

  if has_table_privilege('authenticated','public.network_account_events','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'A3.7.3 verification: authenticated has an event-table write/structural grant';
  end if;

  if not has_column_privilege('authenticated','public.network_account_events','id','SELECT')
     or not has_column_privilege('authenticated','public.network_account_events','user_id','SELECT')
     or not has_column_privilege('authenticated','public.network_account_events','action','SELECT')
     or has_column_privilege('authenticated','public.network_account_events','actor_id','SELECT')
     or has_column_privilege('authenticated','public.network_account_events','network_id','SELECT')
     or has_column_privilege('authenticated','public.network_account_events','actor_type','SELECT')
     or has_column_privilege('authenticated','public.network_account_events','replaces_account_id','SELECT') then
    raise exception 'A3.7.3 verification: event history SELECT column allow-list is incorrect';
  end if;

  for v_column in
    select a.attname as column_name
    from pg_attribute a
    where a.attrelid='public.network_account_events'::regclass
      and a.attnum>0 and not a.attisdropped
  loop
    if has_column_privilege('anon','public.network_account_events',v_column.column_name,'SELECT')
       or has_column_privilege('service_role','public.network_account_events',v_column.column_name,'SELECT') then
      raise exception 'A3.7.3 verification: anon/service_role can directly read event column %',v_column.column_name;
    end if;
  end loop;

  select count(*) into v_policy_count
  from pg_policies
  where schemaname='public' and tablename='network_account_events';

  if v_policy_count <> 1
     or not exists (
       select 1 from pg_policies
       where schemaname='public'
         and tablename='network_account_events'
         and policyname='nae2_select_own_or_admin'
         and cmd='SELECT'
         and roles=array['authenticated']::name[]
     ) then
    raise exception 'A3.7.3 verification: expected exactly one authenticated SELECT policy';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='public'
      and tablename='network_account_events'
      and cmd in ('INSERT','UPDATE','DELETE','ALL')
  ) then
    raise exception 'A3.7.3 verification: event-history write policy unexpectedly exists';
  end if;

  select count(*) into v_policy_count
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private')
    and p.prokind='f'
    and p.proname like 'admin\_%' escape '\\'
    and (
      has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('authenticated',p.oid,'EXECUTE')
      or has_function_privilege('service_role',p.oid,'EXECUTE')
    );

  if v_policy_count <> 0 then
    raise exception 'A3.7.3 verification: % Admin RPCs remain API-executable after Phase05 policy rollout',v_policy_count;
  end if;
end;
$verify$;
