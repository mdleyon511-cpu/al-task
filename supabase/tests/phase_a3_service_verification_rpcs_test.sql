
-- Phase A.3.7.2 — service-only verification RPC regression.
-- Requires the Phase 02 verification schema and navat_before_insert trigger.
-- All Auth/profile/network/account/request/attempt fixtures are rolled back.

begin;

do $preflight$
begin
  if to_regprocedure('public.service_get_verification_request(uuid)') is null
     or to_regprocedure('public.service_record_verification_attempt(uuid,text,public.verification_attempt_result,text)') is null then
    raise exception 'A3.7.2 test: service verification RPCs are missing';
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgrelid='public.network_account_verification_attempts'::regclass
      and tgname='navat_before_insert'
      and not tgisinternal
      and tgenabled='O'
  ) then
    raise exception 'A3.7.2 test: authoritative navat_before_insert trigger is missing or disabled';
  end if;

  if exists (
    select 1 from auth.users
    where id='f0000000-0000-4000-8000-000000007372'
  ) then
    raise exception 'A3.7.2 test: synthetic Auth id collision';
  end if;

  if exists (
    select 1 from public.networks
    where slug='a372-test-narrow-service-rpcs'
  ) then
    raise exception 'A3.7.2 test: synthetic network slug collision';
  end if;
end;
$preflight$;

do $acl$
declare
  v_table text;
  v_column record;
