-- A5.2 Phase06 campaign/task schema-only regression.
-- Synthetic Auth/profile/campaign/task fixtures. No wallet ledger or transaction is created.
-- The entire transaction is rolled back.
begin;

do $preflight$
begin
  if current_database() <> 'al_task_a4_scratch'
     or current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A5.2 test requires the isolated PostgreSQL 17.12 scratch database';
  end if;
  if to_regclass('public.wallet_transactions') is not null
     or to_regclass('public.wallets') is not null
     or to_regclass('public.pro_campaign_requests') is not null then
    raise exception 'A5.2 test preflight found an excluded finance/Pro-request table';
  end if;
  if exists (
    select 1 from auth.users
    where id in (
      'a5200000-0000-4000-8000-000000000001',
      'a5200000-0000-4000-8000-000000000002',
      'a5200000-0000-4000-8000-000000000003',
      'a5200000-0000-4000-8000-000000000004'
    )
  ) then
    raise exception 'A5.2 fixture UUID collision in auth.users';
  end if;
end;
$preflight$;

set local session_replication_role = replica;

insert into auth.users (id,aud,role,email,created_at,updated_at,is_sso_user,is_anonymous) values
  ('a5200000-0000-4000-8000-000000000001','authenticated','authenticated','a52-advertiser@example.invalid',now(),now(),false,false),
  ('a5200000-0000-4000-8000-000000000002','authenticated','authenticated','a52-worker-1@example.invalid',now(),now(),false,false),
  ('a5200000-0000-4000-8000-000000000003','authenticated','authenticated','a52-worker-2@example.invalid',now(),now(),false,false),
  ('a5200000-0000-4000-8000-000000000004','authenticated','authenticated','a52-worker-3@example.invalid',now(),now(),false,false);

insert into public.profiles(id,username,account_status) values
  ('a5200000-0000-4000-8000-000000000001','a52_advertiser','active'),
  ('a5200000-0000-4000-8000-000000000002','a52_worker_1','active'),
  ('a5200000-0000-4000-8000-000000000003','a52_worker_2','active'),
  ('a5200000-0000-4000-8000-000000000004','a52_worker_3','active');

insert into public.user_roles(user_id,role) values
  ('a5200000-0000-4000-8000-000000000001','advertiser'),
  ('a5200000-0000-4000-8000-000000000002','worker'),
  ('a5200000-0000-4000-8000-000000000003','worker'),
  ('a5200000-0000-4000-8000-000000000004','worker');

set local session_replication_role = origin;

-- The opaque charge reference is a dummy UUID, not a wallet transaction.
insert into public.campaigns (
  id, advertiser_id, campaign_type, review_mode, target_url, quantity_total, submitted_count,
  budget_total, advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot,
  instructions_snapshot, charge_transaction_id
) values (
  'a5210000-0000-4000-8000-000000000001',
  'a5200000-0000-4000-8000-000000000001',
  'pro','manual','https://example.invalid/a52-synthetic',2,0,
  0.10000000,50,20,30,
  'Synthetic schema-only campaign fixture; no external task is published.',
  'a5220000-0000-4000-8000-000000000001'
);

insert into public.pro_campaign_details (
  campaign_id, category, title, description, proof_requirements
) values (
  'a5210000-0000-4000-8000-000000000001',
  'instagram','A5.2 synthetic schema test','Synthetic campaign schema only.',
  'No real proof or external engagement is required.'
);

-- Two active reservations fill the two available slots.
insert into public.task_reservations (id,campaign_id,worker_id)
values
  ('a5230000-0000-4000-8000-000000000001','a5210000-0000-4000-8000-000000000001','a5200000-0000-4000-8000-000000000002'),
  ('a5230000-0000-4000-8000-000000000002','a5210000-0000-4000-8000-000000000001','a5200000-0000-4000-8000-000000000003');

-- A third worker cannot reserve a slot beyond the database-enforced campaign capacity.
do $capacity$
declare v_denied boolean := false;
begin
  begin
    insert into public.task_reservations (id,campaign_id,worker_id)
    values ('a5230000-0000-4000-8000-000000000003',
            'a5210000-0000-4000-8000-000000000001',
            'a5200000-0000-4000-8000-000000000004');
  exception when check_violation then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'A5.2 capacity guard accepted a reservation beyond the campaign quantity';
  end if;
end;
$capacity$;

