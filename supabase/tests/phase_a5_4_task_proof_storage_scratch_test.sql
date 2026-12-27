-- A5.4 private Worker task-proof Storage lifecycle regression.
-- Uses synthetic Auth/task/Storage metadata only; no object bytes or remote Storage API.
-- All rows and role/JWT changes are contained in this transaction and rolled back.

begin;

do $preflight$
declare
  v_bucket_count integer;
  v_policy_count integer;
begin
  if current_database() <> 'al_task_a4_scratch'
     or current_setting('server_version_num')::integer <> 170012 then
    raise exception 'A5.4 requires the isolated PostgreSQL 17.12 scratch database';
  end if;

  if to_regclass('storage.buckets') is null
     or to_regclass('storage.objects') is null
     or to_regclass('public.task_submissions') is null
     or to_regclass('public.task_reservations') is null
     or to_regprocedure('public.reserve_task(uuid)') is null
     or to_regprocedure('public.submit_task(uuid,text,text)') is null
     or to_regprocedure('private.require_active_user()') is null then
    raise exception 'A5.4 required A4/A5.3 Storage or Worker task prerequisites are missing';
  end if;

  if not (select relrowsecurity from pg_class where oid='storage.objects'::regclass) then
    raise exception 'A5.4 Storage object RLS must remain enabled';
  end if;

  select count(*) into v_bucket_count
  from storage.buckets
  where id='task-proofs'
    and public is false
    and file_size_limit=5242880
    and allowed_mime_types=array['image/png','image/jpeg','image/webp'];
  if v_bucket_count <> 1 then
    raise exception 'A5.4 expected one private 5 MiB image-only task-proofs bucket';
  end if;

  select count(*) into v_policy_count
  from pg_policies
  where schemaname='storage' and tablename='objects'
    and (
      coalesce(qual,'') ilike '%task-proofs%'
      or coalesce(with_check,'') ilike '%task-proofs%'
    );
  if v_policy_count <> 1
     or not exists (
       select 1 from pg_policies
       where schemaname='storage' and tablename='objects'
         and policyname='a34_task_proofs_read'
         and cmd='SELECT'
         and roles=array['authenticated']::name[]
     ) then
    raise exception 'A5.4 task-proofs must have exactly one authenticated SELECT policy';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and cmd <> 'SELECT'
      and (
        coalesce(qual,'') ilike '%task-proofs%'
        or coalesce(with_check,'') ilike '%task-proofs%'
      )
  ) then
    raise exception 'A5.4 browser write policy exists for private task proofs';
  end if;

  if (
    select count(*) from pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname=any(array['al_support_read_own','al_support_read_admin'])
      and cmd='SELECT'
      and roles=array['authenticated']::name[]
  ) <> 2 then
    raise exception 'A5.4 A5.1 Support Storage read policies must remain intact';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and roles && array['anon']::name[]
      and (
        coalesce(qual,'') ilike '%task-proofs%'
        or coalesce(with_check,'') ilike '%task-proofs%'
      )
  ) then
    raise exception 'A5.4 anonymous Storage policy exists for private task proofs';
  end if;

  if exists (
    select 1 from storage.buckets where id='deposit-proofs'
  ) then
    raise exception 'A5.4 finance-related deposit-proofs bucket must remain absent from this replay';
  end if;

  if to_regclass('public.wallets') is not null
     or to_regclass('public.wallet_transactions') is not null
     or to_regclass('public.deposit_requests') is not null
     or to_regclass('public.withdrawal_requests') is not null then
    raise exception 'A5.4 finance tables must remain excluded';
  end if;
end;
$preflight$;

-- Suppress the Auth-created wallet trigger only for these synthetic identities.
set local session_replication_role = replica;
insert into auth.users(id,aud,role,email,created_at,updated_at,is_sso_user,is_anonymous)
values
 ('a5400000-0000-4000-8000-000000000001','authenticated','authenticated','a54-advertiser@example.invalid',now(),now(),false,false),
 ('a5400000-0000-4000-8000-000000000002','authenticated','authenticated','a54-worker-a@example.invalid',now(),now(),false,false),
 ('a5400000-0000-4000-8000-000000000003','authenticated','authenticated','a54-worker-b@example.invalid',now(),now(),false,false),
 ('a5400000-0000-4000-8000-000000000004','authenticated','authenticated','a54-moderator@example.invalid',now(),now(),false,false),
 ('a5400000-0000-4000-8000-000000000005','authenticated','authenticated','a54-support-admin@example.invalid',now(),now(),false,false);

insert into public.profiles(id,username,account_status)
values
 ('a5400000-0000-4000-8000-000000000001','a54_advertiser','active'),
 ('a5400000-0000-4000-8000-000000000002','a54_worker_a','active'),
 ('a5400000-0000-4000-8000-000000000003','a54_worker_b','active'),
 ('a5400000-0000-4000-8000-000000000004','a54_moderator','active'),
 ('a5400000-0000-4000-8000-000000000005','a54_support_admin','active');

