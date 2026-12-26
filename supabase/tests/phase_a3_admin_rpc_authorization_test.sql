
-- Phase A.3.3 — Admin RPC and permission-boundary regression tests.
-- Read-only assertions. The full migration/function-patch dry-run uses
-- synthetic function definitions inside a separate rolled-back transaction.

begin;

do $a33_test$
declare
  v_count integer;
  v_definition text;
  v_proc record;
  v_financial text[] := array[
    'launch_campaign','create_deposit_request','request_withdrawal',
    'create_pro_campaign_request','record_network_account_evidence',
    'submit_network_account','unlink_network_account'
  ];
begin
  -- Every installed Admin RPC/private Admin implementation remains owner-only.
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
    raise exception 'A3.3 regression: % Admin functions are still API-executable',v_count;
  end if;

  -- Private helper allow-list remains exactly the three A3.1 caller-scoped checks.
  select count(*) into v_count
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private'
    and has_function_privilege('authenticated',p.oid,'EXECUTE')
    and p.proname not in ('is_admin','has_admin_permission','has_any_admin_permission');

  if v_count <> 0 then
    raise exception 'A3.3 regression: % unexpected private functions are executable by authenticated',v_count;
  end if;

  if (select count(*) from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='private'
        and has_function_privilege('authenticated',p.oid,'EXECUTE')
        and p.proname in ('is_admin','has_admin_permission','has_any_admin_permission')) <> 3 then
    raise exception 'A3.3 regression: caller-scoped Admin helper allow-list changed';
  end if;

  -- Sensitive user/campaign/financial entry points remain unavailable.
  for v_proc in
    select p.oid::regprocedure::text as signature
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public'
      and p.prokind='f'
      and p.proname=any(v_financial)
  loop
    if has_function_privilege('anon',v_proc.signature,'EXECUTE')
       or has_function_privilege('authenticated',v_proc.signature,'EXECUTE')
       or has_function_privilege('service_role',v_proc.signature,'EXECUTE') then
      raise exception 'A3.3 regression: sensitive entry point % is API-executable',v_proc.signature;
    end if;
  end loop;

  if to_regprocedure('public.admin_review_pro_campaign_request(uuid,boolean,text)') is not null then
    if has_function_privilege('anon','public.admin_review_pro_campaign_request(uuid,boolean,text)','EXECUTE')
       or has_function_privilege('authenticated','public.admin_review_pro_campaign_request(uuid,boolean,text)','EXECUTE')
       or has_function_privilege('service_role','public.admin_review_pro_campaign_request(uuid,boolean,text)','EXECUTE') then
      raise exception 'A3.3 regression: Pro campaign approval/wallet-charge RPC is executable by an API role';
    end if;
  end if;

  if exists (
    select 1
    from public.admin_role_permissions arp
    join public.admin_roles ar on ar.id=arp.role_id
    join public.admin_permissions ap on ap.id=arp.permission_id
    where ar.code='moderator' and ap.code='pro_campaigns.review'
  ) then
    raise exception 'A3.3 regression: Moderator still has the Pro campaign review permission that can trigger a wallet charge';
  end if;

  -- When later migrations have installed these functions, enforce their A3.3
  -- forward-patched bodies. On the current partial Staging schema, they are
  -- intentionally absent and must not be mistaken for a passing live RPC.
  if to_regprocedure('private.get_admin_platform_analytics_internal(date,date,text)') is not null then
    v_definition := pg_get_functiondef('private.get_admin_platform_analytics_internal(date,date,text)'::regprocedure);
    if position('private.require_admin_permission(''analytics.view'')' in v_definition)=0
       or position('from public.admin_user_roles ur' in v_definition)>0 then
      raise exception 'A3.3 regression: platform analytics does not use the active-user Admin helper';
    end if;

    if has_function_privilege('authenticated','private.get_admin_platform_analytics_internal(date,date,text)','EXECUTE') then
      raise exception 'A3.3 regression: private platform analytics helper is directly executable';
    end if;
  end if;

  if to_regprocedure('public.admin_dashboard_stats()') is not null then
    v_definition := pg_get_functiondef('public.admin_dashboard_stats()'::regprocedure);
    if position('deposits.view' in v_definition)=0
       or position('withdrawals.view' in v_definition)=0
       or position('wallets.view' in v_definition)=0 then
      raise exception 'A3.3 regression: dashboard financial aggregates are not permission-gated';
    end if;

    if has_function_privilege('authenticated','public.admin_dashboard_stats()','EXECUTE') then
      raise exception 'A3.3 regression: Admin dashboard RPC remains enabled before independent grant review';
    end if;
  end if;

  -- No stored Auth/Admin fixtures are created by this test.
  if (select count(*) from public.admin_user_roles) <> 0 then
    raise exception 'A3.3 regression: persistent Admin assignments unexpectedly exist in Staging';
  end if;
end;
$a33_test$;

rollback;
