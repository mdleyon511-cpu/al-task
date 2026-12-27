-- A5.2 Phase06 finance-excluded final schema/ACL invariants.
do $a52_final$
declare
  v_count integer;
  v_fk_count integer;
begin
  if current_database() <> 'al_task_a4_scratch'
     or current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A5.2 requires the isolated PostgreSQL 17.12 scratch database';
  end if;

  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p')) <> 39 then
    raise exception 'A5.2 expected 39 public base tables after Phase06 schema replay';
  end if;
  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) <> 39 then
    raise exception 'A5.2 every public base table must have RLS enabled';
  end if;
  if (select count(*) from pg_policies where schemaname='public') <> 36 then
    raise exception 'A5.2 expected 36 public RLS policies';
  end if;
  if (select count(*) from pg_policies where schemaname='storage' and tablename='objects'
      and cmd='SELECT' and roles=array['authenticated']::name[]) <> 5 then
    raise exception 'A5.2 Storage SELECT policy count unexpectedly changed';
  end if;

  if exists (
    select 1 from unnest(array[
      'wallets','wallet_transactions','payment_methods','exchange_rate_quotes',
      'deposit_requests','withdrawal_requests','pro_campaign_requests'
    ]) as t(name)
    where to_regclass('public.' || t.name) is not null
  ) then
    raise exception 'A5.2 finance/Pro request tables must remain absent';
  end if;

  if to_regclass('public.campaigns') is null
     or to_regclass('public.campaign_targeting') is null
     or to_regclass('public.pro_campaign_details') is null
     or to_regclass('public.task_reservations') is null
     or to_regclass('public.task_submissions') is null
     or to_regclass('public.task_reviews') is null
     or to_regclass('public.task_issue_reports') is null
     or to_regclass('public.campaign_events') is null
     or to_regclass('public.network_account_screenshots') is null then
    raise exception 'A5.2 one or more expected non-financial Phase06 schema tables are missing';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='campaigns'
      and column_name='charge_transaction_id' and data_type='uuid' and is_nullable='NO'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='task_submissions'
      and column_name='reward_transaction_id' and data_type='uuid' and is_nullable='YES'
  ) then
    raise exception 'A5.2 legacy reference UUID columns were not preserved';
  end if;

  select count(*) into v_fk_count
  from pg_constraint c
  join pg_class t on t.oid=c.conrelid
  join pg_namespace n on n.oid=t.relnamespace
  where n.nspname='public' and c.contype='f'
    and c.confrelid=to_regclass('public.wallet_transactions');
  if v_fk_count <> 0 then
    raise exception 'A5.2 wallet_transactions foreign keys remain in the finance-excluded schema';
  end if;

  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','private') and p.prokind='f'
        and p.proname like 'admin\_%' escape '\'
        and (has_function_privilege('anon',p.oid,'EXECUTE')
          or has_function_privilege('authenticated',p.oid,'EXECUTE')
          or has_function_privilege('service_role',p.oid,'EXECUTE'))) <> 0 then
    raise exception 'A5.2 Admin API EXECUTE matrix is not fully closed';
  end if;

  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and has_function_privilege('authenticated',p.oid,'EXECUTE');
  if v_count <> 3 then
    raise exception 'A5.2 authenticated private helper allow-list changed: %',v_count;
  end if;

  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public'
    and has_function_privilege('service_role',p.oid,'EXECUTE')
    and p.proname=any(array[
      'service_is_account_active','service_get_verification_request',
      'service_record_verification_attempt','issue_verification_code',
      'escalate_verification_to_manual_review','is_screenshot_duplicate',
      'record_network_account_screenshot','expire_verification_requests'
    ]);
  if v_count <> 8 then
    raise exception 'A5.2 expected exactly eight narrow service-only verification RPC grants; found %',v_count;
  end if;

  if (select count(*) from public.admin_roles) <> 4
     or (select count(*) from public.admin_permissions) <> 49
     or (select count(*) from public.admin_role_permissions) <> 89
     or (select count(*) from public.admin_user_roles) <> 0 then
    raise exception 'A5.2 Admin catalogue/assignment invariants changed unexpectedly';
  end if;

  if (select count(*) from auth.users) <> 0
     or (select count(*) from public.profiles) <> 0
     or (select count(*) from public.user_roles) <> 0
     or (select count(*) from public.campaigns) <> 0
     or (select count(*) from public.campaign_targeting) <> 0
     or (select count(*) from public.pro_campaign_details) <> 0
     or (select count(*) from public.task_reservations) <> 0
     or (select count(*) from public.task_submissions) <> 0
     or (select count(*) from public.task_reviews) <> 0
     or (select count(*) from public.task_issue_reports) <> 0
     or (select count(*) from public.campaign_events) <> 0
     or (select count(*) from public.network_account_screenshots) <> 0
     or (select count(*) from storage.objects) <> 0 then
    raise exception 'A5.2 synthetic Auth/profile/campaign/task/event/Storage fixture persisted';
  end if;

  if has_function_privilege('authenticated','public.admin_dashboard_stats()','EXECUTE')
     or has_function_privilege('authenticated','public.admin_list_campaigns(text,text,text,integer,integer)','EXECUTE')
     or has_function_privilege('authenticated','public.admin_get_campaign(uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.admin_decide_verification(uuid,text,text,boolean,boolean,integer,text)','EXECUTE') then
    raise exception 'A5.2 an Admin RPC is unexpectedly API-executable';
  end if;
end;
$a52_final$;
