-- A.4 scratch-only, finance-excluded ACL baseline.
-- The full A.3.1 migration has a deliberate preflight dependency on the wallet
-- ledger function. This fixture recreates its non-financial default-deny
-- boundary without importing or defining any wallet/payment/withdrawal code.

revoke all privileges on all tables in schema public
  from public, anon, authenticated, service_role;
revoke all privileges on all sequences in schema public
  from public, anon, authenticated, service_role;

do $revoke_functions$
declare
  v_proc record;
begin
  for v_proc in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.prokind='f'
  loop
    execute format(
      'revoke all on function %s from public, anon, authenticated, service_role',
      v_proc.signature
    );
  end loop;
end;
$revoke_functions$;

grant usage on schema public to anon, authenticated, service_role;
grant usage on schema private to authenticated, service_role;

-- Only the three caller-scoped identity/permission predicates are restored.
grant execute on function private.is_admin() to authenticated;
grant execute on function private.has_admin_permission(text) to authenticated;
grant execute on function private.has_any_admin_permission(text[]) to authenticated;
