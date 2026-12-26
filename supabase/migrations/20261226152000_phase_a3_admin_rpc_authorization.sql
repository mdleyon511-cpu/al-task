
-- Phase A.3.3 — Admin RPC authorization hardening.
--
-- All public/private admin_* RPCs remain fail-closed until a separately
-- reviewed, permission-by-permission grant migration is approved. This step
-- does not restore EXECUTE to authenticated/service_role and does not enable
-- any account, campaign, wallet, deposit, withdrawal or financial operation.
--
-- Forward patches:
-- 1) Phase 13 platform analytics uses the same active-account permission
--    helper as every other Admin API (rather than checking the raw role map).
-- 2) Phase 19.2 dashboard financial totals are only returned to Admins with
--    the specific finance-view permission.
-- 3) Pro campaign approval is a wallet-charging operation and stays disabled;
--    its accidental Moderator role-permission link is removed.

do $preflight$
begin
  if to_regprocedure('private.require_admin_permission(text)') is null
     or to_regprocedure('private.has_admin_permission(text)') is null then
    raise exception 'A3.3 preflight: central Admin permission helpers are missing';
  end if;

  if to_regclass('public.admin_roles') is null
     or to_regclass('public.admin_permissions') is null
     or to_regclass('public.admin_role_permissions') is null then
    raise exception 'A3.3 preflight: Admin permission catalogue is missing';
  end if;

  if not has_function_privilege('authenticated','private.is_admin()','EXECUTE')
     or not has_function_privilege('authenticated','private.has_admin_permission(text)','EXECUTE')
     or not has_function_privilege('authenticated','private.has_any_admin_permission(text[])','EXECUTE') then
    raise exception 'A3.3 preflight: the three A3.1 caller-scoped Admin helper grants are missing';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- A. Centralize the Phase 13 analytics authorization check.
-- The original implementation checked admin_role_permissions directly and
-- did not require the Admin profile to be active. The shared helper enforces
-- auth.uid(), active-account status, held permission, and Super Admin rules.
-- This patch is conditional because the current Staging database intentionally
-- has not applied the later Phase 13 schema migration yet.
-- ---------------------------------------------------------------------------
do $patch_analytics$
declare
  v_signature regprocedure := to_regprocedure(
    'private.get_admin_platform_analytics_internal(date,date,text)'
  );
  v_definition text;
  v_old text := $old$
  if not exists (
    select 1
    from public.admin_user_roles ur
    join public.admin_role_permissions rp on rp.role_id = ur.role_id
    join public.admin_permissions ap on ap.id = rp.permission_id
    where ur.user_id = v_actor
      and ap.code = 'analytics.view'
  ) then
    raise exception 'insufficient_privilege' using errcode = '42501';
  end if;
$old$;
  v_new text := '  perform private.require_admin_permission(''analytics.view'');';
begin
  if v_signature is null then
    raise notice 'A3.3: Phase 13 analytics function is not installed on this partial Staging schema; source/CI contract will guard its later rollout';
    return;
  end if;

  v_definition := pg_get_functiondef(v_signature);
  if position(v_old in v_definition) = 0 then
    if position('private.require_admin_permission(''analytics.view'')' in v_definition) = 0 then
      raise exception 'A3.3: unexpected Phase 13 analytics function body; refusing an unreviewed patch';
    end if;
    return;
  end if;

  execute replace(v_definition, v_old, v_new);

  if position('private.require_admin_permission(''analytics.view'')' in
      pg_get_functiondef(v_signature)) = 0 then
    raise exception 'A3.3: Phase 13 analytics function did not retain the centralized active-user permission check';
  end if;
end;
$patch_analytics$;

