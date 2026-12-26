
-- Phase A.3.2 — Finance-excluded RLS/grant regression suite.
-- Run in a disposable PostgreSQL/Supabase test database or Staging transaction.
-- All fixtures are synthetic and the entire test is rolled back.
-- The Auth insert trigger is suppressed only inside this transaction so the
-- test never creates wallet rows. Foreign keys are restored before assertions.

begin;

do $preflight$
begin
  if exists (
    select 1 from auth.users
    where id in (
      'f0000000-0000-4000-8000-000000000001',
      'f0000000-0000-4000-8000-000000000002',
      'f0000000-0000-4000-8000-000000000003'
    )
  ) then
    raise exception 'A3.2 test fixture UUID collision in auth.users';
  end if;

  if exists (select 1 from public.networks where slug in ('a3-test-enabled','a3-test-disabled')) then
    raise exception 'A3.2 test fixture network slug collision';
  end if;

  if not exists (select 1 from public.admin_roles where code='moderator') then
    raise exception 'A3.2 test requires the existing Moderator role definition';
  end if;
end;
$preflight$;

-- Keep the Auth trigger from creating a wallet. The test uses only synthetic
-- auth/profile/role/catalogue/verification rows; no wallet/finance row is made.
set local session_replication_role = replica;

insert into auth.users (
  id, aud, role, email, created_at, updated_at, is_sso_user, is_anonymous
) values
  ('f0000000-0000-4000-8000-000000000001','authenticated','authenticated','a3-owner@example.invalid',now(),now(),false,false),
  ('f0000000-0000-4000-8000-000000000002','authenticated','authenticated','a3-stranger@example.invalid',now(),now(),false,false),
  ('f0000000-0000-4000-8000-000000000003','authenticated','authenticated','a3-moderator@example.invalid',now(),now(),false,false);

insert into public.profiles (id, username, country, preferred_language)
values
  ('f0000000-0000-4000-8000-000000000001','a3_owner','Bangladesh','en'),
  ('f0000000-0000-4000-8000-000000000002','a3_stranger','Bangladesh','en'),
  ('f0000000-0000-4000-8000-000000000003','a3_moderator','Bangladesh','en');

insert into public.user_roles (user_id, role)
values
  ('f0000000-0000-4000-8000-000000000001','worker'),
  ('f0000000-0000-4000-8000-000000000002','advertiser'),
  ('f0000000-0000-4000-8000-000000000003','worker');

insert into public.admin_user_roles (user_id, role_id, assigned_by)
select 'f0000000-0000-4000-8000-000000000003', id, null
from public.admin_roles
where code='moderator';

insert into public.networks (id, name, slug, logo_url, sort_order, is_enabled, min_public_posts)
values
  ('f1000000-0000-4000-8000-000000000001','A3 Test Enabled','a3-test-enabled',null,9001,true,3),
  ('f1000000-0000-4000-8000-000000000002','A3 Test Disabled','a3-test-disabled',null,9002,false,3);

-- Zero-value catalogue fixture only: no campaign or billing operation is run.
insert into public.services (
  id, network_id, service_name, service_slug, service_category,
  advertiser_price_per_1000, worker_reward_per_1000,
  platform_commission_per_1000, is_enabled
) values
  ('f2000000-0000-4000-8000-000000000001',
   'f1000000-0000-4000-8000-000000000001',
   'A3 Test Descriptive Service','a3-test-service','test',2,1,1,true),
  ('f2000000-0000-4000-8000-000000000002',
   'f1000000-0000-4000-8000-000000000002',
   'A3 Test Disabled-Network Service','a3-test-disabled-service','test',2,1,1,true);

insert into public.service_instruction_templates (
  id, service_id, title, instructions, version, is_active, created_by
) values (
  'f3000000-0000-4000-8000-000000000001',
  'f2000000-0000-4000-8000-000000000001',
  'A3 Test Instruction','Synthetic instructions for RLS tests only.',1,true,null
);

insert into public.user_network_accounts (
  id, user_id, network_id, account_username, account_url, normalized_identifier,
  status, declared_profile_photo, declared_profile_public
) values (
  'f4000000-0000-4000-8000-000000000001',
  'f0000000-0000-4000-8000-000000000001',
  'f1000000-0000-4000-8000-000000000001',
  'a3_test_owner',null,'a3-test-owner-identifier',
  'pending',true,true
);

