-- A.5 — Finance-excluded Phase06/07 integration regression.
-- Synthetic Auth/profile/task/support fixtures only. The entire test is rolled back.
-- No physical Storage objects, wallet records, payment operations, SMTP or background jobs.

begin;

do $preflight$
begin
  if exists (
    select 1 from auth.users
    where id in (
      'a5100000-0000-4000-8000-000000000001',
      'a5100000-0000-4000-8000-000000000002',
      'a5100000-0000-4000-8000-000000000003',
      'a5100000-0000-4000-8000-000000000004'
    )
  ) then
    raise exception 'A5 fixture UUID collision in auth.users';
  end if;

  if exists (select 1 from public.campaigns where id = 'a5200000-0000-4000-8000-000000000001') then
    raise exception 'A5 campaign fixture collision';
  end if;

  if exists (select 1 from public.support_tickets where id = 'a5300000-0000-4000-8000-000000000001') then
    raise exception 'A5 support ticket fixture collision';
  end if;

  if not exists (select 1 from public.admin_roles where code = 'support_admin')
     or not exists (select 1 from public.admin_roles where code = 'moderator')
     or not exists (select 1 from public.admin_roles where code = 'super_admin') then
    raise exception 'A5 requires the existing support_admin, Moderator and Super Admin role definitions';
  end if;

  if not exists (select 1 from public.admin_permissions where code = 'support.notes')
     or not exists (select 1 from public.admin_permissions where code = 'support.view') then
    raise exception 'A5 support permissions were not installed';
  end if;
end;
$preflight$;

-- Suppress only the signup trigger during this transaction so synthetic Auth users
-- do not create wallet fixtures. Foreign keys are restored before application tests.
set local session_replication_role = replica;

insert into auth.users (
  id, aud, role, email, created_at, updated_at, is_sso_user, is_anonymous
) values
  ('a5100000-0000-4000-8000-000000000001','authenticated','authenticated','a5-advertiser@example.invalid',now(),now(),false,false),
  ('a5100000-0000-4000-8000-000000000002','authenticated','authenticated','a5-worker@example.invalid',now(),now(),false,false),
  ('a5100000-0000-4000-8000-000000000003','authenticated','authenticated','a5-stranger@example.invalid',now(),now(),false,false),
  ('a5100000-0000-4000-8000-000000000004','authenticated','authenticated','a5-support-admin@example.invalid',now(),now(),false,false);

insert into public.profiles (id, username, country, country_code, city, account_status)
values
  ('a5100000-0000-4000-8000-000000000001','a5_advertiser','Bangladesh','BD','Dhaka','active'),
  ('a5100000-0000-4000-8000-000000000002','a5_worker','Bangladesh','BD','Dhaka','active'),
  ('a5100000-0000-4000-8000-000000000003','a5_stranger','Bangladesh','BD','Rangpur','active'),
  ('a5100000-0000-4000-8000-000000000004','a5_support_admin','Bangladesh','BD','Dhaka','active');

insert into public.user_roles (user_id, role)
values
  ('a5100000-0000-4000-8000-000000000001','advertiser'),
  ('a5100000-0000-4000-8000-000000000002','worker'),
  ('a5100000-0000-4000-8000-000000000003','worker');

insert into public.admin_user_roles (user_id, role_id, assigned_by)
select 'a5100000-0000-4000-8000-000000000004', id, null
from public.admin_roles
where code = 'support_admin';

set local session_replication_role = origin;

-- Synthetic Pro campaign with price/reward metadata only. No ledger row or charge ID exists.
insert into public.campaigns (
  id, campaign_code, advertiser_id, service_id, instruction_template_id,
  campaign_type, review_mode, target_url, quantity_total, submitted_count,
  budget_total, advertiser_price_snapshot, worker_reward_snapshot,
  platform_commission_snapshot, instructions_snapshot, status
) values (
  'a5200000-0000-4000-8000-000000000001',
  'A5SCRATCH0001',
  'a5100000-0000-4000-8000-000000000001',
  null, null,
  'pro', 'manual',
  'https://example.invalid/a5-synthetic-task',
  2, 0,
  0.10, 50, 20, 30,
  'Synthetic instructions for the disposable A5 task integration test.',
  'active'
);