begin
  if has_function_privilege('anon','public.service_get_verification_request(uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.service_get_verification_request(uuid)','EXECUTE')
     or has_function_privilege('anon','public.service_record_verification_attempt(uuid,text,public.verification_attempt_result,text)','EXECUTE')
     or has_function_privilege('authenticated','public.service_record_verification_attempt(uuid,text,public.verification_attempt_result,text)','EXECUTE') then
    raise exception 'A3.7.2 test: anon/authenticated can execute a service-only verification RPC';
  end if;

  if not has_function_privilege('service_role','public.service_get_verification_request(uuid)','EXECUTE')
     or not has_function_privilege('service_role','public.service_record_verification_attempt(uuid,text,public.verification_attempt_result,text)','EXECUTE') then
    raise exception 'A3.7.2 test: service_role is missing an RPC grant';
  end if;

  if has_table_privilege('service_role','public.network_account_verification_requests','SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('service_role','public.network_account_verification_attempts','SELECT,INSERT,UPDATE,DELETE')
     or has_column_privilege('service_role','public.network_account_verification_requests','code_hash','SELECT')
     or has_column_privilege('service_role','public.network_account_verification_attempts','user_id','INSERT')
     or has_column_privilege('service_role','public.network_account_verification_attempts','attempt_number','INSERT') then
    raise exception 'A3.7.2 test: service_role has direct verification table/column privileges';
  end if;
  foreach v_table in array array[
    'network_account_verification_requests','network_account_verification_attempts'
  ] loop
    for v_column in
      select a.attname as column_name
      from pg_attribute a
      where a.attrelid=to_regclass(format('public.%I',v_table))
        and a.attnum>0 and not a.attisdropped
    loop
      if has_column_privilege('service_role',format('public.%I',v_table),v_column.column_name,'SELECT')
         or has_column_privilege('service_role',format('public.%I',v_table),v_column.column_name,'INSERT')
         or has_column_privilege('service_role',format('public.%I',v_table),v_column.column_name,'UPDATE')
         or has_column_privilege('service_role',format('public.%I',v_table),v_column.column_name,'REFERENCES') then
        raise exception 'A3.7.2 test: service_role has direct column access to public.%.%',
          v_table,v_column.column_name;
      end if;
    end loop;
  end loop;
end;
$acl$;

-- Suppress the Auth bootstrap trigger only while creating the synthetic Auth
-- identity. No wallet/bootstrap fixture is generated.
set local session_replication_role = replica;

insert into auth.users (
  id,aud,role,email,created_at,updated_at,is_sso_user,is_anonymous
) values (
  'f0000000-0000-4000-8000-000000007372',
  'authenticated','authenticated','a372-owner@example.invalid',
  now(),now(),false,false
);

set local session_replication_role = origin;

insert into public.profiles (id,username,country,preferred_language)
values (
  'f0000000-0000-4000-8000-000000007372',
  'a372_owner','Bangladesh','en'
);

insert into public.networks (
  id,name,slug,logo_url,sort_order,is_enabled,min_public_posts
) values (
  'f1000000-0000-4000-8000-000000007372',
  'A3.7.2 Test Network','a372-test-narrow-service-rpcs',null,9997,true,3
);

insert into public.user_network_accounts (
  id,user_id,network_id,account_username,account_url,normalized_identifier,
  status,declared_profile_photo,declared_profile_public
) values (
  'f2000000-0000-4000-8000-000000007372',
  'f0000000-0000-4000-8000-000000007372',
  'f1000000-0000-4000-8000-000000007372',
  'a372_test_owner',null,'a372-test-owner-identifier',
  'pending',true,true
);

insert into public.network_account_verification_requests (
  id,user_network_account_id,user_id,code_hash,expires_at,status,attempts_used
) values (
  'f3000000-0000-4000-8000-000000007372',
  'f2000000-0000-4000-8000-000000007372',
  'f0000000-0000-4000-8000-000000007372',
  repeat('b',64),now()+interval '1 day','pending',0
);

set local request.jwt.claim.role='service_role';

do $service_checks$
declare
  v_request jsonb;
  v_attempt jsonb;
  v_count integer;
  v_attempt_number smallint;
  v_message text;
begin
  v_request := public.service_get_verification_request('f3000000-0000-4000-8000-000000007372');

  begin
    perform public.service_record_verification_attempt(
      'f3000000-0000-4000-8000-000000007372',
      'f0000000-0000-4000-8000-000000009999/synthetic/wrong-owner.png',
      'not_matched',
      'synthetic_test'
    );
    raise exception 'A3.7.2 test: mismatched screenshot owner prefix was accepted';
  exception when insufficient_privilege then
    null;
  end;

  if v_request->>'id' <> 'f3000000-0000-4000-8000-000000007372'
     or v_request->>'user_id' <> 'f0000000-0000-4000-8000-000000007372'
     or v_request->>'code_hash' <> repeat('b',64) then
    raise exception 'A3.7.2 test: service request RPC did not return the exact minimal request fields';
  end if;

  if (select count(*) from jsonb_object_keys(v_request)) <> 3 then
    raise exception 'A3.7.2 test: request RPC returned fields outside id/user_id/code_hash';
  end if;

  v_attempt := public.service_record_verification_attempt(
    'f3000000-0000-4000-8000-000000007372',
    'f0000000-0000-4000-8000-000000007372/synthetic/a372-first-attempt.png',
    'not_matched',
    'synthetic_test'
  );

  if (v_attempt->>'attempt_number')::integer <> 1 then
    raise exception 'A3.7.2 test: first attempt number is not 1';
  end if;

  select count(*) into v_count
  from public.network_account_verification_attempts
  where request_id='f3000000-0000-4000-8000-000000007372'
    and user_id='f0000000-0000-4000-8000-000000007372'
    and attempt_number=1
    and result='not_matched';
  if v_count <> 1 then
    raise exception 'A3.7.2 test: first attempt was not inserted with trigger-derived identity/number';
  end if;

  v_attempt := public.service_record_verification_attempt(
    'f3000000-0000-4000-8000-000000007372',
    'f0000000-0000-4000-8000-000000007372/synthetic/a372-second-attempt.png',
    'not_matched',
    'synthetic_test'
  );
  if (v_attempt->>'attempt_number')::integer <> 2 then
    raise exception 'A3.7.2 test: second attempt number is not 2';
  end if;

  select attempts_used into v_attempt_number
  from public.network_account_verification_requests
  where id='f3000000-0000-4000-8000-000000007372';
  if v_attempt_number <> 2 then
    raise exception 'A3.7.2 test: authoritative trigger did not advance attempts_used to 2';
  end if;

  -- Expired requests must not return a usable code hash.
  update public.network_account_verification_requests
     set created_at=now()-interval '2 hours',
         expires_at=now()-interval '1 minute'
   where id='f3000000-0000-4000-8000-000000007372';

  if public.service_get_verification_request('f3000000-0000-4000-8000-000000007372') is not null then
    raise exception 'A3.7.2 test: expired request returned a verification code hash';
  end if;

  -- Restore a pending/unexpired request, then prove the BEFORE INSERT
  -- state-machine trigger (not just the RPC prefilter) blocks a suspended owner.
  update public.network_account_verification_requests
     set created_at=now()-interval '1 minute',
         expires_at=now()+interval '1 day'
   where id='f3000000-0000-4000-8000-000000007372';

  -- Bypass user-facing profile mutation guards only for this synthetic
  -- fixture, then restore normal triggers before invoking the attempt RPC.
  set local session_replication_role=replica;
  update public.profiles
     set account_status='suspended'
   where id='f0000000-0000-4000-8000-000000007372';
  set local session_replication_role=origin;

  if public.service_get_verification_request('f3000000-0000-4000-8000-000000007372') is not null then
    raise exception 'A3.7.2 test: suspended owner received a verification code hash';
  end if;

  begin
    perform public.service_record_verification_attempt(
      'f3000000-0000-4000-8000-000000007372',
      'f0000000-0000-4000-8000-000000007372/synthetic/a372-suspended-attempt.png',
      'not_matched',
      'synthetic_test'
    );
    raise exception 'A3.7.2 test: suspended owner was allowed to create an attempt';
  exception when insufficient_privilege then
    get stacked diagnostics v_message = message_text;
    if v_message <> 'account_not_active' then
      raise exception 'A3.7.2 test: expected trigger account_not_active denial, got %',v_message;
    end if;
  end;
end;
$service_checks$;

set local request.jwt.claim.role='authenticated';

do $caller_denial$
begin
  begin
    perform public.service_get_verification_request('f3000000-0000-4000-8000-000000007372');
    raise exception 'A3.7.2 test: authenticated JWT passed the service-only request RPC';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.service_record_verification_attempt(
      'f3000000-0000-4000-8000-000000007372',
      'synthetic/a372-authenticated-attempt.png',
      'not_matched',
      'synthetic_test'
    );
    raise exception 'A3.7.2 test: authenticated JWT passed the service-only attempt RPC';
  exception when insufficient_privilege then
    null;
  end;
end;
$caller_denial$;

rollback;