insert into public.network_account_verification_requests (
  id, user_network_account_id, user_id, code_hash, expires_at, status, attempts_used
) values (
  'f5000000-0000-4000-8000-000000000001',
  'f4000000-0000-4000-8000-000000000001',
  'f0000000-0000-4000-8000-000000000001',
  repeat('a',64),now() + interval '1 day','pending',1
);

insert into public.network_account_verification_attempts (
  id, request_id, user_id, attempt_number, screenshot_path, result, failure_reason
) values (
  'f6000000-0000-4000-8000-000000000001',
  'f5000000-0000-4000-8000-000000000001',
  'f0000000-0000-4000-8000-000000000001',
  1,'synthetic/a3-test-attempt.png','not_matched','synthetic test fixture'
);

insert into public.network_account_evidence (
  id, user_network_account_id, user_id, recorded_by, source,
  profile_photo_present, profile_is_public, public_post_count,
  observed_identifier, identity_matches, required_public_posts,
  evidence_screenshot_path
) values (
  'f7000000-0000-4000-8000-000000000001',
  'f4000000-0000-4000-8000-000000000001',
  'f0000000-0000-4000-8000-000000000001',
  null,'automatic',true,true,3,
  'a3-test-owner-identifier',true,3,null
);

set local session_replication_role = origin;

-- Effective ACL baseline: no anon/service access, and finance stays fully closed.
do $acl_assertions$
declare
  v_table text;
  v_col record;
  v_finance text[] := array[
    'wallets','wallet_transactions','payment_methods',
    'exchange_rate_quotes','deposit_requests','withdrawal_requests'
  ];
  v_target text[] := array[
    'profiles','user_roles','admin_roles','admin_permissions',
    'admin_role_permissions','admin_user_roles','networks','services',
    'service_instruction_templates','user_network_accounts',
    'network_account_verification_requests',
    'network_account_verification_attempts','network_account_evidence'
  ];