insert into public.pro_campaign_details (
  campaign_id, category, title, description, proof_requirements
) values (
  'a5200000-0000-4000-8000-000000000001',
  'instagram',
  'A5 synthetic task',
  'A disposable schema integration fixture; no external action is requested.',
  'A synthetic proof path string only; no file is uploaded.'
);

do $schema_assertions$
begin
  if has_column_privilege('authenticated','public.campaigns','charge_transaction_id','SELECT')
     or has_column_privilege('authenticated','public.campaigns','unspent_amount_at_close','SELECT')
     or has_column_privilege('authenticated','public.campaigns','worker_reward_snapshot','SELECT')
     or has_column_privilege('authenticated','public.campaigns','platform_commission_snapshot','SELECT') then
    raise exception 'A5: authenticated can read a hidden campaign charge/reward column';
  end if;

  if not has_column_privilege('authenticated','public.campaigns','budget_total','SELECT')
     or not has_column_privilege('authenticated','public.campaigns','advertiser_price_snapshot','SELECT') then
    raise exception 'A5: safe advertiser campaign summary columns are missing';
  end if;

  if has_column_privilege('authenticated','public.task_submissions','reward_transaction_id','SELECT') then
    raise exception 'A5: task reward transaction reference is directly readable';
  end if;

  if not has_column_privilege('authenticated','public.task_submissions','reward_amount','SELECT') then
    raise exception 'A5: safe task reward display column is missing';
  end if;

  if to_regclass('public.wallets') is not null
     or to_regclass('public.wallet_transactions') is not null
     or to_regclass('public.payment_methods') is not null
     or to_regclass('public.exchange_rate_quotes') is not null
     or to_regclass('public.deposit_requests') is not null
     or to_regclass('public.withdrawal_requests') is not null then
    raise exception 'A5: a finance table was imported into the finance-excluded scratch database';
  end if;

  if to_regprocedure('public.launch_campaign(uuid,text,integer,text,text,public.gender_type,uuid)') is not null
     or to_regprocedure('public.admin_review_queue_submission(uuid,boolean,text)') is not null
     or to_regprocedure('public.admin_review_pro_campaign_request(uuid,boolean,text)') is not null
     or to_regprocedure('public.admin_dashboard_stats()') is not null
     or to_regprocedure('public.create_deposit_request(uuid,numeric,text,uuid,text,text)') is not null
     or to_regprocedure('public.request_withdrawal(uuid,numeric,text,uuid)') is not null
     or to_regprocedure('private.apply_wallet_transaction(uuid,numeric,text,text,jsonb)') is not null then
    raise exception 'A5: a campaign-charge, payout, deposit, withdrawal or wallet RPC was imported';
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
    raise exception 'A5: service_role has unintended direct application-table SELECT access';
  end if;
end;
$schema_assertions$;

-- Advertiser can read its own campaign; worker cannot read the campaign row directly.
set local role authenticated;
set local request.jwt.claim.sub = 'a5100000-0000-4000-8000-000000000001';

do $advertiser_rls$
declare v_count integer;
begin
  select count(*) into v_count from public.campaigns
   where id = 'a5200000-0000-4000-8000-000000000001';
  if v_count <> 1 then raise exception 'A5: advertiser cannot read its own campaign'; end if;

  select count(*) into v_count from public.campaign_events
   where campaign_id = 'a5200000-0000-4000-8000-000000000001';
  if v_count <> 1 then raise exception 'A5: advertiser cannot read its own campaign event'; end if;
end;
$advertiser_rls$;
reset role;

-- Worker receives an allow-listed task search result, reserves the slot, sees the
-- target only after reservation, and submits one synthetic screenshot path.
set local role authenticated;
set local request.jwt.claim.sub = 'a5100000-0000-4000-8000-000000000002';

do $worker_task_flow$
declare
  v_count integer;
  v_reservation uuid;
  v_submission uuid;
  v_details jsonb;
  v_task_status text;
