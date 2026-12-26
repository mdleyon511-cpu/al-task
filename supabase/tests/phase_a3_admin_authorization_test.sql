
-- Phase A.3.3 — Active-account Admin authorization regression tests.
-- Synthetic users only. This test always ends in ROLLBACK.
-- No wallet/payment/deposit/withdrawal/campaign RPC is called.
begin;

do $preflight$
begin
  if exists (
    select 1 from auth.users
    where id in (
      'f3000000-0000-4000-8000-000000000001',
      'f3000000-0000-4000-8000-000000000002',
      'f3000000-0000-4000-8000-000000000003'
    )
  ) then
    raise exception 'A3.3 fixture UUID collision in auth.users';
  end if;
  if not exists (select 1 from public.admin_roles where code='moderator')
     or not exists (select 1 from public.admin_roles where code='super_admin') then
    raise exception 'A3.3 test requires the existing Moderator and Super Admin role definitions';
  end if;
end;
$preflight$;

-- Suppress only the signup trigger inside this test transaction; it creates
-- production wallet fixtures and is not part of this authorization test.
set local session_replication_role = replica;

insert into auth.users (
  id,aud,role,email,created_at,updated_at,is_sso_user,is_anonymous
) values
  ('f3000000-0000-4000-8000-000000000001','authenticated','authenticated','a33-active-moderator@example.invalid',now(),now(),false,false),
  ('f3000000-0000-4000-8000-000000000002','authenticated','authenticated','a33-suspended-moderator@example.invalid',now(),now(),false,false),
  ('f3000000-0000-4000-8000-000000000003','authenticated','authenticated','a33-active-super@example.invalid',now(),now(),false,false);

insert into public.profiles(id,username,account_status)
values
  ('f3000000-0000-4000-8000-000000000001','a33_active_mod','active'),
  ('f3000000-0000-4000-8000-000000000002','a33_suspended_mod','suspended'),
  ('f3000000-0000-4000-8000-000000000003','a33_active_super','active');

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'f3000000-0000-4000-8000-000000000001',id,null
from public.admin_roles where code='moderator';

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'f3000000-0000-4000-8000-000000000002',id,null
from public.admin_roles where code='moderator';

insert into public.admin_user_roles(user_id,role_id,assigned_by)
select 'f3000000-0000-4000-8000-000000000003',id,null
from public.admin_roles where code='super_admin';

set local session_replication_role = origin;

-- ACL: only the three identity-scoped predicates are directly callable by
-- authenticated. Internal guards and Super Admin helper stay owner-only.
do $acl_assertions$
begin
  if not has_function_privilege('authenticated','private.is_admin()','EXECUTE')
     or not has_function_privilege('authenticated','private.has_admin_permission(text)','EXECUTE')
     or not has_function_privilege('authenticated','private.has_any_admin_permission(text[])','EXECUTE') then
    raise exception 'A3.3: required caller-scoped helpers are not executable';
  end if;

  if has_function_privilege('authenticated','private.require_active_user()','EXECUTE')
     or has_function_privilege('authenticated','private.require_admin_permission(text)','EXECUTE')
     or has_function_privilege('authenticated','private.is_super_admin()','EXECUTE')
     or has_function_privilege('anon','private.require_admin_permission(text)','EXECUTE')
     or has_function_privilege('service_role','private.require_admin_permission(text)','EXECUTE') then
    raise exception 'A3.3: internal Admin guard is executable by an API role';
  end if;
end;
$acl_assertions$;

-- Active Moderator: existing permissions remain usable.
set local role authenticated;
set local request.jwt.claim.sub='f3000000-0000-4000-8000-000000000001';

do $active_moderator$
declare v_count integer;
begin
  if not private.is_admin()
     or not private.has_admin_permission('users.view')
     or not private.has_admin_permission('verification.view')
     or not private.has_any_admin_permission(array['task_reviews.review','users.view']) then
    raise exception 'A3.3: active Moderator lost legitimate permissions';
  end if;
  if private.is_super_admin() then
    raise exception 'A3.3: Moderator incorrectly resolved as Super Admin';
  end if;

  select count(*) into v_count from public.admin_roles;
  if v_count <> 4 then raise exception 'A3.3: active Moderator cannot read Admin role catalogue'; end if;

  select count(*) into v_count from public.profiles;
  if v_count <> 3 then raise exception 'A3.3: active users.view Moderator cannot see all 3 synthetic profiles'; end if;
end;
$active_moderator$;
reset role;

-- Suspended Moderator: the persisted role assignment must not authorize
-- Admin reads, RLS bypass through helpers, or the internal RPC gate.
set local role authenticated;
set local request.jwt.claim.sub='f3000000-0000-4000-8000-000000000002';

do $suspended_moderator$
declare v_count integer;
begin
  if private.is_admin()
     or private.has_admin_permission('users.view')
     or private.has_any_admin_permission(array['verification.view','task_reviews.review'])
     or private.is_super_admin() then
    raise exception 'A3.3: suspended Moderator retained Admin authorization';
  end if;

  select count(*) into v_count from public.admin_roles;
  if v_count <> 0 then raise exception 'A3.3: suspended Moderator can read Admin catalogue'; end if;

  select count(*) into v_count from public.profiles;
  if v_count <> 1 then raise exception 'A3.3: suspended Moderator can read another users profile'; end if;

  select count(*) into v_count from public.user_roles;
  if v_count <> 0 then raise exception 'A3.3: suspended Moderator can read another users application roles'; end if;
end;
$suspended_moderator$;
reset role;

-- Owner-context guard tests: a disabled Admin cannot pass the same internal
-- permission gate used by SECURITY DEFINER Admin RPCs.
do $internal_guard$
declare v_allowed boolean := false;
begin
  perform set_config('request.jwt.claim.sub','f3000000-0000-4000-8000-000000000001',true);
  if private.require_admin_permission('users.view') <> 'f3000000-0000-4000-8000-000000000001'::uuid then
    raise exception 'A3.3: active Admin guard returned the wrong actor';
  end if;

  perform set_config('request.jwt.claim.sub','f3000000-0000-4000-8000-000000000002',true);
  v_allowed := false;
  begin
    perform private.require_admin_permission('users.view');
    v_allowed := true;
  exception when insufficient_privilege then
    v_allowed := false;
  end;
  if v_allowed then
    raise exception 'A3.3: suspended Admin passed require_admin_permission';
  end if;

  if private.is_super_admin() then
    raise exception 'A3.3: suspended Moderator was treated as Super Admin';
  end if;

  perform set_config('request.jwt.claim.sub','f3000000-0000-4000-8000-000000000003',true);
  if not private.is_super_admin()
     or not private.has_admin_permission('admin_security.manage') then
    raise exception 'A3.3: active synthetic Super Admin lost its expected authorization';
  end if;
end;
$internal_guard$;

-- No test Auth user, Admin role assignment, profile, or wallet is committed.
rollback;
