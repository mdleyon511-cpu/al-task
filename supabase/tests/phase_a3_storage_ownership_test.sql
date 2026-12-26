
-- Phase A.3.4 — Storage ownership, permission boundaries and browser-write denial.
-- All identities/objects are synthetic metadata fixtures inside this transaction.
-- No real file/object upload is performed; the complete test ends with ROLLBACK.

begin;

do $preflight$
begin
  if exists (
    select 1 from auth.users where id in (
      'f9000000-0000-4000-8000-000000000001',
      'f9000000-0000-4000-8000-000000000002',
      'f9000000-0000-4000-8000-000000000003',
      'f9000000-0000-4000-8000-000000000004',
      'f9000000-0000-4000-8000-000000000005'
    )
  ) then
    raise exception 'A3.4 synthetic Auth fixture UUID collision';
  end if;

  if (select count(*) from storage.buckets
      where id in ('network-evidence','task-proofs','support-attachments')
        and public is false) <> 3 then
    raise exception 'A3.4 test requires all 3 private evidence buckets';
  end if;
end;
$preflight$;

-- Suppress the Auth-created wallet trigger only inside this rollback test.
set local session_replication_role = replica;

insert into auth.users(id,aud,role,email,created_at,updated_at,is_sso_user,is_anonymous)
values
 ('f9000000-0000-4000-8000-000000000001','authenticated','authenticated','a34-owner-a@example.invalid',now(),now(),false,false),
 ('f9000000-0000-4000-8000-000000000002','authenticated','authenticated','a34-owner-b@example.invalid',now(),now(),false,false),
 ('f9000000-0000-4000-8000-000000000003','authenticated','authenticated','a34-moderator@example.invalid',now(),now(),false,false),
 ('f9000000-0000-4000-8000-000000000004','authenticated','authenticated','a34-support-admin@example.invalid',now(),now(),false,false),
 ('f9000000-0000-4000-8000-000000000005','authenticated','authenticated','a34-finance-admin@example.invalid',now(),now(),false,false);

insert into public.profiles(id,username,account_status)
values
 ('f9000000-0000-4000-8000-000000000001','a34_owner_a','active'),
 ('f9000000-0000-4000-8000-000000000002','a34_owner_b','active'),
 ('f9000000-0000-4000-8000-000000000003','a34_moderator','active'),
 ('f9000000-0000-4000-8000-000000000004','a34_support_admin','active'),
 ('f9000000-0000-4000-8000-000000000005','a34_finance_admin','active');

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'f9000000-0000-4000-8000-000000000003',id,null from public.admin_roles where code='moderator';

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'f9000000-0000-4000-8000-000000000004',id,null from public.admin_roles where code='support_admin';

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'f9000000-0000-4000-8000-000000000005',id,null from public.admin_roles where code='finance_admin';

set local session_replication_role = origin;

-- Metadata-only fixtures: object content is not uploaded and these rows roll back.
insert into storage.objects(bucket_id,name,owner,metadata)
values
 ('network-evidence','f9000000-0000-4000-8000-000000000001/req-a/evidence-a.png','f9000000-0000-4000-8000-000000000001','{}'::jsonb),
 ('task-proofs','f9000000-0000-4000-8000-000000000001/res-a/proof-a.png','f9000000-0000-4000-8000-000000000001','{}'::jsonb),
 ('support-attachments','f9000000-0000-4000-8000-000000000001/ticket-a/attachment-a.png','f9000000-0000-4000-8000-000000000001','{}'::jsonb),
 ('network-evidence','f9000000-0000-4000-8000-000000000002/req-b/evidence-b.png','f9000000-0000-4000-8000-000000000002','{}'::jsonb),
 ('task-proofs','f9000000-0000-4000-8000-000000000002/res-b/proof-b.png','f9000000-0000-4000-8000-000000000002','{}'::jsonb),
 ('support-attachments','f9000000-0000-4000-8000-000000000002/ticket-b/attachment-b.png','f9000000-0000-4000-8000-000000000002','{}'::jsonb);

-- Baseline contract: exact private bucket settings and one authenticated SELECT
-- policy per non-financial evidence bucket; no browser write policies.
do $matrix_assertions$
declare
  v_count integer;
begin
  if (select count(*) from storage.buckets
      where id=any(array['network-evidence','task-proofs','support-attachments'])
        and public is false
        and file_size_limit=5242880
        and allowed_mime_types=array['image/png','image/jpeg','image/webp']) <> 3 then
    raise exception 'A3.4 test: bucket privacy/size/MIME contract mismatch';
  end if;

  if exists (select 1 from storage.buckets where id='deposit-proofs') then
    raise exception 'A3.4 test: finance-only deposit-proofs bucket was created by A.3.4';
  end if;

  if not (select relrowsecurity from pg_class where oid='storage.objects'::regclass) then
    raise exception 'A3.4 test: storage.objects RLS was disabled';
  end if;

  select count(*) into v_count
  from pg_policies
  where schemaname='storage' and tablename='objects'
    and policyname=any(array[
      'a34_network_evidence_read',
      'a34_task_proofs_read',
      'a34_support_attachments_read'
    ])
    and cmd='SELECT'
    and roles=array['authenticated']::name[];
  if v_count <> 3 then raise exception 'A3.4 test: expected exactly 3 target SELECT policies'; end if;

  if exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname=any(array[
        'a34_network_evidence_read',
        'a34_task_proofs_read',
        'a34_support_attachments_read'
      ])
      and cmd <> 'SELECT'
  ) then
    raise exception 'A3.4 test: Storage write policy exists';
  end if;