insert into public.user_roles(user_id,role)
values
 ('a5400000-0000-4000-8000-000000000001','advertiser'::public.app_role),
 ('a5400000-0000-4000-8000-000000000002','worker'::public.app_role),
 ('a5400000-0000-4000-8000-000000000003','worker'::public.app_role);

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'a5400000-0000-4000-8000-000000000004',id,null
from public.admin_roles where code='moderator';

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'a5400000-0000-4000-8000-000000000005',id,null
from public.admin_roles where code='support_admin';
set local session_replication_role = origin;

-- This Pro campaign is unpublished scratch data with zeroed monetary snapshots.
-- The finance-bearing wallet/charge tables and paths are absent from the scratch DB.
insert into public.campaigns(
  id,advertiser_id,campaign_type,review_mode,target_url,quantity_total,submitted_count,
  budget_total,advertiser_price_snapshot,worker_reward_snapshot,platform_commission_snapshot,
  instructions_snapshot,charge_transaction_id
) values (
  'a5410000-0000-4000-8000-000000000001',
  'a5400000-0000-4000-8000-000000000001',
  'pro','manual','https://example.invalid/a54-task-proof',2,0,
  0.10000000,50,20,30,'A5.4 synthetic proof metadata only; no charge or reward settlement.',
  'a5420000-0000-4000-8000-000000000001'
);

insert into public.pro_campaign_details(campaign_id,category,title,description,proof_requirements)
values (
  'a5410000-0000-4000-8000-000000000001',
  'app_testing','A5.4 private proof storage fixture',
  'Synthetic task row; no external activity.',
  'Synthetic proof path metadata only.'
);

-- Worker A reserves and submits using the canonical owner/reservation path shape.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5400000-0000-4000-8000-000000000002',true);
do $worker_a$
declare
  v_reservation uuid;
  v_path text;
  v_wrong_owner_denied boolean := false;
  v_wrong_reservation_denied boolean := false;
begin
  v_reservation := public.reserve_task('a5410000-0000-4000-8000-000000000001');
  v_path := auth.uid()::text || '/' || v_reservation::text || '/00000000-0000-4000-8000-000000000002.png';

  begin
    perform public.submit_task(
      v_reservation,
      'a5400000-0000-4000-8000-000000000003/' || v_reservation::text || '/00000000-0000-4000-8000-000000000003.png',
      'wrong owner proof path'
    );
  exception when check_violation then
    if sqlerrm <> 'proof_screenshot_path_invalid' then raise; end if;
    v_wrong_owner_denied := true;
  end;
  if not v_wrong_owner_denied then
    raise exception 'A5.4 submit_task accepted another Worker folder path';
  end if;

  begin
    perform public.submit_task(
      v_reservation,
      auth.uid()::text || '/a5499999-0000-4000-8000-000000000099/00000000-0000-4000-8000-000000000002.png',
      'wrong reservation proof path'
    );
  exception when check_violation then
    if sqlerrm <> 'proof_screenshot_path_invalid' then raise; end if;
    v_wrong_reservation_denied := true;
  end;
  if not v_wrong_reservation_denied then
    raise exception 'A5.4 submit_task accepted a proof path for another reservation';
  end if;

  perform public.submit_task(v_reservation,v_path,'synthetic proof record for A5.4');
  perform set_config('a54.worker_a_path',v_path,true);
end;
$worker_a$;

-- Worker B exercises the same lifecycle with a distinct private folder.
select set_config('request.jwt.claim.sub','a5400000-0000-4000-8000-000000000003',true);
do $worker_b$
declare
  v_reservation uuid;
  v_path text;
begin
  v_reservation := public.reserve_task('a5410000-0000-4000-8000-000000000001');
  v_path := auth.uid()::text || '/' || v_reservation::text || '/00000000-0000-4000-8000-000000000003.png';
  perform public.submit_task(v_reservation,v_path,'synthetic proof record for A5.4');
  perform set_config('a54.worker_b_path',v_path,true);
end;
$worker_b$;
reset role;

-- Add only synthetic Storage object metadata. These are not uploaded bytes.
insert into storage.objects(bucket_id,name,owner,metadata)
values
 ('task-proofs',current_setting('a54.worker_a_path'), 'a5400000-0000-4000-8000-000000000002','{}'::jsonb),
 ('task-proofs',current_setting('a54.worker_b_path'), 'a5400000-0000-4000-8000-000000000003','{}'::jsonb),
 ('task-proofs','a5400000-0000-4000-8000-000000000002/foreign/orphan-unregistered.png',
  'a5400000-0000-4000-8000-000000000002','{}'::jsonb);