-- The campaign event is append-only and contains no unspent/ledger amount details.
do $event$
declare v_details jsonb;
begin
  select details into v_details from public.campaign_events
   where campaign_id='a5210000-0000-4000-8000-000000000001' and event_type='launched';
  if v_details is null then
    raise exception 'A5.2 campaign launch event was not recorded';
  end if;
  if v_details ? 'unspent_amount' or v_details ? 'wallet' or v_details ? 'transaction_id' then
    raise exception 'A5.2 campaign event contains an excluded finance field';
  end if;
end;
$event$;

-- Authenticated campaign owner can read safe columns and own event history,
-- but cannot read campaign budget, price, ledger reference or commission snapshots.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5200000-0000-4000-8000-000000000001',true);

do $owner_read$
declare v_count integer;
begin
  select count(id) into v_count from public.campaigns
   where id='a5210000-0000-4000-8000-000000000001';
  if v_count <> 1 then raise exception 'A5.2 advertiser cannot read own campaign row'; end if;

  select count(*) into v_count from public.campaign_events
   where campaign_id='a5210000-0000-4000-8000-000000000001';
  if v_count <> 1 then raise exception 'A5.2 advertiser cannot read own campaign event'; end if;

  select count(*) into v_count from public.task_reservations;
  if v_count <> 0 then raise exception 'A5.2 advertiser can read worker reservation rows'; end if;
end;
$owner_read$;
reset role;

-- A worker sees only their own reservation rows.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5200000-0000-4000-8000-000000000002',true);
do $worker_read$
declare v_count integer;
begin
  select count(*) into v_count from public.task_reservations;
  if v_count <> 1 then raise exception 'A5.2 worker cannot read exactly their own reservation'; end if;

  select count(id) into v_count from public.campaigns;
  if v_count <> 0 then raise exception 'A5.2 worker has direct campaign-table visibility'; end if;
end;
$worker_read$;
reset role;

-- ACL checks are read-only and run in the owner context.
do $acl$
declare v_count integer;
begin
  if has_column_privilege('authenticated','public.campaigns','budget_total','SELECT')
     or has_column_privilege('authenticated','public.campaigns','advertiser_price_snapshot','SELECT')
     or has_column_privilege('authenticated','public.campaigns','worker_reward_snapshot','SELECT')
     or has_column_privilege('authenticated','public.campaigns','platform_commission_snapshot','SELECT')
     or has_column_privilege('authenticated','public.campaigns','charge_transaction_id','SELECT')
     or has_column_privilege('authenticated','public.campaigns','unspent_amount_at_close','SELECT')
     or not has_column_privilege('authenticated','public.campaigns','target_url','SELECT') then
    raise exception 'A5.2 campaign non-financial column allow-list is incorrect';
  end if;

  if has_table_privilege('authenticated','public.campaigns','INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated','public.task_reservations','INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated','public.task_submissions','INSERT,UPDATE,DELETE')
     or has_table_privilege('service_role','public.campaigns','SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('service_role','public.task_submissions','SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('service_role','public.network_account_screenshots','SELECT')
     or has_table_privilege('service_role','public.campaign_events','SELECT') then
    raise exception 'A5.2 direct campaign/task/service-role table grants are too broad';
  end if;

  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private') and p.prokind='f'
    and p.proname like 'admin\_%' escape '\'
    and (has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('authenticated',p.oid,'EXECUTE')
      or has_function_privilege('service_role',p.oid,'EXECUTE'));
  if v_count <> 0 then
    raise exception 'A5.2 % Admin functions remain API-executable',v_count;
  end if;

  if not has_function_privilege('authenticated','public.search_available_tasks(text,text,text,integer,integer)','EXECUTE')
     or not has_function_privilege('authenticated','public.get_task_details(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.cancel_task_reservation(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.get_my_worker_stats()','EXECUTE') then
    raise exception 'A5.2 expected non-financial worker task RPC grants are missing';
  end if;

  if to_regprocedure('private.finalize_submission(uuid,public.submission_status,boolean,public.review_type,uuid,text,jsonb)') is not null
     or to_regprocedure('private.apply_wallet_transaction(uuid,text,numeric,numeric,text,text,uuid,text,uuid)') is not null
     or to_regprocedure('public.admin_dashboard_stats()') is not null
     or to_regprocedure('public.get_my_campaign_stats(uuid)') is not null
     or to_regprocedure('public.create_pro_campaign_request(public.pro_campaign_category,text,text,text,text,integer,uuid)') is not null
     or to_regprocedure('public.admin_review_pro_campaign_request(uuid,boolean,text)') is not null
     or to_regprocedure('public.admin_review_queue_submission(uuid,boolean,text)') is not null then
    raise exception 'A5.2 excluded settlement/finance/Admin dependency RPC exists';
  end if;
end;
$acl$;

rollback;