begin
  select count(*) into v_count
    from public.get_available_tasks(20, 0) t
   where t.campaign_id = 'a5200000-0000-4000-8000-000000000001';
  if v_count <> 1 then raise exception 'A5: worker cannot discover the available synthetic Pro task'; end if;

  select count(*) into v_count from public.campaigns
   where id = 'a5200000-0000-4000-8000-000000000001';
  if v_count <> 0 then raise exception 'A5: worker can directly read another advertiser campaign'; end if;

  v_details := public.get_task_details('a5200000-0000-4000-8000-000000000001');
  if v_details->>'state' <> 'available'
     or v_details ? 'target_url' then
    raise exception 'A5: unreserved task details reveal the target URL or wrong state';
  end if;

  v_reservation := public.reserve_task('a5200000-0000-4000-8000-000000000001');
  if v_reservation is null then raise exception 'A5: task reservation did not return an ID'; end if;

  v_details := public.get_task_details('a5200000-0000-4000-8000-000000000001');
  if v_details->>'state' <> 'in_progress'
     or v_details->>'target_url' <> 'https://example.invalid/a5-synthetic-task' then
    raise exception 'A5: reserved task details did not reveal the expected target';
  end if;

  v_submission := public.submit_task(
    v_reservation,
    'synthetic/a5/worker-proof.png',
    'Synthetic test note; no physical screenshot is uploaded.'
  );
  if v_submission is null then raise exception 'A5: synthetic task submission did not return an ID'; end if;

  select x.status::text into v_task_status
    from public.task_submissions x where x.id = v_submission;
  if v_task_status <> 'pending' then
    raise exception 'A5: Pro submission must remain pending and must not be auto-paid';
  end if;

  if (select reward_transaction_id from public.task_submissions where id = v_submission) is not null then
    raise exception 'A5: a reward transaction reference was unexpectedly created';
  end if;

  select count(*) into v_count from public.task_reservations
   where id = v_reservation and worker_id = auth.uid() and status = 'completed';
  if v_count <> 1 then raise exception 'A5: submitted reservation did not close for its owner'; end if;

  select count(*) into v_count from public.get_my_tasks() t
   where t.item_id = v_submission and t.task_status = 'pending';
  if v_count <> 1 then raise exception 'A5: My Tasks did not return the owner's pending submission'; end if;

  begin
    perform 1 from public.admin_list_campaigns();
    raise exception 'A5: ordinary worker unexpectedly passed the Admin campaign permission gate';
  exception when insufficient_privilege then
    null;
  end;
end;
$worker_task_flow$;
reset role;

-- A different worker cannot read the first worker's reservation or submission.
set local role authenticated;
set local request.jwt.claim.sub = 'a5100000-0000-4000-8000-000000000003';

do $stranger_task_isolation$
declare v_count integer;
begin
  select count(*) into v_count from public.task_reservations
   where worker_id = 'a5100000-0000-4000-8000-000000000002';
  if v_count <> 0 then raise exception 'A5: stranger can read another worker reservation'; end if;

  select count(*) into v_count from public.task_submissions
   where worker_id = 'a5100000-0000-4000-8000-000000000002';
  if v_count <> 0 then raise exception 'A5: stranger can read another worker submission'; end if;

  begin
    perform 1 from public.support_tickets;
    raise exception 'A5: direct support ticket table read unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;
end;
$stranger_task_isolation$;
reset role;

-- Support worker ticket creation is idempotent; replies are idempotent and only the
-- ticket owner can use the owner RPC to retrieve the conversation.
set local role authenticated;
set local request.jwt.claim.sub = 'a5100000-0000-4000-8000-000000000002';

do $support_owner_flow$
declare
  v_create jsonb;
  v_duplicate jsonb;
  v_reply jsonb;
  v_reply_duplicate jsonb;
  v_ticket jsonb;
  v_other_denied boolean := false;
