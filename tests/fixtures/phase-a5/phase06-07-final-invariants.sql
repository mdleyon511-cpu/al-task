-- Phase A5: final disposable PostgreSQL 17.12 finance-excluded Phase06/07 invariants.
-- Structural and privilege checks only; no Auth identities, campaign/task/support data or money movement.
do $a5_final$
declare
  v_count integer;
  v_not_null boolean;
begin
  if current_database() <> 'al_task_a5_scratch' then
    raise exception 'A5 final invariant: wrong database target';
  end if;
  if current_setting('server_version_num') <> '170012' then
    raise exception 'A5 final invariant: PostgreSQL 17.12 is required';
  end if;

  select count(*) into v_count
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p');
  if v_count <> 40 then
    raise exception 'A5 expected 40 public base tables, found %', v_count;
  end if;

  select count(*) into v_count
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity;
  if v_count <> 40 then
    raise exception 'A5 expected RLS on all 40 public base tables, found %', v_count;
  end if;

  select count(*) into v_count from pg_policies where schemaname = 'public';
  if v_count <> 38 then
    raise exception 'A5 expected 38 finance-excluded public policies, found %', v_count;
  end if;

  if exists (
    select 1 from unnest(array[
      'wallets','wallet_transactions','payment_methods',
      'exchange_rate_quotes','deposit_requests','withdrawal_requests'
    ]) as excluded(name)
    where to_regclass(format('public.%I', excluded.name)) is not null
  ) then
    raise exception 'A5 finance exclusion failed: a finance table exists';
  end if;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any(array[
        'launch_campaign','complete_automatic_review',
        'admin_review_submission','admin_review_queue_submission',
        'admin_review_pro_campaign_request','admin_dashboard_stats',
        'create_deposit_request','admin_review_deposit','request_withdrawal',
        'admin_complete_withdrawal','admin_reject_withdrawal','admin_adjust_wallet'
      ])
  ) then
    raise exception 'A5 finance exclusion failed: a wallet/charge or omitted RPC exists';
  end if;

  if to_regprocedure('private.apply_wallet_transaction(uuid,text,numeric,numeric,text,text,uuid,text,uuid)') is not null
     or to_regprocedure('private.finalize_submission(uuid,public.submission_status,boolean,public.review_type,uuid,text,jsonb)') is not null then
    raise exception 'A5 finance exclusion failed: wallet/submission ledger helper exists';
  end if;

  if to_regprocedure('public.create_pro_campaign_request(public.pro_campaign_category,text,text,text,text,integer,uuid)') is null
     or to_regprocedure('public.search_available_tasks(text,text,text,integer,integer)') is null
     or to_regprocedure('public.get_task_details(uuid)') is null
     or to_regprocedure('public.cancel_task_reservation(uuid)') is null then
    raise exception 'A5 expected non-financial Phase06 RPC is missing';
  end if;

  -- Exact Phase02 task lifecycle functions are imported from the mixed business
  -- migration as individual reviewed extracts; wallet/charge/reward functions are not.
  if to_regprocedure('private.close_campaign(uuid,public.campaign_status,text)') is null
     or to_regprocedure('public.cancel_campaign(uuid)') is null
     or to_regprocedure('public.admin_cancel_campaign(uuid,text)') is null
     or to_regprocedure('public.get_available_tasks(integer,integer)') is null
     or to_regprocedure('public.reserve_task(uuid)') is null
     or to_regprocedure('public.submit_task(uuid,text,text)') is null
     or to_regprocedure('public.report_task_issue(uuid,public.task_issue_category,text)') is null
     or to_regprocedure('public.get_my_tasks()') is null then
    raise exception 'A5 safe Phase02 task lifecycle RPC is missing';
  end if;

  if has_function_privilege('anon', 'public.reserve_task(uuid)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.reserve_task(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.submit_task(uuid,text,text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.submit_task(uuid,text,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.report_task_issue(uuid,public.task_issue_category,text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.report_task_issue(uuid,public.task_issue_category,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.close_campaign(uuid,public.campaign_status,text)', 'EXECUTE') then
    raise exception 'A5 task lifecycle RPC/helper EXECUTE boundary is incorrect';
  end if;

  if has_function_privilege('anon', 'public.admin_cancel_campaign(uuid,text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.admin_cancel_campaign(uuid,text)', 'EXECUTE') then
    raise exception 'A5 Admin cancel RPC EXECUTE boundary is incorrect';
  end if;

  if has_function_privilege('anon', 'public.search_available_tasks(text,text,text,integer,integer)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.search_available_tasks(text,text,text,integer,integer)', 'EXECUTE') then
    raise exception 'A5 task-search EXECUTE boundary is incorrect';
  end if;

  if has_function_privilege('anon', 'public.create_pro_campaign_request(public.pro_campaign_category,text,text,text,text,integer,uuid)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.create_pro_campaign_request(public.pro_campaign_category,text,text,text,text,integer,uuid)', 'EXECUTE') then
    raise exception 'A5 Pro request EXECUTE boundary is incorrect';
  end if;

  if to_regclass('public.campaigns') is null
     or to_regclass('public.campaign_targeting') is null
     or to_regclass('public.pro_campaign_details') is null
     or to_regclass('public.task_reservations') is null
     or to_regclass('public.task_submissions') is null
     or to_regclass('public.task_reviews') is null
     or to_regclass('public.task_issue_reports') is null
     or to_regclass('public.campaign_events') is null
     or to_regclass('public.network_account_screenshots') is null
     or to_regclass('public.pro_campaign_requests') is null then
    raise exception 'A5 Phase06 application table is missing';
  end if;

  select a.attnotnull into v_not_null
  from pg_attribute a
  where a.attrelid = 'public.campaigns'::regclass
    and a.attname = 'charge_transaction_id'
    and a.attnum > 0 and not a.attisdropped;
  if v_not_null is distinct from false then
    raise exception 'A5 scratch adaptation must make campaigns.charge_transaction_id nullable';
  end if;

  select a.attnotnull into v_not_null
  from pg_attribute a
  where a.attrelid = 'public.task_submissions'::regclass
    and a.attname = 'reward_transaction_id'
    and a.attnum > 0 and not a.attisdropped;
  if v_not_null is distinct from false then
    raise exception 'A5 reward_transaction_id must remain nullable for unpaid scratch rows';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.task_submissions'::regclass
      and conname = 'ts_paid_has_credit'
      and pg_get_constraintdef(oid) ilike '%reward_transaction_id IS NOT NULL%'
  ) then
    raise exception 'A5 paid-submission ledger invariant was weakened or lost';
  end if;

  if to_regclass('public.support_tickets') is null
     or to_regclass('public.support_messages') is null
     or to_regclass('public.support_internal_notes') is null
     or to_regclass('public.support_attachments') is null
     or to_regclass('public.support_ticket_events') is null then
    raise exception 'A5 Phase07 support tables are incomplete';
  end if;

  select count(*) into v_count
  from pg_policies
  where schemaname = 'public'
    and tablename in ('support_internal_notes','support_attachments','support_ticket_events');
  if v_count <> 4 then
    raise exception 'A5 expected four narrowly-scoped Phase07 support SELECT policies, found %', v_count;
  end if;

  if has_table_privilege('authenticated', 'public.support_tickets', 'SELECT')
     or has_table_privilege('authenticated', 'public.support_tickets', 'INSERT')
     or has_table_privilege('authenticated', 'public.support_messages', 'SELECT')
     or has_table_privilege('authenticated', 'public.support_messages', 'INSERT')
     or has_table_privilege('authenticated', 'public.support_internal_notes', 'SELECT')
     or has_table_privilege('authenticated', 'public.support_attachments', 'SELECT')
     or has_table_privilege('authenticated', 'public.support_ticket_events', 'SELECT') then
    raise exception 'A5 authenticated has an unexpected direct support-table grant';
  end if;

  if has_function_privilege('anon', 'public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.support_log_event(uuid,text,text,text,text,text,uuid,jsonb)', 'EXECUTE') then
    raise exception 'A5 Phase07 support RPC/helper EXECUTE boundary is incorrect';
  end if;

  if not exists (select 1 from public.admin_permissions where code = 'pro_campaigns.review')
     or (select count(*) from public.admin_permissions
         where code = any(array[
           'support.view','support.reply','support.manage_status','support.assign',
           'support.priority','support.notes','support.audit','support.reopen'
         ])) <> 8 then
    raise exception 'A5 Phase06/07 permission catalogue additions are incomplete';
  end if;

  if not exists (
    select 1 from public.admin_role_permissions arp
    join public.admin_roles r on r.id = arp.role_id
    join public.admin_permissions p on p.id = arp.permission_id
    where r.code = 'super_admin' and p.code = 'support.audit'
  ) or not exists (
    select 1 from public.admin_role_permissions arp
    join public.admin_roles r on r.id = arp.role_id
    join public.admin_permissions p on p.id = arp.permission_id
    where r.code = 'support_admin' and p.code = 'support.view'
  ) then
    raise exception 'A5 expected support permission-role links are missing';
  end if;

  if (select count(*) from public.admin_roles) <> 4 then
    raise exception 'A5 unexpectedly changed the four-role catalogue';
  end if;

  if (select count(*) from auth.users) <> 0
     or (select count(*) from public.profiles) <> 0
     or (select count(*) from public.admin_user_roles) <> 0 then
    raise exception 'A5 scratch replay persisted Auth/profile/Admin identity fixtures';
  end if;

  if (select count(*) from public.campaigns) <> 0
     or (select count(*) from public.campaign_targeting) <> 0
     or (select count(*) from public.pro_campaign_details) <> 0
     or (select count(*) from public.task_reservations) <> 0
     or (select count(*) from public.task_submissions) <> 0
     or (select count(*) from public.task_reviews) <> 0
     or (select count(*) from public.task_issue_reports) <> 0
     or (select count(*) from public.campaign_events) <> 0
     or (select count(*) from public.network_account_screenshots) <> 0
     or (select count(*) from public.pro_campaign_requests) <> 0 then
    raise exception 'A5 scratch replay left application task/campaign fixtures behind';
  end if;

  if (select count(*) from public.support_tickets) <> 0
     or (select count(*) from public.support_messages) <> 0
     or (select count(*) from public.support_internal_notes) <> 0
     or (select count(*) from public.support_attachments) <> 0
     or (select count(*) from public.support_ticket_events) <> 0 then
    raise exception 'A5 scratch replay left support fixtures behind';
  end if;

  if (select count(*) from public.admin_activity_logs) <> 0 then
    raise exception 'A5 scratch replay left Admin audit fixtures behind';
  end if;

  if (select count(*) from storage.buckets) <> 3
     or exists (select 1 from storage.buckets where public)
     or exists (select 1 from storage.buckets where id = 'deposit-proofs')
     or (select count(*) from storage.objects) <> 0 then
    raise exception 'A5 Storage boundary changed or a physical object was created';
  end if;

  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','private')
    and p.prosecdef
    and not exists (
      select 1 from unnest(coalesce(p.proconfig, array[]::text[])) setting
      where setting like 'search_path=%'
    );
  if v_count <> 0 then
    raise exception 'A5 SECURITY DEFINER function(s) are missing pinned search_path: %', v_count;
  end if;
end;
$a5_final$;
