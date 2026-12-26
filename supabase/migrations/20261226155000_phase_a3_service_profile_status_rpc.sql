
-- Phase A.3.7.1 — Minimal service-role profile status check.
--
-- The server upload adapter previously performed a direct service-role SELECT
-- against public.profiles. A3.1 intentionally removed Data API table grants
-- from service_role. Replace that query with one narrow RPC that returns only
-- a boolean and is callable only with a service_role JWT.
--
-- No table, column, Storage, wallet, payment, deposit, withdrawal, or campaign
-- privileges are granted by this migration.

do $preflight$
begin
  if to_regclass('public.profiles') is null
     or not exists (
       select 1 from information_schema.columns
       where table_schema='public' and table_name='profiles' and column_name='account_status'
     ) then
    raise exception 'A3.7.1 preflight: public.profiles.account_status is missing';
  end if;

  if to_regprocedure('public.service_is_account_active(uuid)') is not null then
    raise exception 'A3.7.1 preflight: service_is_account_active(uuid) already exists; review before replacing';
  end if;
end;
$preflight$;

create function public.service_is_account_active(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if p_user_id is null then
    return false;
  end if;

  return exists (
    select 1
    from public.profiles p
    where p.id = p_user_id
      and p.account_status = 'active'
  );
end;
$function$;

revoke all on function public.service_is_account_active(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.service_is_account_active(uuid) to service_role;

comment on function public.service_is_account_active(uuid) is
  'Trusted server-only check: returns only whether a supplied profile id is active. SECURITY DEFINER, empty search_path, requires auth.role()=service_role.';

do $verify$
begin
  if has_function_privilege('anon','public.service_is_account_active(uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.service_is_account_active(uuid)','EXECUTE')
     or exists (
       select 1
       from pg_proc p
       cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       where p.oid = 'public.service_is_account_active(uuid)'::regprocedure
         and a.grantee = 0
         and a.privilege_type = 'EXECUTE'
     ) then
    raise exception 'A3.7.1 verification: an untrusted role can execute service_is_account_active(uuid)';
  end if;

  if not has_function_privilege('service_role','public.service_is_account_active(uuid)','EXECUTE') then
    raise exception 'A3.7.1 verification: service_role is missing the explicit RPC grant';
  end if;

  if has_table_privilege('service_role','public.profiles','SELECT')
     or has_column_privilege('service_role','public.profiles','account_status','SELECT')
     or has_column_privilege('service_role','public.profiles','id','SELECT') then
    raise exception 'A3.7.1 verification: the migration unexpectedly granted direct profile-table access';
  end if;
end;
$verify$;
