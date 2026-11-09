-- (1) Default privileges: future objects must not become executable by PUBLIC / anon / authenticated /
--     service_role automatically. (2) Trusted functions check the caller's role INSIDE the function, so an
--     accidental EXECUTE grant does not expose them. Runs as the migration role (postgres).
begin;
select plan(22);

-- ---- 1. pg_default_acl ------------------------------------------------------------------------------------
select ok(exists (select 1 from pg_default_acl d join pg_roles r on r.oid = d.defaclrole
                   where r.rolname = 'postgres' and d.defaclobjtype = 'f' and d.defaclnamespace = 0),
  'a GLOBAL default ACL entry for functions exists for the migration role (the PUBLIC default was revoked)');
select is((select count(*) from pg_default_acl d, aclexplode(d.defaclacl) a
            where d.defaclobjtype = 'f' and d.defaclnamespace = 0 and a.grantee = 0),
  0::bigint, 'the global default function ACL grants nothing to PUBLIC');
select is((select string_agg(distinct r.rolname, ',') from pg_default_acl d join pg_roles r on r.oid = d.defaclrole,
                 aclexplode(d.defaclacl) a
            where d.defaclobjtype = 'f' and d.defaclnamespace = 0 and a.grantee = d.defaclrole and r.rolname = 'postgres'),
  'postgres', 'the global default function ACL keeps EXECUTE for the owner only');
select is((select count(*) from pg_default_acl d, aclexplode(d.defaclacl) a
            where d.defaclobjtype = 'f' and d.defaclnamespace in (0, 'public'::regnamespace, 'private'::regnamespace)
              and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated', 'service_role')))),
  0::bigint, 'no default function ACL (global, public or private) grants EXECUTE to PUBLIC, anon, authenticated or service_role');
select is((select count(*) from pg_default_acl d, aclexplode(d.defaclacl) a
            where d.defaclobjtype = 'f' and d.defaclnamespace = (select oid from pg_namespace where nspname = 'extensions') and a.grantee = 0),
  1::bigint, 'documented exception: only schema extensions keeps PUBLIC EXECUTE for functions of later-installed extensions');
select is((select count(*) from pg_default_acl d, aclexplode(d.defaclacl) a
            where d.defaclobjtype in ('r', 'S') and d.defaclnamespace = 'public'::regnamespace
              and a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated', 'service_role'))),
  0::bigint, 'no default table / sequence ACL in schema public grants anything to anon, authenticated or service_role');

-- behavioural proof: a brand-new function is closed to everybody except its owner
create function public.zz_probe_public() returns integer language sql as 'select 1';
create function private.zz_probe_private() returns integer language sql as 'select 1';
create table public.zz_probe_table (id integer);
select ok(not has_function_privilege('anon', 'public.zz_probe_public()', 'EXECUTE')
      and not has_function_privilege('authenticated', 'public.zz_probe_public()', 'EXECUTE')
      and not has_function_privilege('service_role', 'public.zz_probe_public()', 'EXECUTE'),
  'a NEW function in public is not executable by anon, authenticated or service_role');
select is((select count(*) from pg_proc p, aclexplode(p.proacl) a where p.proname = 'zz_probe_public' and a.grantee = 0),
  0::bigint, 'a NEW function in public has no PUBLIC EXECUTE entry');
select ok(p.proacl is not null, 'the new function has an explicit ACL (not the implicit PUBLIC default)')
  from pg_proc p where p.proname = 'zz_probe_public';
select ok(not has_function_privilege('anon', 'private.zz_probe_private()', 'EXECUTE')
      and not has_function_privilege('authenticated', 'private.zz_probe_private()', 'EXECUTE')
      and not has_function_privilege('service_role', 'private.zz_probe_private()', 'EXECUTE'),
  'a NEW function in private is not executable by anon, authenticated or service_role');
select ok(not has_table_privilege('anon', 'public.zz_probe_table', 'SELECT')
      and not has_table_privilege('authenticated', 'public.zz_probe_table', 'SELECT')
      and not has_table_privilege('service_role', 'public.zz_probe_table', 'SELECT'),
  'a NEW table in public is not readable by anon, authenticated or service_role either');
select is((select count(*) from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and a.grantee = 0
              and p.proname not like 'zz\_probe%'),
  0::bigint, 'no EXISTING function in public or private is executable by PUBLIC');

-- ---- 1b. verification code hash visibility --------------------------------------------------------------------
select ok(not has_column_privilege('anon', 'public.network_account_verification_requests', 'code_hash', 'SELECT')
      and not has_column_privilege('authenticated', 'public.network_account_verification_requests', 'code_hash', 'SELECT'),
  'anon and authenticated cannot read network_account_verification_requests.code_hash');
select ok(has_column_privilege('service_role', 'public.network_account_verification_requests', 'code_hash', 'SELECT'),
  'the trusted service_role can read code_hash (it has SELECT on all tables and must compare the bio code)');
select ok(not has_any_column_privilege('service_role', 'public.network_account_verification_requests', 'UPDATE'),
  'service_role still cannot UPDATE verification requests directly');

-- ---- 2. in-function role checks (accidental EXECUTE grants are simulated) --------------------------------------
grant execute on function public.release_expired_reservations() to anon, authenticated;
grant execute on function public.complete_automatic_review(uuid, boolean, text, jsonb) to anon, authenticated;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000501', 'role-check@example.test');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000501","role":"authenticated"}';
select throws_ok($$select public.release_expired_reservations()$$, '42501', 'not_authorised',
  'release_expired_reservations refuses an authenticated user even when EXECUTE was granted by mistake');
select throws_ok($$select public.complete_automatic_review(gen_random_uuid(), true)$$, '42501', 'not_authorised',
  'complete_automatic_review refuses an authenticated user even when EXECUTE was granted by mistake');
reset role;
set local role anon;
set local "request.jwt.claims" to '{"role":"anon"}';
select throws_ok($$select public.release_expired_reservations()$$, '42501', 'not_authorised', 'release_expired_reservations refuses anon');
select throws_ok($$select public.complete_automatic_review(gen_random_uuid(), true)$$, '42501', 'not_authorised', 'complete_automatic_review refuses anon');
reset role;
set local role service_role;
set local "request.jwt.claims" to '{"role":"authenticated"}';
select throws_ok($$select public.release_expired_reservations()$$, '42501', 'not_authorised',
  'the check reads the JWT role claim: the database role service_role without the service_role claim is refused');
set local "request.jwt.claims" to '{"role":"service_role"}';
select lives_ok($$select public.release_expired_reservations()$$, 'service_role (JWT role claim) can run the sweeper');
select lives_ok($$do $t$ begin
  begin perform public.complete_automatic_review(gen_random_uuid(), true);
  exception when sqlstate '42501' then raise; when others then null; end;
end $t$ $$, 'service_role passes the role check of complete_automatic_review (it then fails later on the unknown submission, not on authorisation)');
reset role;

select * from finish();
rollback;
