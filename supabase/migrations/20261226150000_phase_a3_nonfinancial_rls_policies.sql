
-- Phase A.3.2 — Finance-excluded, read-limited RLS and grants.
-- Scope: only non-financial profile, Admin-catalogue, service-catalogue and
-- social-account verification metadata. No financial table, RPC, or data is
-- opened by this migration.
--
-- Client writes remain limited to the caller's allow-listed profile fields.
-- Role membership, network accounts and verification evidence remain RPC-only
-- (their RPC EXECUTE grants are intentionally NOT added in this step).

do $preflight$
declare
  v_table text;
  v_expected text[] := array[
    'profiles','user_roles','admin_roles','admin_permissions',
    'admin_role_permissions','admin_user_roles','networks','services',
    'service_instruction_templates','user_network_accounts',
    'network_account_verification_requests',
    'network_account_verification_attempts','network_account_evidence'
  ];
begin
  foreach v_table in array v_expected loop
    if to_regclass(format('public.%I', v_table)) is null then
      raise exception 'A3.2 preflight: required table public.% is missing', v_table;
    end if;

    if not (select c.relrowsecurity
            from pg_class c
            where c.oid = to_regclass(format('public.%I', v_table))) then
      raise exception 'A3.2 preflight: RLS is not enabled on public.%', v_table;
    end if;

    if exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = v_table
    ) then
      raise exception 'A3.2 preflight: public.% already has policies; review before applying', v_table;
    end if;
  end loop;

  if to_regprocedure('private.is_admin()') is null
     or to_regprocedure('private.has_admin_permission(text)') is null
     or to_regprocedure('private.has_any_admin_permission(text[])') is null then
    raise exception 'A3.2 preflight: caller-scoped Admin helper is missing';
  end if;

  if not has_function_privilege('authenticated', 'private.is_admin()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'private.has_admin_permission(text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'private.has_any_admin_permission(text[])', 'EXECUTE') then
    raise exception 'A3.2 preflight: authenticated is missing required A3.1 Admin helper EXECUTE grants';
  end if;

  if not exists (select 1 from public.admin_roles where code = 'moderator') then
    raise exception 'A3.2 preflight: expected non-Super-Admin Moderator role definition is missing';
  end if;
end;
$preflight$;

-- Start from no inherited or column-specific client access on the selected
-- tables. A3.1 already closed table-level access; this also clears any
-- historical column ACLs before the explicit allow-list is restored.
revoke all privileges on table
  public.profiles,
  public.user_roles,
  public.admin_roles,
  public.admin_permissions,
  public.admin_role_permissions,
  public.admin_user_roles,
  public.networks,
  public.services,
  public.service_instruction_templates,
  public.user_network_accounts,
  public.network_account_verification_requests,
  public.network_account_verification_attempts,
  public.network_account_evidence
from public, anon, authenticated, service_role;

do $revoke_column_acls$
declare
  v_row record;
begin
  for v_row in
    select c.relname as table_name,
           string_agg(format('%I', a.attname), ', ' order by a.attnum) as columns_sql
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public'
      and c.relname = any (array[
        'profiles','user_roles','admin_roles','admin_permissions',
        'admin_role_permissions','admin_user_roles','networks','services',
        'service_instruction_templates','user_network_accounts',
        'network_account_verification_requests',
        'network_account_verification_attempts','network_account_evidence'
      ])
      and a.attnum > 0 and not a.attisdropped
    group by c.relname
  loop
    execute format(
      'revoke all privileges (%s) on table public.%I from public, anon, authenticated, service_role',
      v_row.columns_sql, v_row.table_name
    );
  end loop;
end;
$revoke_column_acls$;

-- Personal profile: authenticated can read the complete own profile, and a
-- user-management/advertiser-view Admin can read profiles for support purposes.
-- Users can update only ordinary profile fields, never id/account_status/timestamps.
grant select on table public.profiles to authenticated;
grant update (
  username, country, country_code, city, gender, postcode, primary_device,
  hobby, date_of_birth, occupation, preferred_language, avatar_url
) on table public.profiles to authenticated;

create policy profiles_select_own
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

create policy profiles_select_admin
  on public.profiles for select to authenticated
  using ((select private.has_any_admin_permission(array['users.view', 'advertisers.view'])));

create policy profiles_update_own
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Worker/advertiser modes are readable by their owner and appropriately
-- permissioned user-management Admins. Role assignment is not a direct table path.
grant select on table public.user_roles to authenticated;

create policy user_roles_select_own
  on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()));

create policy user_roles_select_admin
  on public.user_roles for select to authenticated
  using ((select private.has_any_admin_permission(array['users.view', 'advertisers.view'])));

-- Admin catalogue is read-only in A3.2. Even Admin sessions cannot directly
-- create roles, edit permission links, or assign/revoke Admin membership.
grant select on table
  public.admin_roles,
  public.admin_permissions,
  public.admin_role_permissions
to authenticated;

create policy admin_roles_select
  on public.admin_roles for select to authenticated
  using ((select private.is_admin()));

