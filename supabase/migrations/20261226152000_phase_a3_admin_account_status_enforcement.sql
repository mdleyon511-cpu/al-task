
-- Phase A.3.3 — Enforce active-account status in every caller-scoped Admin gate.
-- Finding: a rollback-only synthetic test demonstrated that a suspended account
-- with an Admin role still received is_admin()/has_admin_permission() = true.
-- This migration closes that authorization gap without enabling any business RPC.

do $preflight$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.admin_user_roles') is null
     or to_regclass('public.admin_roles') is null
     or to_regclass('public.admin_role_permissions') is null
     or to_regclass('public.admin_permissions') is null then
    raise exception 'A3.3 preflight: Admin/profile tables are missing';
  end if;

  if to_regprocedure('private.is_account_active(uuid)') is null
     or to_regprocedure('private.is_admin()') is null
     or to_regprocedure('private.has_admin_permission(text)') is null
     or to_regprocedure('private.has_any_admin_permission(text[])') is null then
    raise exception 'A3.3 preflight: required identity/account-state helper is missing';
  end if;

  if not has_function_privilege('authenticated','private.is_admin()','EXECUTE')
     or not has_function_privilege('authenticated','private.has_admin_permission(text)','EXECUTE')
     or not has_function_privilege('authenticated','private.has_any_admin_permission(text[])','EXECUTE') then
    raise exception 'A3.3 preflight: the three caller-scoped A3.1 helper grants are not present';
  end if;
end;
$preflight$;

-- RLS policies and all Admin RPCs ultimately rely on these three caller-scoped
-- helpers. A role assignment alone is no longer sufficient: the current actor's
-- profile must exist and account_status must be active.
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.admin_user_roles aur
    join public.profiles p on p.id = aur.user_id
    where aur.user_id = (select auth.uid())
      and p.account_status = 'active'
  );
$function$;

create or replace function private.has_admin_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.admin_user_roles aur
    join public.profiles p on p.id = aur.user_id
    join public.admin_roles ar on ar.id = aur.role_id
    where aur.user_id = (select auth.uid())
      and p.account_status = 'active'
      and (
        ar.code = 'super_admin'
        or exists (
          select 1
          from public.admin_role_permissions arp
          join public.admin_permissions ap on ap.id = arp.permission_id
          where arp.role_id = ar.id and ap.code = p_permission
        )
      )
  );
$function$;

create or replace function private.has_any_admin_permission(p_permissions text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.admin_user_roles aur
    join public.profiles p on p.id = aur.user_id
    join public.admin_roles ar on ar.id = aur.role_id
    where aur.user_id = (select auth.uid())
      and p.account_status = 'active'
      and (
        ar.code = 'super_admin'
        or exists (
          select 1
          from public.admin_role_permissions arp
          join public.admin_permissions ap on ap.id = arp.permission_id
          where arp.role_id = ar.id and ap.code = any (p_permissions)
        )
      )
  );
$function$;

-- The full business-functions migration may be applied later than the current
-- partial Staging schema. Define the hardened internal gates now as well, so
-- every subsequently installed Admin SECURITY DEFINER RPC has a safe helper.
create or replace function private.require_active_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not private.is_account_active(v_uid) then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  return v_uid;
end;
$function$;

create or replace function private.require_admin_permission(p_permission text)
returns uuid
language plpgsql
stable
set search_path = ''
as $function$
declare
  v_uid uuid := private.require_active_user();
begin
  if not private.has_admin_permission(p_permission) then
    raise exception 'missing_admin_permission:%', p_permission using errcode = '42501';
  end if;
  return v_uid;
end;
$function$;

create or replace function private.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.admin_user_roles aur
    join public.admin_roles ar on ar.id = aur.role_id
    join public.profiles p on p.id = aur.user_id
    where aur.user_id = (select auth.uid())
      and p.account_status = 'active'
      and ar.code = 'super_admin'
  );
$function$;

comment on function private.is_admin() is
  'SECURITY DEFINER: true only when auth.uid() has an Admin role and an active profile.';
comment on function private.has_admin_permission(text) is
  'SECURITY DEFINER: true only when auth.uid() has an active profile and the requested Admin permission.';
comment on function private.has_any_admin_permission(text[]) is
  'SECURITY DEFINER: true only when auth.uid() has an active profile and at least one requested Admin permission.';
comment on function private.require_admin_permission(text) is
  'Internal Admin RPC guard: requires auth.uid(), an active account, and the exact requested permission.';
comment on function private.is_super_admin() is
  'SECURITY DEFINER: true only when auth.uid() is an active Super Admin.';

-- Keep these authorization helpers callable only from owner-controlled
-- SECURITY DEFINER wrappers. The three existing identity-scoped helpers above
-- retain their narrowly required authenticated EXECUTE grants.
revoke execute on function private.require_active_user() from public, anon, authenticated, service_role;
revoke execute on function private.require_admin_permission(text) from public, anon, authenticated, service_role;
revoke execute on function private.is_super_admin() from public, anon, authenticated, service_role;

do $verify$
declare
  v_auth_private_exec integer;
begin
  if not has_function_privilege('authenticated','private.is_admin()','EXECUTE')
     or not has_function_privilege('authenticated','private.has_admin_permission(text)','EXECUTE')
     or not has_function_privilege('authenticated','private.has_any_admin_permission(text[])','EXECUTE') then
    raise exception 'A3.3 verification: required caller-scoped Admin helper grant was lost';
  end if;

  if has_function_privilege('authenticated','private.require_active_user()','EXECUTE')
     or has_function_privilege('authenticated','private.require_admin_permission(text)','EXECUTE')
     or has_function_privilege('authenticated','private.is_super_admin()','EXECUTE')
     or has_function_privilege('service_role','private.require_admin_permission(text)','EXECUTE')
     or has_function_privilege('anon','private.require_admin_permission(text)','EXECUTE') then
    raise exception 'A3.3 verification: an internal authorization helper is directly executable by an API role';
  end if;

  select count(*) into v_auth_private_exec
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and has_function_privilege('authenticated',p.oid,'EXECUTE');

  if v_auth_private_exec <> 3 then
    raise exception 'A3.3 verification: authenticated can execute % private functions, expected exactly 3',
      v_auth_private_exec;
  end if;

  if not exists (
    select 1 from pg_proc p
    where p.oid = 'private.is_admin()'::regprocedure
      and p.prosecdef and p.proconfig @> array['search_path=""']
  ) or not exists (
    select 1 from pg_proc p
    where p.oid = 'private.has_admin_permission(text)'::regprocedure
      and p.prosecdef and p.proconfig @> array['search_path=""']
  ) or not exists (
    select 1 from pg_proc p
    where p.oid = 'private.has_any_admin_permission(text[])'::regprocedure
      and p.prosecdef and p.proconfig @> array['search_path=""']
  ) then
    raise exception 'A3.3 verification: Admin helper SECURITY DEFINER/search_path contract is invalid';
  end if;
end;
$verify$;
