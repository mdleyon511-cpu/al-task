-- A5.3 Phase02 non-financial Worker task lifecycle RPC regression.
-- Synthetic Auth/profile/campaign/task data only; no wallet ledger, Storage object or real proof.
-- All fixtures are removed by the final ROLLBACK.
begin;

do $preflight$
begin
  if current_database() <> 'al_task_a4_scratch'
     or current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A5.3 requires the isolated PostgreSQL 17.12 scratch database';
  end if;
  if to_regclass('public.wallet_transactions') is not null
     or to_regclass('public.wallets') is not null
     or to_regprocedure('private.apply_wallet_transaction(uuid,text,numeric,numeric,text,text,uuid,text,uuid)') is not null
     or to_regprocedure('private.finalize_submission(uuid,public.submission_status,boolean,public.review_type,uuid,text,jsonb)') is not null then
    raise exception 'A5.3 preflight found a wallet/settlement dependency';
  end if;
end;
$preflight$;

set local session_replication_role = replica;
insert into auth.users (id,aud,role,email,created_at,updated_at,is_sso_user,is_anonymous)
select
  ('a5300000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
  'authenticated','authenticated',
  'a53-user-' || i::text || '@example.invalid',
  now(),now(),false,false
from generate_series(1,13) as i;

insert into public.profiles(id,username,account_status)
select
  ('a5300000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
  'a53_user_' || i::text,
  'active'
from generate_series(1,13) as i;

insert into public.user_roles(user_id,role)
select
  ('a5300000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
  case when i=1 then 'advertiser'::public.app_role else 'worker'::public.app_role end
from generate_series(1,13) as i;
set local session_replication_role = origin;

-- Two unpublished synthetic Pro campaigns with no service/network and no charge path.
insert into public.campaigns (
  id,advertiser_id,campaign_type,review_mode,target_url,quantity_total,submitted_count,
  budget_total,advertiser_price_snapshot,worker_reward_snapshot,platform_commission_snapshot,
  instructions_snapshot,charge_transaction_id
) values
(
  'a5310000-0000-4000-8000-000000000001',
  'a5300000-0000-4000-8000-000000000001',
  'pro','manual','https://example.invalid/a53-submit',1,0,
  0.05000000,50,20,30,'A5.3 synthetic task submission only.',
  'a5320000-0000-4000-8000-000000000001'
),
(
  'a5310000-0000-4000-8000-000000000002',
  'a5300000-0000-4000-8000-000000000001',
  'pro','manual','https://example.invalid/a53-report',12,0,
  0.60000000,50,20,30,'A5.3 synthetic task report only.',
  'a5320000-0000-4000-8000-000000000002'
);

insert into public.pro_campaign_details(campaign_id,category,title,description,proof_requirements)
values
(
  'a5310000-0000-4000-8000-000000000001',
  'app_testing','A5.3 submit-only schema fixture','Synthetic metadata, not a published task.',
  'No external work or evidence is required.'
),
(
  'a5310000-0000-4000-8000-000000000002',
  'survey','A5.3 report-only schema fixture','Synthetic metadata, not a published task.',
  'No external work or evidence is required.'
);

-- The advertiser cannot reserve their own campaign.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5300000-0000-4000-8000-000000000001',true);
do $own_campaign$
declare v_denied boolean := false;
begin
  begin
    perform public.reserve_task('a5310000-0000-4000-8000-000000000001');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A5.3 advertiser was able to reserve their own campaign'; end if;
end;
$own_campaign$;

-- Worker 2 reserves a single slot. A third-party worker cannot submit the reservation.
select set_config('request.jwt.claim.sub','a5300000-0000-4000-8000-000000000002',true);
do $reserve_submit$
declare
  v_reservation uuid;
  v_submission uuid;
  v_wrong_user_denied boolean := false;
  v_wrong_owner_path_denied boolean := false;
  v_wrong_reservation_path_denied boolean := false;
  v_missing_proof_denied boolean := false;
  v_submission_row public.task_submissions%rowtype;
  v_reservation_status public.reservation_status;
begin
  v_reservation := public.reserve_task('a5310000-0000-4000-8000-000000000001');
  if not exists (
    select 1 from public.task_reservations
    where id=v_reservation and worker_id='a5300000-0000-4000-8000-000000000002' and status='active'
  ) then raise exception 'A5.3 reserve_task did not create the worker-owned active reservation'; end if;

  begin
    perform public.submit_task(v_reservation,'','empty proof should be rejected');
  exception when check_violation then
    v_missing_proof_denied := true;
  end;
  if not v_missing_proof_denied then raise exception 'A5.3 submit_task accepted an empty proof path'; end if;

  -- Even an authenticated Worker calling the RPC directly cannot register
  -- another owner's object path or a path belonging to another reservation.
  begin
    perform public.submit_task(
      v_reservation,
      'a5300000-0000-4000-8000-000000000003/' || v_reservation::text || '/00000000-0000-4000-8000-000000000003.png',
      'wrong owner path'
    );
  exception when check_violation then
    if sqlerrm <> 'proof_screenshot_path_invalid' then raise; end if;
    v_wrong_owner_path_denied := true;
  end;
  if not v_wrong_owner_path_denied then raise exception 'A5.3 submit_task accepted a proof path owned by another user'; end if;

  begin
    perform public.submit_task(
      v_reservation,
      'a5300000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000099/00000000-0000-4000-8000-000000000002.png',
      'wrong reservation path'
    );
  exception when check_violation then
    if sqlerrm <> 'proof_screenshot_path_invalid' then raise; end if;
    v_wrong_reservation_path_denied := true;
  end;
  if not v_wrong_reservation_path_denied then raise exception 'A5.3 submit_task accepted a proof path for another reservation'; end if;

  perform set_config('request.jwt.claim.sub','a5300000-0000-4000-8000-000000000003',true);
  begin
    perform public.submit_task(
      v_reservation,
      'a5300000-0000-4000-8000-000000000003/' || v_reservation::text || '/00000000-0000-4000-8000-000000000003.png',
      'wrong owner'
    );
  exception when no_data_found then
    v_wrong_user_denied := true;
  end;
  if not v_wrong_user_denied then raise exception 'A5.3 another worker submitted someone else reservation'; end if;

  perform set_config('request.jwt.claim.sub','a5300000-0000-4000-8000-000000000002',true);
  v_submission := public.submit_task(v_reservation,
    'a5300000-0000-4000-8000-000000000002/' || v_reservation::text || '/00000000-0000-4000-8000-000000000002.png',
    'synthetic database-only proof path');

  select * into v_submission_row from public.task_submissions where id=v_submission;
  if not found
     or v_submission_row.worker_id <> 'a5300000-0000-4000-8000-000000000002'
     or v_submission_row.status <> 'pending'
     or v_submission_row.reward_transaction_id is not null
     or v_submission_row.proof_screenshot_path <> (
       'a5300000-0000-4000-8000-000000000002/' || v_reservation::text || '/00000000-0000-4000-8000-000000000002.png'
     ) then
    raise exception 'A5.3 submit_task created an incorrect or settled submission';
  end if;

  select status into v_reservation_status from public.task_reservations where id=v_reservation;
  if v_reservation_status <> 'completed' then
    raise exception 'A5.3 task reservation was not completed after proof submission';
  end if;

end;
$reserve_submit$;

-- Campaign rows are intentionally not directly readable by Worker sessions.
reset role;
do $submit_campaign_owner_check$
declare v_campaign public.campaigns%rowtype;
begin
  select * into v_campaign from public.campaigns where id='a5310000-0000-4000-8000-000000000001';
  if v_campaign.status <> 'completed' or v_campaign.submitted_count <> 1 then
    raise exception 'A5.3 campaign submitted_count/status was not updated atomically';
  end if;
end;
$submit_campaign_owner_check$;

-- Workers 3 and 13 take two reservations on the report-only campaign.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5300000-0000-4000-8000-000000000003',true);
do $report_reserve$
declare v_res uuid;
begin
  v_res := public.reserve_task('a5310000-0000-4000-8000-000000000002');
  if not exists (select 1 from public.task_reservations where id=v_res and status='active') then
    raise exception 'A5.3 first report campaign reservation missing';
  end if;
end;
$report_reserve$;
select set_config('request.jwt.claim.sub','a5300000-0000-4000-8000-000000000013',true);
do $observer_reserve$
begin
  perform public.reserve_task('a5310000-0000-4000-8000-000000000002');
end;
$observer_reserve$;

-- Ten unique reporters trigger campaign removal. Each report is an internal AL Task issue report.
do $ten_reports$
declare
  v_uid uuid;
  v_idx integer := 0;
  v_report uuid;
  v_duplicate_denied boolean := false;
begin
  for v_uid in
    select ('a5300000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid
    from generate_series(3,12) as i
    order by 1
  loop
    perform set_config('request.jwt.claim.sub',v_uid::text,true);
    v_report := public.report_task_issue(
      'a5310000-0000-4000-8000-000000000002',
      'other'::public.task_issue_category,
      'Synthetic A5.3 internal campaign report #' || (v_idx+1)::text
    );
    if v_report is null then raise exception 'A5.3 report_task_issue returned no report id'; end if;
    if v_idx = 0 then
      begin
        perform public.report_task_issue(
          'a5310000-0000-4000-8000-000000000002',
          'other'::public.task_issue_category,
          'duplicate report should be rejected'
        );
      exception when unique_violation then
        v_duplicate_denied := true;
      end;
      if not v_duplicate_denied then raise exception 'A5.3 duplicate report was accepted'; end if;
    end if;
    v_idx := v_idx + 1;
  end loop;
  if v_idx <> 10 then raise exception 'A5.3 expected ten unique reports; found %',v_idx; end if;
end;
$ten_reports$;

-- Inspect campaign closure/event internals as the database owner, not from a Worker session.
reset role;
do $report_close$
declare
  v_status public.campaign_status;
  v_unspent numeric;
  v_details jsonb;
  v_released integer;
  v_cancelled integer;
begin
  select status,unspent_amount_at_close into v_status,v_unspent
  from public.campaigns where id='a5310000-0000-4000-8000-000000000002';
  if v_status <> 'removed_multiple_reports' or v_unspent is not null then
    raise exception 'A5.3 ten-report removal did not close without financial close analytics';
  end if;

  select count(*) filter(where status='released'),
         count(*) filter(where status='cancelled')
    into v_released,v_cancelled
  from public.task_reservations
  where campaign_id='a5310000-0000-4000-8000-000000000002';
  if v_released <> 1 or v_cancelled <> 1 then
    raise exception 'A5.3 report/closure did not release reporter and cancel the other active reservation (released %, cancelled %)',v_released,v_cancelled;
  end if;

  select details into v_details from public.campaign_events
  where campaign_id='a5310000-0000-4000-8000-000000000002'
    and event_type='removed_multiple_reports';
  if v_details is null or (v_details->>'distinct_reports')::integer <> 10
     or v_details ? 'unspent_amount' or v_details ? 'wallet' or v_details ? 'transaction_id' then
    raise exception 'A5.3 campaign removal event contains missing report count or excluded financial details';
  end if;
end;
$report_close$;

-- The owner-context ACL checks confirm that these three RPCs are only for authenticated sessions.
do $acl$
declare v_count integer;
begin
  if not has_function_privilege('authenticated','public.reserve_task(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.submit_task(uuid,text,text)','EXECUTE')
     or not has_function_privilege('authenticated','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE') then
    raise exception 'A5.3 authenticated task RPC grants are missing';
  end if;
  if has_function_privilege('anon','public.reserve_task(uuid)','EXECUTE')
     or has_function_privilege('service_role','public.reserve_task(uuid)','EXECUTE')
     or has_function_privilege('anon','public.submit_task(uuid,text,text)','EXECUTE')
     or has_function_privilege('service_role','public.submit_task(uuid,text,text)','EXECUTE')
     or has_function_privilege('anon','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE')
     or has_function_privilege('service_role','public.report_task_issue(uuid,public.task_issue_category,text)','EXECUTE') then
    raise exception 'A5.3 a Worker task RPC is executable by anon or service_role';
  end if;

  if has_function_privilege('authenticated','private.require_active_user()','EXECUTE')
     or has_function_privilege('authenticated','private.close_campaign(uuid,public.campaign_status,text)','EXECUTE')
     or has_function_privilege('service_role','private.close_campaign(uuid,public.campaign_status,text)','EXECUTE') then
    raise exception 'A5.3 an internal task helper became API/service-role executable';
  end if;

  select count(*) into v_count
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','private') and p.prokind='f'
    and p.proname like 'admin\_%' escape '\'
    and (has_function_privilege('anon',p.oid,'EXECUTE')
      or has_function_privilege('authenticated',p.oid,'EXECUTE')
      or has_function_privilege('service_role',p.oid,'EXECUTE'));
  if v_count <> 0 then
    raise exception 'A5.3 % Admin functions remain API-executable',v_count;
  end if;

  if to_regclass('public.wallets') is not null
     or to_regclass('public.wallet_transactions') is not null
     or to_regprocedure('private.apply_wallet_transaction(uuid,text,numeric,numeric,text,text,uuid,text,uuid)') is not null
     or to_regprocedure('private.finalize_submission(uuid,public.submission_status,boolean,public.review_type,uuid,text,jsonb)') is not null then
    raise exception 'A5.3 a wallet or reward-settlement dependency was imported';
  end if;
  if (select count(*) from storage.objects) <> 0 then
    raise exception 'A5.3 a real Storage object was uploaded in the database test';
  end if;
end;
$acl$;

rollback;
