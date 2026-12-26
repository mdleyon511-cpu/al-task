
-- Phase A.3.7.1 — service-only profile status RPC regression.
-- Synthetic Auth/profile data is isolated in this transaction and rolled back.

begin;

do $preflight$
begin
  if to_regprocedure('public.service_is_account_active(uuid)') is null then
    raise exception 'A3.7.1 test: service_is_account_active(uuid) is missing';
  end if;

  if exists (
    select 1 from auth.users
    where id='f0000000-0000-4000-8000-00000000a371'
  ) then
    raise exception 'A3.7.1 test: synthetic Auth id collision';
  end if;
end;
$preflight$;

do $acl$
begin
  if has_function_privilege('anon','public.service_is_account_active(uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.service_is_account_active(uuid)','EXECUTE') then
    raise exception 'A3.7.1 test: anon/authenticated can execute the service-only function';
  end if;

  if not has_function_privilege('service_role','public.service_is_account_active(uuid)','EXECUTE') then
    raise exception 'A3.7.1 test: service_role cannot execute the narrow status function';
  end if;

  if has_table_privilege('service_role','public.profiles','SELECT')
     or has_column_privilege('service_role','public.profiles','account_status','SELECT')
     or has_column_privilege('service_role','public.profiles','id','SELECT') then
    raise exception 'A3.7.1 test: service_role unexpectedly has direct profile SELECT';
  end if;
end;
$acl$;

-- Suppress Auth triggers only within this rollback-only test so no unrelated
-- profile/bootstrap side effects (including wallet fixtures) are created.
set local session_replication_role = replica;

insert into auth.users (
  id, aud, role, email, created_at, updated_at, is_sso_user, is_anonymous
) values (
  'f0000000-0000-4000-8000-00000000a371',
  'authenticated','authenticated','a371-active@example.invalid',
  now(),now(),false,false
);

insert into public.profiles (id, username, country, preferred_language)
values (
  'f0000000-0000-4000-8000-00000000a371',
  'a371_active_test','Bangladesh','en'
);

set local session_replication_role = origin;
set local request.jwt.claim.role = 'service_role';

do $service_checks$
declare
  v_active boolean;
begin
  select public.service_is_account_active('f0000000-0000-4000-8000-00000000a371')
    into v_active;
  if v_active is distinct from true then
    raise exception 'A3.7.1 test: active profile did not return true';
  end if;

  update public.profiles
     set account_status='suspended'
   where id='f0000000-0000-4000-8000-00000000a371';

  select public.service_is_account_active('f0000000-0000-4000-8000-00000000a371')
    into v_active;
  if v_active is distinct from false then
    raise exception 'A3.7.1 test: suspended profile did not return false';
  end if;

  if public.service_is_account_active('f0000000-0000-4000-8000-00000000a372') is distinct from false then
    raise exception 'A3.7.1 test: missing profile did not return false';
  end if;
end;
$service_checks$;

set local request.jwt.claim.role = 'authenticated';

do $caller_denial$
begin
  begin
    perform public.service_is_account_active('f0000000-0000-4000-8000-00000000a371');
    raise exception 'A3.7.1 test: non-service JWT passed the server-only guard';
  exception when insufficient_privilege then
    null;
  end;
end;
$caller_denial$;

rollback;