create policy admin_permissions_select
  on public.admin_permissions for select to authenticated
  using ((select private.is_admin()));

create policy admin_role_permissions_select
  on public.admin_role_permissions for select to authenticated
  using ((select private.is_admin()));

grant select on table public.admin_user_roles to authenticated;

create policy admin_user_roles_select_own
  on public.admin_user_roles for select to authenticated
  using (user_id = (select auth.uid()));

create policy admin_user_roles_select_admin
  on public.admin_user_roles for select to authenticated
  using ((select private.has_admin_permission('admin_security.view')));

-- Social network catalogue: active network rows only for ordinary signed-in
-- users; Admin visibility is scoped to network view/manage permission.
grant select on table public.networks to authenticated;

create policy networks_select
  on public.networks for select to authenticated
  using (
    is_enabled
    or (select private.has_any_admin_permission(array['networks.view', 'networks.manage']))
  );

-- Service catalogue exposes descriptive fields only. Prices, worker rewards
-- and commission values are deliberately not granted to any client role.
grant select (id, network_id, service_name, service_slug, service_category,
              is_enabled, created_at, updated_at)
  on table public.services to authenticated;

create policy services_select
  on public.services for select to authenticated
  using (
    (
      is_enabled
      and exists (
        select 1
        from public.networks n
        where n.id = network_id and n.is_enabled
      )
    )
    or (select private.has_any_admin_permission(array['services.view', 'services.manage']))
  );

-- Instruction revisions are immutable through the API. created_by is omitted
-- from the column grant. Admin revisions remain RPC-only for a later audited step.
grant select (id, service_id, title, instructions, version, is_active,
              created_at, updated_at)
  on table public.service_instruction_templates to authenticated;

create policy service_instruction_templates_select
  on public.service_instruction_templates for select to authenticated
  using (
    (
      is_active
      and exists (
        select 1
        from public.services s
        where s.id = service_id
      )
    )
    or (select private.has_any_admin_permission(array['services.view', 'services.manage']))
  );

-- Linked accounts are owner-readable; verification Admins may review them.
-- Account linking/unlinking remains closed until its RPC surface is separately audited.
grant select on table public.user_network_accounts to authenticated;

create policy user_network_accounts_select_own
  on public.user_network_accounts for select to authenticated
  using (user_id = (select auth.uid()));

create policy user_network_accounts_select_admin
  on public.user_network_accounts for select to authenticated
  using ((select private.has_admin_permission('verification.view')));

-- Verification hashes are never exposed. Only non-secret request metadata is
-- selectable by the owner or an Admin with verification.view.
grant select (
  id, user_network_account_id, user_id, expires_at, status, attempts_used,
  verified_by_method, screenshot_path, reviewed_by, reviewed_at, review_note,
  created_at, updated_at
) on table public.network_account_verification_requests to authenticated;

create policy network_account_verification_requests_select_own
  on public.network_account_verification_requests for select to authenticated
  using (user_id = (select auth.uid()));

create policy network_account_verification_requests_select_admin
  on public.network_account_verification_requests for select to authenticated
  using ((select private.has_admin_permission('verification.view')));

grant select on table public.network_account_verification_attempts to authenticated;

create policy network_account_verification_attempts_select_own
  on public.network_account_verification_attempts for select to authenticated
  using (user_id = (select auth.uid()));

create policy network_account_verification_attempts_select_admin
  on public.network_account_verification_attempts for select to authenticated
  using ((select private.has_admin_permission('verification.view')));

-- Evidence is append-only and readable only by its owner or verification Admins.
-- No direct INSERT/UPDATE/DELETE grants are restored.
grant select on table public.network_account_evidence to authenticated;

create policy network_account_evidence_select_own
  on public.network_account_evidence for select to authenticated
  using (user_id = (select auth.uid()));

create policy network_account_evidence_select_admin
  on public.network_account_evidence for select to authenticated
  using ((select private.has_admin_permission('verification.view')));

-- Fail closed if a client/service role receives a broader direct table path,
-- a sensitive column becomes selectable, or any finance object gains access.
do $verify$
declare
  v_table text;
  v_column record;
  v_target_tables text[] := array[
    'profiles','user_roles','admin_roles','admin_permissions',
    'admin_role_permissions','admin_user_roles','networks','services',
    'service_instruction_templates','user_network_accounts',
    'network_account_verification_requests',
    'network_account_verification_attempts','network_account_evidence'
  ];
  v_finance_tables text[] := array[
    'wallets','wallet_transactions','payment_methods',
    'exchange_rate_quotes','deposit_requests','withdrawal_requests'
  ];
  v_policy_count integer;