begin
  v_create := public.support_create_ticket(
    'a5300000-0000-4000-8000-000000000001',
    'a5-create-ticket-idem-0001',
    'worker'::public.app_role,
    'technical',
    'A5 synthetic support ticket',
    'This is an isolated synthetic support ticket used only by the A5 database test.',
    null
  );
  if coalesce((v_create->>'duplicate')::boolean, true) then
    raise exception 'A5: first support ticket creation was incorrectly marked duplicate';
  end if;

  v_duplicate := public.support_create_ticket(
    'a5300000-0000-4000-8000-000000000001',
    'a5-create-ticket-idem-0001',
    'worker'::public.app_role,
    'technical',
    'A5 synthetic support ticket',
    'This is an isolated synthetic support ticket used only by the A5 database test.',
    null
  );
  if coalesce((v_duplicate->>'duplicate')::boolean, false) is not true then
    raise exception 'A5: support ticket create idempotency did not return duplicate=true';
  end if;

  v_ticket := public.support_my_ticket('a5300000-0000-4000-8000-000000000001');
  if v_ticket->'ticket'->>'id' <> 'a5300000-0000-4000-8000-000000000001' then
    raise exception 'A5: owner did not receive its own ticket detail';
  end if;

  v_reply := public.support_reply(
    'a5300000-0000-4000-8000-000000000001',
    'a5-reply-idempotency-0001',
    'Synthetic support reply for the Phase07 scratch test.',
    null
  );
  v_reply_duplicate := public.support_reply(
    'a5300000-0000-4000-8000-000000000001',
    'a5-reply-idempotency-0001',
    'Synthetic support reply for the Phase07 scratch test.',
    null
  );
  if coalesce((v_reply_duplicate->>'duplicate')::boolean, false) is not true then
    raise exception 'A5: support reply idempotency did not return duplicate=true';
  end if;

  perform public.support_close_ticket('a5300000-0000-4000-8000-000000000001');

  begin
    perform public.support_my_ticket('a5300000-0000-4000-8000-000000000002');
  exception when no_data_found then
    v_other_denied := true;
  end;
  if not v_other_denied then
    raise exception 'A5: owner-only ticket lookup did not deny a non-owner';
  end if;
end;
$support_owner_flow$;
reset role;

-- Support Admin has scoped permissions to add and read internal notes; this is not
-- a Super Admin assignment and the synthetic assignment is rolled back below.
set local role authenticated;
set local request.jwt.claim.sub = 'a5100000-0000-4000-8000-000000000004';

do $support_admin_flow$
declare
  v_note jsonb;
  v_ticket jsonb;
  v_count integer;
begin
  v_note := public.admin_support_add_note(
    'a5300000-0000-4000-8000-000000000001',
    'Synthetic internal note; no personal or production support data.'
  );
  if v_note->>'note_id' is null then raise exception 'A5: support Admin note was not created'; end if;

  v_ticket := public.admin_support_ticket('a5300000-0000-4000-8000-000000000001');
  v_count := jsonb_array_length(coalesce(v_ticket->'notes', '[]'::jsonb));
  if v_count <> 1 then raise exception 'A5: support Admin cannot read its permission-scoped internal note'; end if;

  v_count := (public.admin_support_list('all')->>'total')::integer;
  if v_count <> 1 then raise exception 'A5: support Admin list did not return the one synthetic ticket'; end if;
end;
$support_admin_flow$;
reset role;

-- No browser/API role has direct table access to support messages or internal metadata.
do $direct_access_denial$
declare
  v_role text;
  v_denied boolean;
begin
  foreach v_role in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(v_role,'public.support_tickets','SELECT')
       or has_table_privilege(v_role,'public.support_messages','SELECT')
       or has_table_privilege(v_role,'public.support_internal_notes','SELECT')
       or has_table_privilege(v_role,'public.support_attachments','SELECT')
       or has_table_privilege(v_role,'public.support_ticket_events','SELECT') then
      raise exception 'A5: % has direct support table SELECT access',v_role;
    end if;
  end loop;
end;
$direct_access_denial$;

-- Roll back every Auth/profile/role/campaign/task/support fixture created above.
rollback;
