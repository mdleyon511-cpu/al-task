-- A5 after-rollback invariant gate.
-- Rollback must restore Phase02 base objects without reopening A3-sensitive API access.
do $a5_post_rollback$
declare
  v_count integer;
begin
  if to_regclass('public.campaigns') is null
     or to_regclass('public.task_submissions') is null
     or to_regclass('public.support_tickets') is null
     or to_regclass('public.support_messages') is null then
    raise exception 'A5 post-rollback: Phase02 base task/support tables were removed';
  end if;

  if to_regclass('public.network_account_screenshots') is not null
     or to_regclass('public.campaign_events') is not null
     or to_regclass('public.pro_campaign_requests') is not null
     or to_regclass('private.rate_limits') is not null
     or to_regclass('public.support_internal_notes') is not null
     or to_regclass('public.support_attachments') is not null
     or to_regclass('public.support_ticket_events') is not null then
    raise exception 'A5 post-rollback: Phase06/07 add-on table remains';
  end if;

  if to_regprocedure('public.search_available_tasks(text,text,text,integer,integer)') is not null
     or to_regprocedure('public.get_task_details(uuid)') is not null
     or to_regprocedure('public.cancel_task_reservation(uuid)') is not null
     or to_regprocedure('public.support_create_ticket(uuid,text,public.app_role,text,text,text,jsonb)') is not null
     or to_regprocedure('public.support_reply(uuid,text,text,jsonb)') is not null
     or to_regprocedure('public.support_close_ticket(uuid)') is not null
     or to_regprocedure('public.admin_support_add_note(uuid,text)') is not null then
    raise exception 'A5 post-rollback: a Phase06/07 add-on RPC remains';
  end if;

  if to_regprocedure('public.get_available_tasks(integer,integer)') is null
     or to_regprocedure('public.reserve_task(uuid)') is null
     or to_regprocedure('public.submit_task(uuid,text,text)') is null
     or to_regprocedure('public.report_task_issue(uuid,public.task_issue_category,text)') is null
     or to_regprocedure('public.get_my_tasks()') is null then
    raise exception 'A5 post-rollback: finance-excluded Phase02 base task RPC was removed';
  end if;

  if exists (select 1 from public.admin_permissions where code in (
      'pro_campaigns.review','support.manage_status','support.assign','support.priority',
      'support.notes','support.audit','support.reopen'
  )) then
    raise exception 'A5 post-rollback: Phase06/07 permission rows were not removed';
  end if;

  if (select count(*) from public.admin_roles) <> 4
     or (select count(*) from public.admin_permissions) <> 43
     or (select count(*) from public.admin_role_permissions) <> 77 then
    raise exception 'A5 post-rollback: base Admin catalogue counts were not restored';
  end if;

  if to_regclass('public.wallets') is not null
     or to_regclass('public.wallet_transactions') is not null
     or to_regclass('public.payment_methods') is not null
     or to_regclass('public.exchange_rate_quotes') is not null
     or to_regclass('public.deposit_requests') is not null
     or to_regclass('public.withdrawal_requests') is not null then
    raise exception 'A5 post-rollback: a finance table appeared';
  end if;

  if has_table_privilege('anon','public.support_tickets','SELECT')
     or has_table_privilege('authenticated','public.support_tickets','SELECT')
     or has_table_privilege('service_role','public.support_tickets','SELECT')
     or has_table_privilege('anon','public.support_messages','SELECT')
     or has_table_privilege('authenticated','public.support_messages','SELECT')
     or has_table_privilege('service_role','public.support_messages','SELECT') then
    raise exception 'A5 post-rollback: legacy support direct table access was reopened';
  end if;

  if not (select c.relrowsecurity from pg_class c where c.oid='public.support_tickets'::regclass)
     or not (select c.relrowsecurity from pg_class c where c.oid='public.support_messages'::regclass) then
    raise exception 'A5 post-rollback: legacy support tables do not retain RLS';
  end if;

  if has_column_privilege('authenticated','public.campaigns','charge_transaction_id','SELECT')
     or has_column_privilege('authenticated','public.campaigns','unspent_amount_at_close','SELECT')
     or has_column_privilege('authenticated','public.campaigns','worker_reward_snapshot','SELECT')
     or has_column_privilege('authenticated','public.campaigns','platform_commission_snapshot','SELECT')
     or has_column_privilege('authenticated','public.task_submissions','reward_transaction_id','SELECT') then
    raise exception 'A5 post-rollback: safe campaign/task column allow-list was not preserved';
  end if;

  select count(*) into v_count
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity;
  if v_count <> 0 then
    raise exception 'A5 post-rollback: % public tables have RLS disabled',v_count;
  end if;

  if not exists (select 1 from pg_enum e join pg_type t on t.oid=e.enumtypid
     join pg_namespace n on n.oid=t.typnamespace
     where n.nspname='public' and t.typname='ticket_status' and e.enumlabel='in_progress')
     or not exists (select 1 from pg_enum e join pg_type t on t.oid=e.enumtypid
     join pg_namespace n on n.oid=t.typnamespace
     where n.nspname='public' and t.typname='ticket_status' and e.enumlabel='resolved') then
    raise exception 'A5 post-rollback: additive Phase07 enum values unexpectedly disappeared';
  end if;
end;
$a5_post_rollback$;