begin
  select count(*) into v_policy_count
  from pg_policies
  where schemaname = 'public'
    and tablename = any (v_target_tables);

  if v_policy_count <> 21 then
    raise exception 'A3.2 verification: expected 21 non-financial policies, found %', v_policy_count;
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = any (v_finance_tables)
  ) then
    raise exception 'A3.2 verification: a finance-table policy was unexpectedly created';
  end if;

  foreach v_table in array v_target_tables || v_finance_tables loop
    if has_table_privilege('anon', format('public.%I', v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_table_privilege('service_role', format('public.%I', v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A3.2 verification: anon/service_role has direct privileges on public.%', v_table;
    end if;
  end loop;

  foreach v_table in array v_target_tables loop
    if has_table_privilege('authenticated', format('public.%I', v_table),
       'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A3.2 verification: authenticated has an unexpected table-level write/structural grant on public.%', v_table;
    end if;
  end loop;

  if not has_column_privilege('authenticated','public.profiles','username','UPDATE')
     or has_column_privilege('authenticated','public.profiles','account_status','UPDATE')
     or has_column_privilege('authenticated','public.profiles','id','UPDATE')
     or has_column_privilege('authenticated','public.profiles','created_at','UPDATE')
     or has_column_privilege('authenticated','public.profiles','updated_at','UPDATE') then
    raise exception 'A3.2 verification: profiles update columns do not match the narrow allow-list';
  end if;

  for v_column in
    select a.attname as column_name
    from pg_attribute a
    where a.attrelid = 'public.profiles'::regclass
      and a.attnum > 0 and not a.attisdropped
  loop
    if has_column_privilege('authenticated','public.profiles',v_column.column_name,'UPDATE')
       and v_column.column_name <> all(array[
         'username','country','country_code','city','gender','postcode',
         'primary_device','hobby','date_of_birth','occupation',
         'preferred_language','avatar_url'
       ]) then
      raise exception 'A3.2 verification: unexpected profile UPDATE on column %', v_column.column_name;
    end if;
  end loop;

  if not has_column_privilege('authenticated','public.services','service_name','SELECT')
     or has_column_privilege('authenticated','public.services','advertiser_price_per_1000','SELECT')
     or has_column_privilege('authenticated','public.services','worker_reward_per_1000','SELECT')
     or has_column_privilege('authenticated','public.services','platform_commission_per_1000','SELECT') then
    raise exception 'A3.2 verification: service price/reward/commission columns are not excluded';
  end if;

  if not has_column_privilege('authenticated','public.service_instruction_templates','instructions','SELECT')
     or has_column_privilege('authenticated','public.service_instruction_templates','created_by','SELECT') then
    raise exception 'A3.2 verification: service instruction column allow-list is incorrect';
  end if;

  if not has_column_privilege('authenticated','public.network_account_verification_requests','status','SELECT')
     or has_column_privilege('authenticated','public.network_account_verification_requests','code_hash','SELECT') then
    raise exception 'A3.2 verification: verification code hash is not excluded';
  end if;

  -- No finance table or any of its columns is exposed to any API role.
  foreach v_table in array v_finance_tables loop
    if has_table_privilege('authenticated',format('public.%I',v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A3.2 verification: authenticated has direct access to finance table public.%', v_table;
    end if;

    for v_column in
      select a.attname as column_name
      from pg_attribute a
      where a.attrelid = to_regclass(format('public.%I',v_table))
        and a.attnum > 0 and not a.attisdropped
    loop
      if has_column_privilege('anon',format('public.%I',v_table),v_column.column_name,'SELECT')
         or has_column_privilege('authenticated',format('public.%I',v_table),v_column.column_name,'SELECT')
         or has_column_privilege('service_role',format('public.%I',v_table),v_column.column_name,'SELECT')
         or has_column_privilege('anon',format('public.%I',v_table),v_column.column_name,'INSERT')
         or has_column_privilege('authenticated',format('public.%I',v_table),v_column.column_name,'INSERT')
         or has_column_privilege('service_role',format('public.%I',v_table),v_column.column_name,'INSERT')
         or has_column_privilege('anon',format('public.%I',v_table),v_column.column_name,'UPDATE')
         or has_column_privilege('authenticated',format('public.%I',v_table),v_column.column_name,'UPDATE')
         or has_column_privilege('service_role',format('public.%I',v_table),v_column.column_name,'UPDATE')
         or has_column_privilege('anon',format('public.%I',v_table),v_column.column_name,'REFERENCES')
         or has_column_privilege('authenticated',format('public.%I',v_table),v_column.column_name,'REFERENCES')
         or has_column_privilege('service_role',format('public.%I',v_table),v_column.column_name,'REFERENCES') then
        raise exception 'A3.2 verification: finance column public.%.% is exposed to an API role',
          v_table, v_column.column_name;
      end if;
    end loop;
  end loop;

  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any(array[
        'launch_campaign','create_deposit_request','request_withdrawal',
        'admin_review_deposit','admin_complete_withdrawal',
        'admin_reject_withdrawal','admin_adjust_wallet',
        'submit_network_account','unlink_network_account',
        'record_network_account_evidence','admin_assign_role','admin_revoke_role'
      ])
      and (
        has_function_privilege('anon',p.oid,'EXECUTE')
        or has_function_privilege('authenticated',p.oid,'EXECUTE')
        or has_function_privilege('service_role',p.oid,'EXECUTE')
      )
  ) then
    raise exception 'A3.2 verification: a financial/account/admin mutation RPC has an API EXECUTE grant';
  end if;
end;
$verify$;
