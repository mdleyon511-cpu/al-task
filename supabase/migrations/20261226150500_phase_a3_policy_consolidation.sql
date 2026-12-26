
-- Phase A.3.2 follow-up — consolidate paired permissive SELECT policies.
-- Supabase Performance Advisor flagged the separate owner/Admin policies as
-- multiple permissive policies for the same table/action. One predicate with
-- an explicit OR is equivalent and removes that avoidable policy overhead.
-- This migration changes no GRANTs, table data, financial object, or RPC ACL.

do $preflight$
declare
  v_expected text[] := array[
    'profiles','user_roles','admin_user_roles','user_network_accounts',
    'network_account_verification_requests',
    'network_account_verification_attempts','network_account_evidence'
  ];
  v_table text;
begin
  foreach v_table in array v_expected loop
    if not exists (
      select 1 from pg_policies
      where schemaname='public' and tablename=v_table
    ) then
      raise exception 'A3.2 consolidation preflight: policies missing on public.%',v_table;
    end if;
  end loop;

  if (select count(*) from pg_policies where schemaname='public'
      and tablename=any(v_expected)) <> 15 then
    raise exception 'A3.2 consolidation preflight: expected 15 policies on seven target tables before consolidation';
  end if;
end;
$preflight$;

drop policy profiles_select_own on public.profiles;
drop policy profiles_select_admin on public.profiles;
create policy profiles_select_own_or_admin
  on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or (select private.has_any_admin_permission(array['users.view', 'advertisers.view']))
  );

drop policy user_roles_select_own on public.user_roles;
drop policy user_roles_select_admin on public.user_roles;
create policy user_roles_select_own_or_admin
  on public.user_roles for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_any_admin_permission(array['users.view', 'advertisers.view']))
  );

drop policy admin_user_roles_select_own on public.admin_user_roles;
drop policy admin_user_roles_select_admin on public.admin_user_roles;
create policy admin_user_roles_select_own_or_admin
  on public.admin_user_roles for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_admin_permission('admin_security.view'))
  );

drop policy user_network_accounts_select_own on public.user_network_accounts;
drop policy user_network_accounts_select_admin on public.user_network_accounts;
create policy user_network_accounts_select_own_or_admin
  on public.user_network_accounts for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_admin_permission('verification.view'))
  );

drop policy network_account_verification_requests_select_own
  on public.network_account_verification_requests;
drop policy network_account_verification_requests_select_admin
  on public.network_account_verification_requests;
create policy network_account_verification_requests_select_own_or_admin
  on public.network_account_verification_requests for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_admin_permission('verification.view'))
  );

drop policy network_account_verification_attempts_select_own
  on public.network_account_verification_attempts;
drop policy network_account_verification_attempts_select_admin
  on public.network_account_verification_attempts;
create policy network_account_verification_attempts_select_own_or_admin
  on public.network_account_verification_attempts for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_admin_permission('verification.view'))
  );

drop policy network_account_evidence_select_own
  on public.network_account_evidence;
drop policy network_account_evidence_select_admin
  on public.network_account_evidence;
create policy network_account_evidence_select_own_or_admin
  on public.network_account_evidence for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_admin_permission('verification.view'))
  );

do $verify$
declare
  v_policy_count integer;
  v_multiple_count integer;
begin
  select count(*) into v_policy_count
  from pg_policies
  where schemaname='public'
    and tablename=any(array[
      'profiles','user_roles','admin_roles','admin_permissions',
      'admin_role_permissions','admin_user_roles','networks','services',
      'service_instruction_templates','user_network_accounts',
      'network_account_verification_requests',
      'network_account_verification_attempts','network_account_evidence'
    ]);

  if v_policy_count <> 14 then
    raise exception 'A3.2 consolidation verification: expected 14 policies, found %',v_policy_count;
  end if;

  select count(*) into v_multiple_count from (
    select tablename, cmd, roles
    from pg_policies
    where schemaname='public'
      and tablename=any(array[
        'profiles','user_roles','admin_roles','admin_permissions',
        'admin_role_permissions','admin_user_roles','networks','services',
        'service_instruction_templates','user_network_accounts',
        'network_account_verification_requests',
        'network_account_verification_attempts','network_account_evidence'
      ])
    group by tablename, cmd, roles
    having count(*) > 1
  ) duplicate_policies;

  if v_multiple_count <> 0 then
    raise exception 'A3.2 consolidation verification: % duplicate permissive-policy groups remain',v_multiple_count;
  end if;
end;
$verify$;
