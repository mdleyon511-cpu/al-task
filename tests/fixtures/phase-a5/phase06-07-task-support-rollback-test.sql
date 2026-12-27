-- Phase A5: functional task lifecycle + Support RPC integration test.
-- Synthetic identities and rows are created in a transaction and always rolled back.
-- A Pro request is represented by a manually staged Pro campaign with no effective network;
-- this test never calls Pro approval, campaign launch, wallet, payment or reward-credit RPCs.
begin;

do $a5_preflight$
begin
  if exists (
    select 1 from auth.users
    where id in (
      'f5a50000-0000-4000-8000-000000000001',
      'f5a50000-0000-4000-8000-000000000002',
      'f5a50000-0000-4000-8000-000000000003'
    )
  ) then
    raise exception 'A5 synthetic Auth UUID collision';
  end if;
  if not exists (select 1 from public.admin_roles where code='super_admin') then
    raise exception 'A5 requires the pre-existing Super Admin role definition';
  end if;
end;
$a5_preflight$;

insert into auth.users (id, aud, role, email)
values
  ('f5a50000-0000-4000-8000-000000000001','authenticated','authenticated','a5-advertiser@example.invalid'),
  ('f5a50000-0000-4000-8000-000000000002','authenticated','authenticated','a5-worker@example.invalid'),
  ('f5a50000-0000-4000-8000-000000000003','authenticated','authenticated','a5-admin@example.invalid');

insert into public.profiles (id, username, account_status)
values
  ('f5a50000-0000-4000-8000-000000000001','a5_advertiser','active'),
  ('f5a50000-0000-4000-8000-000000000002','a5_worker','active'),
  ('f5a50000-0000-4000-8000-000000000003','a5_scratch_admin','active');

insert into public.user_roles (user_id, role)
values
  ('f5a50000-0000-4000-8000-000000000001','advertiser'),
  ('f5a50000-0000-4000-8000-000000000002','worker');

-- This is a temporary, synthetic test assignment inside the rollback-only transaction.
insert into public.admin_user_roles (user_id, role_id)
select 'f5a50000-0000-4000-8000-000000000003', id
from public.admin_roles
where code='super_admin';

-- Each campaign is a manually staged Pro campaign, so charge_transaction_id is deliberately NULL.
-- Pro campaigns without a service or explicit network have no network-verification dependency.
insert into public.campaigns (
  id, advertiser_id, service_id, campaign_type, review_mode, target_url,
  quantity_total, budget_total, advertiser_price_snapshot,
  worker_reward_snapshot, platform_commission_snapshot,
  instructions_snapshot, status, charge_transaction_id
) values
  ('f5a50000-0000-4000-8000-000000000101','f5a50000-0000-4000-8000-000000000001',null,'pro','manual',
   'https://example.invalid/a5-task-flow',1,0.05,50,20,30,'A5 synthetic proof task','active',null),
  ('f5a50000-0000-4000-8000-000000000102','f5a50000-0000-4000-8000-000000000001',null,'pro','manual',
   'https://example.invalid/a5-report-flow',1,0.05,50,20,30,'A5 synthetic report target','active',null),
  ('f5a50000-0000-4000-8000-000000000103','f5a50000-0000-4000-8000-000000000001',null,'pro','manual',
   'https://example.invalid/a5-cancel-flow',1,0.05,50,20,30,'A5 synthetic cancel target','active',null);

set local role authenticated;
select set_config('request.jwt.claim.sub','f5a50000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claim.role','authenticated',true);

do $a5_lifecycle$
declare
  v_reservation uuid;
  v_submission uuid;
  v_report uuid;
  v_count integer;
  v_denied boolean := false;