end;
$matrix_assertions$;

-- Anonymous can see no objects in the private evidence buckets.
set local role anon;
do $anon_assertions$
declare
  v_count integer;
  v_denied boolean := false;
begin
  select count(*) into v_count from storage.objects
  where bucket_id=any(array['network-evidence','task-proofs','support-attachments']);
  if v_count <> 0 then raise exception 'A3.4 test: anon can see private evidence objects'; end if;

  begin
    insert into storage.objects(bucket_id,name)
    values('network-evidence','anon/upload.png');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.4 test: anon browser upload was not denied'; end if;
end;
$anon_assertions$;
reset role;

-- Owner A sees exactly their three files across the allowed buckets and cannot
-- read Owner B's files.
set local role authenticated;
set local request.jwt.claim.sub='f9000000-0000-4000-8000-000000000001';
do $owner_a$
declare
  v_count integer;
  v_denied boolean := false;
begin
  select count(*) into v_count from storage.objects
  where bucket_id=any(array['network-evidence','task-proofs','support-attachments']);
  if v_count <> 3 then raise exception 'A3.4 test: owner A sees %, expected 3 own objects',v_count; end if;

  select count(*) into v_count from storage.objects
  where name like 'f9000000-0000-4000-8000-000000000002/%';
  if v_count <> 0 then raise exception 'A3.4 test: owner A can read owner B object metadata'; end if;

  begin
    insert into storage.objects(bucket_id,name)
    values('task-proofs','f9000000-0000-4000-8000-000000000001/res-a/browser-upload.png');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.4 test: authenticated browser upload to task-proofs was not denied'; end if;
end;
$owner_a$;
reset role;

-- Owner B has the symmetric own-folder-only access.
set local role authenticated;
set local request.jwt.claim.sub='f9000000-0000-4000-8000-000000000002';
do $owner_b$
declare v_count integer;
begin
  select count(*) into v_count from storage.objects
  where bucket_id=any(array['network-evidence','task-proofs','support-attachments']);
  if v_count <> 3 then raise exception 'A3.4 test: owner B sees %, expected 3 own objects',v_count; end if;
  select count(*) into v_count from storage.objects
  where name like 'f9000000-0000-4000-8000-000000000001/%';
  if v_count <> 0 then raise exception 'A3.4 test: owner B can read owner A object metadata'; end if;
end;
$owner_b$;
reset role;

-- Moderator can review verification and task proofs but cannot read support files.
set local role authenticated;
set local request.jwt.claim.sub='f9000000-0000-4000-8000-000000000003';
do $moderator$
declare v_evidence integer; v_proofs integer; v_support integer;
begin
  if not private.has_admin_permission('verification.view')
     or not private.has_admin_permission('task_reviews.view')
     or private.has_admin_permission('support.view') then
    raise exception 'A3.4 test: Moderator permission fixture is not exact';
  end if;

  select count(*) into v_evidence from storage.objects where bucket_id='network-evidence';
  select count(*) into v_proofs from storage.objects where bucket_id='task-proofs';
  select count(*) into v_support from storage.objects where bucket_id='support-attachments';
  if v_evidence <> 2 or v_proofs <> 2 or v_support <> 0 then
    raise exception 'A3.4 test: Moderator bucket scope mismatch (evidence %, proofs %, support %)',v_evidence,v_proofs,v_support;
  end if;
end;
$moderator$;
reset role;

-- Support Admin can review support attachments but cannot view network evidence
-- or task proofs without their dedicated permissions.
set local role authenticated;
set local request.jwt.claim.sub='f9000000-0000-4000-8000-000000000004';
do $support_admin$
declare v_evidence integer; v_proofs integer; v_support integer;
begin
  if not private.has_admin_permission('support.view')
     or private.has_admin_permission('verification.view')
     or private.has_admin_permission('task_reviews.view') then
    raise exception 'A3.4 test: Support Admin permission fixture is not exact';
  end if;

  select count(*) into v_evidence from storage.objects where bucket_id='network-evidence';
  select count(*) into v_proofs from storage.objects where bucket_id='task-proofs';
  select count(*) into v_support from storage.objects where bucket_id='support-attachments';
  if v_evidence <> 0 or v_proofs <> 0 or v_support <> 2 then
    raise exception 'A3.4 test: Support Admin bucket scope mismatch (evidence %, proofs %, support %)',v_evidence,v_proofs,v_support;
  end if;
end;
$support_admin$;
reset role;

-- Finance Admin has none of these Storage permissions and therefore sees none.
set local role authenticated;
set local request.jwt.claim.sub='f9000000-0000-4000-8000-000000000005';
do $finance_admin$
declare v_count integer;
begin
  select count(*) into v_count from storage.objects
  where bucket_id=any(array['network-evidence','task-proofs','support-attachments']);
  if v_count <> 0 then raise exception 'A3.4 test: Finance Admin sees non-financial evidence files'; end if;
end;
$finance_admin$;
reset role;

-- No synthetic Auth/profile/Admin assignments or Storage object metadata commits.
rollback;