-- ---------------------------------------------------------------------------
-- B. Restrict financial aggregates in the Phase 19.2 dashboard RPC.
-- dashboard.view is held by Moderators and Support Admins; it is not a grant
-- to see wallet balances, pending deposits or pending withdrawals. Return
-- zero for those four metrics unless the caller has the corresponding view
-- permission. Finance Admin and active Super Admin retain the expected values.
-- ---------------------------------------------------------------------------
do $patch_dashboard$
declare
  v_signature regprocedure := to_regprocedure('public.admin_dashboard_stats()');
  v_definition text;
  v_old text;
  v_new text;
  v_pairs text[][] := array[
    array[
      '''pending_deposits'', (select count(*) from public.deposit_requests where status = ''pending''),',
      '''pending_deposits'', case when private.has_admin_permission(''deposits.view'') then (select count(*) from public.deposit_requests where status = ''pending'') else 0 end,'
    ],
    array[
      '''pending_withdrawals'', (select count(*) from public.withdrawal_requests where status = ''pending''),',
      '''pending_withdrawals'', case when private.has_admin_permission(''withdrawals.view'') then (select count(*) from public.withdrawal_requests where status = ''pending'') else 0 end,'
    ],
    array[
      '''wallet_available_total'', (select coalesce(sum(available_balance), 0) from public.wallets),',
      '''wallet_available_total'', case when private.has_admin_permission(''wallets.view'') then (select coalesce(sum(available_balance), 0) from public.wallets) else 0 end,'
    ],
    array[
      '''wallet_reserved_total'', (select coalesce(sum(reserved_balance), 0) from public.wallets)',
      '''wallet_reserved_total'', case when private.has_admin_permission(''wallets.view'') then (select coalesce(sum(reserved_balance), 0) from public.wallets) else 0 end'
    ]
  ];
  v_i integer;
begin
  if v_signature is null then
    raise notice 'A3.3: Phase 19.2 dashboard RPC is not installed on this partial Staging schema; source/CI contract will guard its later rollout';
    return;
  end if;

  v_definition := pg_get_functiondef(v_signature);
  for v_i in 1..array_length(v_pairs,1) loop
    v_old := v_pairs[v_i][1];
    v_new := v_pairs[v_i][2];

    if position(v_old in v_definition) > 0 then
      v_definition := replace(v_definition,v_old,v_new);
    elsif position(v_new in v_definition) = 0 then
      raise exception 'A3.3: dashboard financial metric % was neither original nor already permission-gated',
        v_i;
    end if;
  end loop;

  execute v_definition;

  v_definition := pg_get_functiondef(v_signature);
  if position('deposits.view' in v_definition) = 0
     or position('withdrawals.view' in v_definition) = 0
     or position('wallets.view' in v_definition) = 0 then
    raise exception 'A3.3: dashboard financial metric permission gates are incomplete';
  end if;
end;
$patch_dashboard$;

-- ---------------------------------------------------------------------------
-- C. Pro campaign approval charges the advertiser through the wallet ledger.
-- Keep the RPC owner-only; do not allow Moderator to gain a wallet-charging
-- capability merely through the content/moderation role.
-- ---------------------------------------------------------------------------
do $pro_campaign_gate$
declare
  v_permission_id uuid;
  v_moderator_role_id uuid;
begin
  select id into v_permission_id
  from public.admin_permissions
  where code = 'pro_campaigns.review';

  select id into v_moderator_role_id
  from public.admin_roles
  where code = 'moderator';

  if v_permission_id is not null and v_moderator_role_id is not null then
    delete from public.admin_role_permissions
    where role_id = v_moderator_role_id
      and permission_id = v_permission_id;
  end if;

  if to_regprocedure('public.admin_review_pro_campaign_request(uuid,boolean,text)') is not null then
    revoke all on function public.admin_review_pro_campaign_request(uuid,boolean,text)
      from public, anon, authenticated, service_role;
  end if;
end;
$pro_campaign_gate$;

-- ---------------------------------------------------------------------------
-- D. No Admin RPC is exposed by default.
-- This explicitly reasserts A3.1's fail-closed posture after later feature
-- migrations that may have granted a public wrapper or private implementation.
-- Do not add a grant to this migration.
-- ---------------------------------------------------------------------------
do $revoke_admin_rpc$
declare
  v_proc record;