-- The registration table must contain the exact canonical owner/reservation paths.
do $registration$
begin
  if (select count(*) from public.task_submissions
      where proof_screenshot_path in (
        current_setting('a54.worker_a_path'),
        current_setting('a54.worker_b_path')
      )) <> 2 then
    raise exception 'A5.4 both Worker proof paths must be registered by submit_task';
  end if;

  if exists (
    select 1 from public.task_submissions
    where proof_screenshot_path='a5400000-0000-4000-8000-000000000002/foreign/orphan-unregistered.png'
  ) then
    raise exception 'A5.4 orphan Storage metadata must not be registered as a task submission';
  end if;
end;
$registration$;

-- Anonymous sessions cannot enumerate or upload private task proof objects.
set local role anon;
do $anon$
declare
  v_count integer;
  v_denied boolean := false;
begin
  select count(*) into v_count from storage.objects where bucket_id='task-proofs';
  if v_count <> 0 then raise exception 'A5.4 anon can read private task proof metadata'; end if;

  begin
    insert into storage.objects(bucket_id,name)
    values('task-proofs','anon/a54-should-not-upload.png');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A5.4 anon Storage upload was not denied'; end if;
end;
$anon$;
reset role;

-- Worker A sees only their own task submission and own-folder object metadata.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5400000-0000-4000-8000-000000000002',true);
do $worker_a_read$
declare
  v_submissions integer;
  v_own_objects integer;
  v_other_objects integer;
  v_write_denied boolean := false;
begin
  select count(*) into v_submissions from public.task_submissions;
  select count(*) into v_own_objects from storage.objects where bucket_id='task-proofs';
  select count(*) into v_other_objects from storage.objects
  where bucket_id='task-proofs' and name=current_setting('a54.worker_b_path');

  if v_submissions <> 1 or v_own_objects <> 2 or v_other_objects <> 0 then
    raise exception 'A5.4 Worker A read boundary mismatch (submissions %, own-folder objects %, other objects %)',
      v_submissions,v_own_objects,v_other_objects;
  end if;

  -- Owners may inspect their folder's metadata, but only the registered path is
  -- eligible for the signed route. The orphan row deliberately has no submission.
  if not exists (
    select 1 from public.task_submissions
    where proof_screenshot_path=current_setting('a54.worker_a_path')
  ) then
    raise exception 'A5.4 Worker A registered proof path is not visible through task-submission RLS';
  end if;

  begin
    insert into storage.objects(bucket_id,name)
    values('task-proofs','a5400000-0000-4000-8000-000000000002/should-not-upload.png');
  exception when insufficient_privilege then
    v_write_denied := true;
  end;
  if not v_write_denied then raise exception 'A5.4 authenticated browser upload was not denied'; end if;
end;
$worker_a_read$;
reset role;

-- Worker B receives the symmetric owner-only view.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5400000-0000-4000-8000-000000000003',true);
do $worker_b_read$
declare
  v_submissions integer;
  v_objects integer;
begin
  select count(*) into v_submissions from public.task_submissions;
  select count(*) into v_objects from storage.objects where bucket_id='task-proofs';
  if v_submissions <> 1 or v_objects <> 1 then
    raise exception 'A5.4 Worker B owner-only view mismatch (submissions %, objects %)',v_submissions,v_objects;
  end if;
end;
$worker_b_read$;
reset role;

-- Moderator's exact task_reviews.view permission permits review of the two
-- registered submissions and their corresponding proof objects.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5400000-0000-4000-8000-000000000004',true);
do $moderator$
declare
  v_submissions integer;
  v_objects integer;
begin
  if not private.has_admin_permission('task_reviews.view')
     or private.has_admin_permission('support.view') then
    raise exception 'A5.4 Moderator permission fixture is not exact';
  end if;

  select count(*) into v_submissions from public.task_submissions;
  select count(*) into v_objects from storage.objects where bucket_id='task-proofs';
  if v_submissions <> 2 or v_objects <> 3 then
    raise exception 'A5.4 Moderator review scope mismatch (submissions %, objects %)',v_submissions,v_objects;
  end if;
end;
$moderator$;
reset role;

-- Support Admin is not a task reviewer and sees no private task proof objects.
set local role authenticated;
select set_config('request.jwt.claim.sub','a5400000-0000-4000-8000-000000000005',true);
do $support_admin$
declare
  v_submissions integer;
  v_objects integer;
begin
  if not private.has_admin_permission('support.view')
     or private.has_admin_permission('task_reviews.view') then
    raise exception 'A5.4 Support Admin permission fixture is not exact';
  end if;

  select count(*) into v_submissions from public.task_submissions;
  select count(*) into v_objects from storage.objects where bucket_id='task-proofs';
  if v_submissions <> 0 or v_objects <> 0 then
    raise exception 'A5.4 Support Admin can inspect task submissions/proofs without task_reviews.view';
  end if;
end;
$support_admin$;
reset role;

-- Do not leave synthetic identities, campaign rows, proof registrations or
-- Storage metadata behind in the disposable database.
rollback;
