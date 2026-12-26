-- Phase A.3: fail-closed privilege hardening for the partial Staging schema.
-- This migration intentionally creates no RLS policies and grants no table access.
-- Finance-related internal functions remain owner-only until a separately reviewed,
-- finance-excluded application access model is approved.

do $preflight$
begin
  if to_regprocedure('public.rls_auto_enable()') is null then
    raise exception 'A3 preflight failed: public.rls_auto_enable() is missing';
  end if;
  if to_regprocedure('private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)') is null then
    raise exception 'A3 preflight failed: internal wallet helper signature is missing';
  end if;
  if to_regprocedure('private.is_admin()') is null
     or to_regprocedure('private.has_admin_permission(text)') is null
     or to_regprocedure('private.has_any_admin_permission(text[])') is null then
    raise exception 'A3 preflight failed: required auth.uid()-scoped permission helpers are missing';
  end if;
end;
$preflight$;

-- Remove direct Data API privileges from all current public tables and sequences.
-- No current application table is exposed until a later, table-specific grant + policy.
revoke all privileges on all tables in schema public
  from public, anon, authenticated, service_role;
revoke all privileges on all sequences in schema public
  from public, anon, authenticated, service_role;

-- The partial base schema has no public RPC surface that should be callable by API roles.
-- The RLS event trigger is invoked by PostgreSQL's event-trigger mechanism; API roles
-- do not need EXECUTE on it.
revoke execute on all functions in schema public
  from public, anon, authenticated, service_role;

-- Private helper functions are internal implementation details. In particular,
-- no client or service API role may call the internal ledger helper, arbitrary-user
-- account/admin lookup helpers, or trigger functions directly.
revoke execute on all functions in schema private
  from public, anon, authenticated, service_role;

-- Policies in the next non-financial security step need exactly these three
-- caller-scoped checks. Their bodies derive identity only from auth.uid().
grant usage on schema private to authenticated;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.has_admin_permission(text) to authenticated;
grant execute on function private.has_any_admin_permission(text[]) to authenticated;

-- Future public objects created by the migration owner must remain closed by
-- default. Every future exposed table/function must receive an explicit,
-- reviewed grant alongside its operation-specific RLS policy.
alter default privileges for role postgres in schema public
  revoke all on tables from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private
  revoke execute on functions from public, anon, authenticated, service_role;

-- Fail the migration if a privileged API path remains.
do $verify$
declare
  v_bad_tables integer;
begin
  if has_function_privilege('anon','public.rls_auto_enable()','EXECUTE')
     or has_function_privilege('authenticated','public.rls_auto_enable()','EXECUTE')
     or has_function_privilege('service_role','public.rls_auto_enable()','EXECUTE') then
    raise exception 'A3 verification failed: RLS event-trigger function is still executable by an API role';
  end if;

  if has_function_privilege('anon','private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)','EXECUTE')
     or has_function_privilege('authenticated','private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)','EXECUTE')
     or has_function_privilege('service_role','private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)','EXECUTE') then
    raise exception 'A3 verification failed: internal ledger helper is still executable by an API role';
  end if;

  if not has_function_privilege('authenticated','private.is_admin()','EXECUTE')
     or not has_function_privilege('authenticated','private.has_admin_permission(text)','EXECUTE')
     or not has_function_privilege('authenticated','private.has_any_admin_permission(text[])','EXECUTE') then
    raise exception 'A3 verification failed: required identity-scoped Admin helpers are not executable by authenticated';
  end if;

  select count(*) into v_bad_tables
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r','p')
    and (
      has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    );

  if v_bad_tables <> 0 then
    raise exception 'A3 verification failed: % public tables still have API-role privileges', v_bad_tables;
  end if;
end;
$verify$;
