-- A5 before-rollback invariant gate. Run after the synthetic regression transaction has rolled back.
do $a5_pre_rollback$
declare
  v_count integer;
begin
  if to_regclass('public.campaigns') is null
     or to_regclass('public.task_reservations') is null
     or to_regclass('public.task_submissions') is null
     or to_regclass('public.support_tickets') is null
     or to_regclass('public.support_messages') is null
     or to_regclass('public.support_internal_notes') is null
     or to_regclass('public.support_attachments') is null
     or to_regclass('public.support_ticket_events') is null
     or to_regclass('public.campaign_events') is null
     or to_regclass('public.pro_campaign_requests') is null then
    raise exception 'A5 pre-rollback schema inventory is incomplete';
  end if;

  select count(*) into v_count
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity;
  if v_count <> 0 then
    raise exception 'A5 pre-rollback: % public application tables have RLS disabled', v_count;
  end if;

  if (select count(*) from public.admin_roles) <> 4 then
    raise exception 'A5 pre-rollback: Admin role catalogue changed unexpectedly';
  end if;

  if not exists (select 1 from public.admin_permissions where code = 'pro_campaigns.review')
     or not exists (select 1 from public.admin_permissions where code = 'support.notes')
     or not exists (select 1 from public.admin_permissions where code = 'support.manage_status')
     or not exists (select 1 from public.admin_role_permissions arp
       join public.admin_roles r on r.id = arp.role_id
       join public.admin_permissions p on p.id = arp.permission_id
       where r.code = 'support_admin' and p.code = 'support.notes') then
    raise exception 'A5 pre-rollback: Phase06/07 permission catalogue/assignment is incomplete';
  end if;

  if to_regclass('public.wallets') is not null
     or to_regclass('public.wallet_transactions') is not null
     or to_regclass('public.payment_methods') is not null
     or to_regclass('public.exchange_rate_quotes') is not null
     or to_regclass('public.deposit_requests') is not null
     or to_regclass('public.withdrawal_requests') is not null then
    raise exception 'A5 pre-rollback: finance table present in finance-excluded schema';
  end if;

  if to_regprocedure('public.launch_campaign(uuid,text,integer,text,text,public.gender_type,uuid)') is not null
     or to_regprocedure('public.admin_review_queue_submission(uuid,boolean,text)') is not null
     or to_regprocedure('public.admin_review_pro_campaign_request(uuid,boolean,text)') is not null
     or to_regprocedure('public.admin_dashboard_stats()') is not null
     or to_regprocedure('public.admin_get_campaign(uuid)') is not null
     or to_regprocedure('public.get_my_campaign_stats(uuid)') is not null
     or to_regprocedure('public.create_deposit_request(uuid,numeric,text,uuid,text,text)') is not null
     or to_regprocedure('public.request_withdrawal(uuid,numeric,text,uuid)') is not null
     or to_regprocedure('private.apply_wallet_transaction(uuid,numeric,text,text,jsonb)') is not null then
    raise exception 'A5 pre-rollback: excluded finance/payment/reward function is present';
  end if;

  if not has_function_privilege('authenticated','public.reserve_task(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.submit_task(uuid,text,text)','EXECUTE')
     or not has_function_privilege('authenticated','public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.admin_support_add_note(uuid,text)','EXECUTE')
     or has_function_privilege('anon','public.reserve_task(uuid)','EXECUTE')
     or has_function_privilege('anon','public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)','EXECUTE') then
    raise exception 'A5 pre-rollback RPC allow-list/deny-list is incorrect';
  end if;

  if has_column_privilege('authenticated','public.campaigns','charge_transaction_id','SELECT')
     or has_column_privilege('authenticated','public.campaigns','unspent_amount_at_close','SELECT')
     or has_column_privilege('authenticated','public.campaigns','worker_reward_snapshot','SELECT')
     or has_column_privilege('authenticated','public.campaigns','platform_commission_snapshot','SELECT')
     or has_column_privilege('authenticated','public.task_submissions','reward_transaction_id','SELECT') then
    raise exception 'A5 pre-rollback: campaign/task sensitive transaction columns are exposed';
  end if;

  if has_table_privilege('service_role','public.campaigns','SELECT')
     or has_table_privilege('service_role','public.task_submissions','SELECT')
     or has_table_privilege('service_role','public.campaign_events','SELECT')
     or has_table_privilege('service_role','public.pro_campaign_requests','SELECT')
     or has_table_privilege('service_role','public.support_tickets','SELECT')
     or has_table_privilege('service_role','public.support_messages','SELECT')
     or has_table_privilege('service_role','public.support_internal_notes','SELECT')
     or has_table_privilege('service_role','public.support_attachments','SELECT')
     or has_table_privilege('service_role','public.support_ticket_events','SELECT') then
    raise exception 'A5 pre-rollback: service_role has unintended direct SELECT on application tables';
  end if;

  if (select count(*) from auth.users) <> 0
     or (select count(*) from public.admin_user_roles) <> 0
     or (select count(*) from public.campaigns) <> 0
     or (select count(*) from public.support_tickets) <> 0
     or (select count(*) from public.support_messages) <> 0
     or (select count(*) from public.support_internal_notes) <> 0
     or (select count(*) from public.support_attachments) <> 0
     or (select count(*) from public.support_ticket_events) <> 0 then
    raise exception 'A5 pre-rollback: synthetic regression rows were not fully rolled back';
  end if;

  select count(*) into v_count
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname in ('public','private') and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, array[]::text[])) s where s like 'search_path=%');
  if v_count <> 0 then
    raise exception 'A5 pre-rollback: % SECURITY DEFINER functions lack a pinned search_path',v_count;
  end if;
end;
$a5_pre_rollback$;
