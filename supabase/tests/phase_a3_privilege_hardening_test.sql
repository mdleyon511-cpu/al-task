-- A.3 privilege hardening regression assertions.
-- Run after the matching A.3 migration in a disposable PostgreSQL/Supabase test DB.
-- Plain SQL DO-block assertions intentionally do not require pgTAP.

do $a3_test$
declare
  v_count integer;
begin
  if has_function_privilege('anon','public.rls_auto_enable()','EXECUTE')
     or has_function_privilege('authenticated','public.rls_auto_enable()','EXECUTE')
     or has_function_privilege('service_role','public.rls_auto_enable()','EXECUTE') then
    raise exception 'A3 regression: RLS event-trigger function is callable by an API role';
  end if;

  if has_function_privilege('anon','private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)','EXECUTE')
     or has_function_privilege('authenticated','private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)','EXECUTE')
     or has_function_privilege('service_role','private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)','EXECUTE') then
    raise exception 'A3 regression: private ledger helper is callable by an API role';
  end if;

  if has_function_privilege('authenticated','private.admin_role_codes(uuid)','EXECUTE')
     or has_function_privilege('authenticated','private.is_account_active(uuid)','EXECUTE') then
    raise exception 'A3 regression: arbitrary-user lookup helper is callable by authenticated';
  end if;

  if not has_function_privilege('authenticated','private.is_admin()','EXECUTE')
     or not has_function_privilege('authenticated','private.has_admin_permission(text)','EXECUTE')
     or not has_function_privilege('authenticated','private.has_any_admin_permission(text[])','EXECUTE') then
    raise exception 'A3 regression: required auth.uid()-scoped Admin helper is not executable';
  end if;

  select count(*) into v_count
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r','p')
    and (
      has_table_privilege('anon', c.oid, 'TRUNCATE,REFERENCES,TRIGGER')
      or has_table_privilege('authenticated', c.oid, 'TRUNCATE,REFERENCES,TRIGGER')
      or has_table_privilege('service_role', c.oid, 'TRUNCATE,REFERENCES,TRIGGER')
    );
  if v_count <> 0 then
    raise exception 'A3 regression: % public tables still expose dangerous table privileges', v_count;
  end if;

  if exists (
    select 1
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    where d.defaclrole = 'postgres'::regrole
      and d.defaclnamespace = 'public'::regnamespace
      and d.defaclobjtype = 'r'
      and (a.grantee = 0 or a.grantee in (
        select oid from pg_roles where rolname in ('anon','authenticated','service_role')
      ))
  ) then
    raise exception 'A3 regression: future public tables still inherit API-role grants';
  end if;

  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private')
      and p.prosecdef
      and not exists (
        select 1 from unnest(coalesce(p.proconfig, array[]::text[])) cfg
        where cfg like 'search_path=%'
      )
  ) then
    raise exception 'A3 regression: SECURITY DEFINER function has no pinned search_path';
  end if;
end;
$a3_test$;


-- Verify effective default privileges, not only pg_default_acl metadata.
-- Dynamic CREATE/DROP executes inside this transaction and leaves no probe function.
do $a3_default_function_test$
begin
  execute 'create function public.__a3_default_function_acl_test() returns integer language sql as $$ select 1 $$';
  execute 'create function private.__a3_default_function_acl_test() returns integer language sql as $$ select 1 $$';

  if has_function_privilege('anon','public.__a3_default_function_acl_test()','EXECUTE')
     or has_function_privilege('authenticated','public.__a3_default_function_acl_test()','EXECUTE')
     or has_function_privilege('service_role','public.__a3_default_function_acl_test()','EXECUTE') then
    raise exception 'A3 regression: newly created public function inherits API EXECUTE';
  end if;

  if has_function_privilege('anon','private.__a3_default_function_acl_test()','EXECUTE')
     or has_function_privilege('authenticated','private.__a3_default_function_acl_test()','EXECUTE')
     or has_function_privilege('service_role','private.__a3_default_function_acl_test()','EXECUTE') then
    raise exception 'A3 regression: newly created private function inherits API EXECUTE';
  end if;

  execute 'drop function public.__a3_default_function_acl_test()';
  execute 'drop function private.__a3_default_function_acl_test()';
end;
$a3_default_function_test$;