begin
  -- Worker can reserve a free Pro task without any wallet-ledger dependency.
  v_reservation := public.reserve_task('f5a50000-0000-4000-8000-000000000101');
  if v_reservation is null then
    raise exception 'A5 reserve_task returned null';
  end if;

  -- Proof submission consumes the slot but leaves the manual Pro item pending/unpaid.
  v_submission := public.submit_task(v_reservation,'a5-worker/proofs/proof-one.png','A5 synthetic note');
  if v_submission is null then
    raise exception 'A5 submit_task returned null';
  end if;

  select count(*) into v_count
  from public.get_my_tasks()
  where item_id = v_submission
    and task_status = 'pending';
  if v_count <> 1 then
    raise exception 'A5 get_my_tasks did not return the worker-owned pending submission';
  end if;

  if not exists (
    select 1 from public.task_submissions
    where id = v_submission
      and worker_id = 'f5a50000-0000-4000-8000-000000000002'
      and status = 'pending'
      and reward_transaction_id is null
      and reviewed_at is null
  ) then
    raise exception 'A5 Pro proof did not remain pending and unpaid';
  end if;

  if not exists (
    select 1 from public.task_reservations
    where id = v_reservation and status = 'completed'
  ) then
    raise exception 'A5 submitted reservation did not close';
  end if;

  -- Owner can report a separate campaign issue; no payment or charge path is called.
  v_report := public.report_task_issue(
    'f5a50000-0000-4000-8000-000000000102',
    'other',
    'A5 synthetic rollback-only task report'
  );
  if v_report is null or not exists (
    select 1 from public.task_issue_reports
    where id = v_report and reporter_id = 'f5a50000-0000-4000-8000-000000000002'
  ) then
    raise exception 'A5 report_task_issue did not create the owner-scoped report';
  end if;

  -- A normal worker cannot use the Admin campaign-cancel RPC.
  begin
    perform public.admin_cancel_campaign('f5a50000-0000-4000-8000-000000000103','should be denied');
    v_denied := false;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'A5 worker unexpectedly passed the campaigns.manage Admin gate';
  end if;

  -- The synthetic Super Admin path is permitted and performs no wallet/refund operation.
  perform set_config('request.jwt.claim.sub','f5a50000-0000-4000-8000-000000000003',true);
  perform public.admin_cancel_campaign('f5a50000-0000-4000-8000-000000000103','A5 rollback-only Admin cancellation');

  -- Owner-level assertions run after RESET ROLE, because the audit table is not
  -- directly readable by authenticated clients.
  -- Exercise the Phase07 owner Support APIs through their SECURITY DEFINER RPC surface.
  perform set_config('request.jwt.claim.sub','f5a50000-0000-4000-8000-000000000002',true);
  perform public.support_create_ticket(
    'f5a50000-0000-4000-8000-000000000201',
    'A5-support-rollback-0001',
    'worker',
    'other',
    'A5 synthetic support ticket',
    'A5 synthetic ticket description for database integration testing',
    null
  );
  perform public.support_reply(
    'f5a50000-0000-4000-8000-000000000201',
    'A5-support-reply-0001',
    'A5 synthetic support reply',
    null
  );

end;
$a5_lifecycle$;

reset role;

-- Verify server-side audit and Support rows as the database owner. API clients
-- deliberately have no direct SELECT grants on these protected tables.
do $a5_owner_assertions$
declare
  v_count integer;
begin
  if not exists (
    select 1 from public.campaigns
    where id = 'f5a50000-0000-4000-8000-000000000103'
      and status = 'cancelled'
      and unspent_amount_at_close = 0.05
  ) then
    raise exception 'A5 Admin cancellation did not preserve the no-refund reporting value';
  end if;

  select count(*) into v_count
  from public.admin_activity_logs
  where admin_user_id = 'f5a50000-0000-4000-8000-000000000003'
    and action = 'cancel_campaign';
  if v_count <> 1 then
    raise exception 'A5 Admin cancellation did not create one audit record';
  end if;

  select count(*) into v_count
  from public.support_tickets
  where id = 'f5a50000-0000-4000-8000-000000000201'
    and user_id = 'f5a50000-0000-4000-8000-000000000002';
  if v_count <> 1 then
    raise exception 'A5 support_create_ticket did not create the owner ticket';
  end if;

  select count(*) into v_count
  from public.support_messages
  where ticket_id = 'f5a50000-0000-4000-8000-000000000201'
    and sender_id = 'f5a50000-0000-4000-8000-000000000002';
  if v_count <> 1 then
    raise exception 'A5 Support reply did not create the expected public message';
  end if;
end;
$a5_owner_assertions$;

-- All synthetic identities, campaigns, task proof metadata, reports, support entries,
-- ticket events and Admin audit records are rolled back.
rollback;