begin
  foreach v_table in array v_target || v_finance loop
    if has_table_privilege('anon',format('public.%I',v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_table_privilege('service_role',format('public.%I',v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A3.2 test: anon/service_role has a table grant on public.%',v_table;
    end if;
  end loop;

  foreach v_table in array v_finance loop
    if has_table_privilege('authenticated',format('public.%I',v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A3.2 test: authenticated has a direct grant on finance table public.%',v_table;
    end if;

    for v_col in
      select a.attname as column_name
      from pg_attribute a
      where a.attrelid=to_regclass(format('public.%I',v_table))
        and a.attnum>0 and not a.attisdropped
    loop
      if has_column_privilege('anon',format('public.%I',v_table),v_col.column_name,'SELECT')
         or has_column_privilege('authenticated',format('public.%I',v_table),v_col.column_name,'SELECT')
         or has_column_privilege('service_role',format('public.%I',v_table),v_col.column_name,'SELECT') then
        raise exception 'A3.2 test: finance column public.%.% is selectable by an API role',
          v_table,v_col.column_name;
      end if;
    end loop;
  end loop;

  if not has_column_privilege('authenticated','public.profiles','username','UPDATE')
     or has_column_privilege('authenticated','public.profiles','account_status','UPDATE')
     or has_column_privilege('authenticated','public.services','advertiser_price_per_1000','SELECT')
     or has_column_privilege('authenticated','public.services','worker_reward_per_1000','SELECT')
     or has_column_privilege('authenticated','public.services','platform_commission_per_1000','SELECT')
     or has_column_privilege('authenticated','public.service_instruction_templates','created_by','SELECT')
     or has_column_privilege('authenticated','public.network_account_verification_requests','code_hash','SELECT') then
    raise exception 'A3.2 test: a sensitive column has an unexpected grant';
  end if;

  if (select count(*) from pg_policies where schemaname='public' and tablename=any(v_target)) <> 14 then
    raise exception 'A3.2 test: expected 14 consolidated non-financial policies';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='public' and tablename=any(v_finance)
  ) then
    raise exception 'A3.2 test: a finance table has an RLS policy';
  end if;

  if exists (
    select 1 from public.wallets
    where user_id in (
      'f0000000-0000-4000-8000-000000000001',
      'f0000000-0000-4000-8000-000000000002',
      'f0000000-0000-4000-8000-000000000003'
    )
  ) then
    raise exception 'A3.2 test: Auth trigger unexpectedly created a wallet fixture';
  end if;
end;
$acl_assertions$;

-- anon has no table/column access.
set local role anon;
do $anon_denial$
declare
  v_denied boolean := false;
begin
  begin
    perform 1 from public.profiles;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: anon unexpectedly read profiles'; end if;
end;
$anon_denial$;
reset role;

-- Owner: own profile/role/network-account verification rows only.
set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-4000-8000-000000000001';

do $owner_assertions$
declare
  v_count integer;
  v_denied boolean;
begin
  if auth.uid() <> 'f0000000-0000-4000-8000-000000000001'::uuid then
    raise exception 'A3.2 test: owner JWT subject did not resolve through auth.uid()';
  end if;

  select count(*) into v_count from public.profiles;
  if v_count <> 1 then raise exception 'A3.2 test: profile owner sees %, expected 1',v_count; end if;

  select count(*) into v_count from public.profiles
  where id='f0000000-0000-4000-8000-000000000002';
  if v_count <> 0 then raise exception 'A3.2 test: profile owner can see another user profile'; end if;

  select count(*) into v_count from public.user_roles;
  if v_count <> 1 then raise exception 'A3.2 test: user sees other users role rows'; end if;

  select count(*) into v_count from public.admin_roles;
  if v_count <> 0 then raise exception 'A3.2 test: non-Admin can read Admin role catalogue'; end if;

  if private.is_admin() then raise exception 'A3.2 test: ordinary user resolved as Admin'; end if;

  select count(*) into v_count from public.networks where is_enabled;
  if v_count <> 1 then raise exception 'A3.2 test: enabled network catalogue count mismatch'; end if;

  select count(*) into v_count from public.networks where id='f1000000-0000-4000-8000-000000000002';
  if v_count <> 0 then raise exception 'A3.2 test: ordinary user can see a disabled network'; end if;

  select count(*) into v_count from public.services;
  if v_count <> 1 then raise exception 'A3.2 test: service rows are not constrained by enabled parent network'; end if;

  select count(*) into v_count from public.service_instruction_templates;
  if v_count <> 1 then raise exception 'A3.2 test: active instruction template is not visible'; end if;

  select count(*) into v_count from public.user_network_accounts;
  if v_count <> 1 then raise exception 'A3.2 test: owner cannot read their linked account'; end if;

  select count(*) into v_count from public.network_account_verification_requests;
  if v_count <> 1 then raise exception 'A3.2 test: owner cannot read safe verification metadata'; end if;

  select count(*) into v_count from public.network_account_verification_attempts;
  if v_count <> 1 then raise exception 'A3.2 test: owner cannot read their attempt history'; end if;

  select count(*) into v_count from public.network_account_evidence;
  if v_count <> 1 then raise exception 'A3.2 test: owner cannot read their evidence row'; end if;

  v_denied := false;
  begin
    perform advertiser_price_per_1000 from public.services;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: service price column is readable'; end if;

  v_denied := false;
  begin
    perform created_by from public.service_instruction_templates;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: instruction created_by is readable'; end if;

  v_denied := false;
  begin
    perform code_hash from public.network_account_verification_requests;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: verification code_hash is readable'; end if;

  v_denied := false;
  begin
    perform 1 from public.payment_methods;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: payment_methods is readable'; end if;

  v_denied := false;
  begin
    perform 1 from public.wallets;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: wallets is readable'; end if;

  update public.profiles
     set username='a3_owner_updated'
   where id=auth.uid();
  get diagnostics v_count = row_count;
  if v_count <> 1 then raise exception 'A3.2 test: owner profile allow-listed update changed % rows',v_count; end if;

  v_denied := false;
  begin
    update public.profiles set account_status='suspended'
    where id=auth.uid();
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: owner can update protected account_status'; end if;

  if has_table_privilege('authenticated','public.user_network_accounts','INSERT')
     or has_table_privilege('authenticated','public.user_network_accounts','UPDATE')
     or has_table_privilege('authenticated','public.network_account_evidence','INSERT')
     or has_table_privilege('authenticated','public.admin_user_roles','INSERT') then
    raise exception 'A3.2 test: direct write grant exists on an RPC-managed table';
  end if;
end;
$owner_assertions$;
reset role;

-- Stranger: own profile/role only; cannot see the owner's verification objects.
set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-4000-8000-000000000002';

do $stranger_assertions$
declare
  v_count integer;
begin
  select count(*) into v_count from public.profiles;
  if v_count <> 1 then raise exception 'A3.2 test: stranger sees %, expected only own profile',v_count; end if;

  select count(*) into v_count from public.profiles
  where id='f0000000-0000-4000-8000-000000000001';
  if v_count <> 0 then raise exception 'A3.2 test: stranger can read owner profile'; end if;

  select count(*) into v_count from public.user_roles;
  if v_count <> 1 then raise exception 'A3.2 test: stranger sees another users role'; end if;

  if (select count(*) from public.admin_permissions) <> 0
     or (select count(*) from public.admin_roles) <> 0
     or (select count(*) from public.admin_user_roles) <> 0 then
    raise exception 'A3.2 test: stranger can read Admin catalogue/membership';
  end if;

  if (select count(*) from public.user_network_accounts) <> 0
     or (select count(*) from public.network_account_verification_requests) <> 0
     or (select count(*) from public.network_account_verification_attempts) <> 0
     or (select count(*) from public.network_account_evidence) <> 0 then
    raise exception 'A3.2 test: stranger can read another users account verification data';
  end if;
end;
$stranger_assertions$;
reset role;

-- Synthetic Moderator: proves permission-scoped Admin reads without creating
-- or assigning a Super Admin, and shows that unrelated catalogue permissions
-- are not inferred from a generic Admin label.
set local role authenticated;
set local request.jwt.claim.sub = 'f0000000-0000-4000-8000-000000000003';

do $moderator_assertions$
declare
  v_count integer;
begin
  if not private.is_admin()
     or not private.has_admin_permission('users.view')
     or not private.has_admin_permission('verification.view') then
    raise exception 'A3.2 test: synthetic Moderator did not resolve its assigned permissions';
  end if;

  if private.has_admin_permission('services.manage')
     or private.has_admin_permission('networks.manage')
     or private.has_admin_permission('admin_security.view') then
    raise exception 'A3.2 test: Moderator received an unrelated permission';
  end if;

  select count(*) into v_count from public.profiles;
  if v_count <> 3 then raise exception 'A3.2 test: users.view Admin sees %, expected 3',v_count; end if;

  select count(*) into v_count from public.user_roles;
  if v_count <> 3 then raise exception 'A3.2 test: users.view Admin sees %, expected 3 role rows',v_count; end if;

  select count(*) into v_count from public.admin_roles;
  if v_count <> 4 then raise exception 'A3.2 test: Admin cannot read role catalogue'; end if;

  select count(*) into v_count from public.admin_permissions;
  if v_count <> 43 then raise exception 'A3.2 test: Admin cannot read permission catalogue'; end if;

  select count(*) into v_count from public.admin_role_permissions;
  if v_count <> 77 then raise exception 'A3.2 test: Admin cannot read role-permission catalogue'; end if;

  select count(*) into v_count from public.admin_user_roles;
  if v_count <> 1 then raise exception 'A3.2 test: moderator sees more than own membership without admin_security.view'; end if;

  if (select count(*) from public.user_network_accounts) <> 1
     or (select count(*) from public.network_account_verification_requests) <> 1
     or (select count(*) from public.network_account_verification_attempts) <> 1
     or (select count(*) from public.network_account_evidence) <> 1 then
    raise exception 'A3.2 test: verification.view Admin cannot read verification review records';
  end if;

  if (select count(*) from public.networks where id='f1000000-0000-4000-8000-000000000002') <> 0 then
    raise exception 'A3.2 test: Moderator can view a disabled network without network permission';
  end if;
end;
$moderator_assertions$;
reset role;

-- No synthetic user, Admin membership, verification row, catalogue row or
-- wallet row is committed. The test caller must retain this rollback.
rollback;
