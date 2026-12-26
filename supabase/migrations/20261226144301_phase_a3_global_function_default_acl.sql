-- Close PostgreSQL's inherited global PUBLIC EXECUTE default for functions
-- created by the postgres migration role. Per-schema REVOKE statements alone
-- cannot cancel PostgreSQL's global default grant.
--
-- Supabase-managed schema-specific defaults (for example storage) remain
-- separate and are intentionally not changed by this global statement.

alter default privileges for role postgres
  revoke execute on functions from public, anon, authenticated, service_role;

do $verify$
declare
  v_anon oid := (select oid from pg_roles where rolname='anon');
  v_authenticated oid := (select oid from pg_roles where rolname='authenticated');
  v_service oid := (select oid from pg_roles where rolname='service_role');
begin
  if exists (
    select 1
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    where d.defaclrole='postgres'::regrole
      and d.defaclnamespace=0
      and d.defaclobjtype='f'
      and a.grantee in (0,v_anon,v_authenticated,v_service)
      and a.privilege_type='EXECUTE'
  ) then
    raise exception 'A3 default ACL verification failed: global function EXECUTE still granted to an API role';
  end if;
end;
$verify$;