begin
  for v_proc in
    select p.oid::regprocedure::text as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private')
      and p.prokind = 'f'
      and p.proname like 'admin\_%' escape '\'
  loop
    execute format(
      'revoke all on function %s from public, anon, authenticated, service_role',
      v_proc.signature
    );
  end loop;

  -- The analytics wrapper/helper is named get_admin_*, not admin_*.
  if to_regprocedure('public.get_admin_platform_analytics(date,date,text)') is not null then
    revoke all on function public.get_admin_platform_analytics(date,date,text)
      from public, anon, authenticated, service_role;
  end if;

  if to_regprocedure('private.get_admin_platform_analytics_internal(date,date,text)') is not null then
    revoke all on function private.get_admin_platform_analytics_internal(date,date,text)
      from public, anon, authenticated, service_role;
  end if;

  -- Keep the non-Admin-named user entry points associated with financial
  -- actions and sensitive account mutation unavailable until separately audited.
  if to_regprocedure('public.launch_campaign(uuid)') is not null then
    revoke all on function public.launch_campaign(uuid) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.create_deposit_request(numeric,uuid,text)') is not null then
    revoke all on function public.create_deposit_request(numeric,uuid,text) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.request_withdrawal(numeric,uuid,text)') is not null then
    revoke all on function public.request_withdrawal(numeric,uuid,text) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.create_pro_campaign_request(public.pro_campaign_category,text,text,text,text,integer,uuid)') is not null then
    revoke all on function public.create_pro_campaign_request(public.pro_campaign_category,text,text,text,text,integer,uuid)
      from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.record_network_account_evidence(uuid,boolean,boolean,integer,text,text)') is not null then
    revoke all on function public.record_network_account_evidence(uuid,boolean,boolean,integer,text,text)
      from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.submit_network_account(uuid,text,text,boolean,boolean)') is not null then
    revoke all on function public.submit_network_account(uuid,text,text,boolean,boolean)
      from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.unlink_network_account(uuid)') is not null then
    revoke all on function public.unlink_network_account(uuid) from public, anon, authenticated, service_role;
  end if;
end;
$revoke_admin_rpc$;

-- Fail if any Admin RPC, financial entry point, or private Admin implementation
-- can be called by an API role. The three A3.1 caller-scoped check helpers are
-- the only private functions intentionally executable by authenticated.
do $verify$
declare
  v_count integer;
  v_financial text[] := array[
    'launch_campaign','create_deposit_request','request_withdrawal',
    'create_pro_campaign_request','record_network_account_evidence',
    'submit_network_account','unlink_network_account'
  ];
begin
  select count(*) into v_count
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private')
    and p.prokind='f'
    and p.proname like 'admin\_%' escape '\'
    and (
      has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('authenticated',p.oid,'EXECUTE')
      or has_function_privilege('service_role',p.oid,'EXECUTE')
    );

  if v_count <> 0 then
    raise exception 'A3.3 verification: % Admin functions remain executable by an API role',v_count;
  end if;

  select count(*) into v_count
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private'
    and has_function_privilege('authenticated',p.oid,'EXECUTE')
    and p.proname not in ('is_admin','has_admin_permission','has_any_admin_permission');

  if v_count <> 0 then
    raise exception 'A3.3 verification: % private helpers outside the A3.1 allow-list are executable by authenticated',v_count;
  end if;

  foreach v_proc in array v_financial loop
    if exists (
      select 1 from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname=v_proc
        and (
          has_function_privilege('anon',p.oid,'EXECUTE')
          or has_function_privilege('authenticated',p.oid,'EXECUTE')
          or has_function_privilege('service_role',p.oid,'EXECUTE')
        )
    ) then
      raise exception 'A3.3 verification: sensitive function public.% is executable by an API role',v_proc;
    end if;
  end loop;
end;
$verify$;
