
-- Phase A.3.7.2 — Service-only verification request/read and attempt/write RPCs.
--
-- A3.1 removed direct service_role table access. The verification pipeline
-- previously used that broad path to read code_hash and insert attempt rows.
-- This migration provides two narrow, service-role-only entry points instead.
--
-- The existing navat_before_insert trigger remains the authoritative state
-- machine: it derives user_id/attempt_number, locks the request, checks active
-- profile, pending/expiry/attempt limits, updates request/account state and
-- prevents a direct caller from forging attempt metadata.
--
-- No service_role table/column grant is restored. No finance/RPC/Storage
-- permission is changed by this migration.

do $preflight$
declare
  v_trigger_enabled text;
  v_trigger_function oid;
  v_trigger_definition text;
begin
  if to_regclass('public.network_account_verification_requests') is null
     or to_regclass('public.network_account_verification_attempts') is null
     or to_regclass('public.profiles') is null then
    raise exception 'A3.7.2 preflight: required Phase 02 verification tables are missing';
  end if;

  if to_regprocedure('private.verification_attempt_before_insert()') is null then
    raise exception 'A3.7.2 preflight: authoritative verification_attempt_before_insert trigger function is missing';
  end if;

  select t.tgenabled, t.tgfoid
    into v_trigger_enabled, v_trigger_function
  from pg_trigger t
  where t.tgrelid='public.network_account_verification_attempts'::regclass
    and t.tgname='navat_before_insert'
    and not t.tgisinternal;

  if not found then
    raise exception 'A3.7.2 preflight: navat_before_insert is missing; refusing direct attempt insertion without the state-machine trigger';
  end if;

  if v_trigger_enabled <> 'O' then
    raise exception 'A3.7.2 preflight: navat_before_insert is not enabled for normal application sessions';
  end if;

  if v_trigger_function <> 'private.verification_attempt_before_insert()'::regprocedure then
    raise exception 'A3.7.2 preflight: navat_before_insert is bound to an unexpected trigger function';
  end if;

  if not exists (
    select 1
    from pg_proc p
    where p.oid='private.verification_attempt_before_insert()'::regprocedure
      and p.prosecdef
      and exists (
        select 1 from unnest(coalesce(p.proconfig,array[]::text[])) cfg
        where cfg='search_path=""'
      )
  ) then
    raise exception 'A3.7.2 preflight: verification attempt trigger must be SECURITY DEFINER with a pinned empty search_path';
  end if;
  v_trigger_definition := pg_get_functiondef('private.verification_attempt_before_insert()'::regprocedure);

  if position('FOR UPDATE' in upper(v_trigger_definition))=0
     or position('ACCOUNT_STATUS' in upper(v_trigger_definition))=0
     or position('EXPIRES_AT' in upper(v_trigger_definition))=0
     or position('ATTEMPTS_USED' in upper(v_trigger_definition))=0 then
    raise exception 'A3.7.2 preflight: authoritative trigger no longer contains the reviewed request-lock, active-profile, expiry and attempt-limit checks';
  end if;

  if to_regprocedure('public.service_get_verification_request(uuid)') is not null
     or to_regprocedure('public.service_record_verification_attempt(uuid,text,public.verification_attempt_result,text)') is not null then
    raise exception 'A3.7.2 preflight: one or more service verification RPC signatures already exist; review before replacing';
  end if;
end;
$preflight$;

-- Return exactly the server's verification inputs. The code hash never becomes
-- directly selectable from a Data API table query. Closed/expired/suspended
-- requests are represented as NULL, so the caller cannot bypass state checks.
create function public.service_get_verification_request(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_result jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if p_request_id is null then
    return null;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', r.id,
    'user_id', r.user_id,
    'code_hash', r.code_hash
  )
    into v_result
  from public.network_account_verification_requests r
  join public.profiles p on p.id=r.user_id
  where r.id=p_request_id
    and p.account_status='active'
    and r.status='pending'
    and r.expires_at > now()
    and r.attempts_used < 3;

  return v_result;
end;
$function$;

revoke all on function public.service_get_verification_request(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.service_get_verification_request(uuid)
  to service_role;

comment on function public.service_get_verification_request(uuid) is
  'Trusted server-only lookup returning only id, user_id and code_hash for an active, pending, unexpired verification request. No direct table grant is needed.';

-- Record one attempt without exposing INSERT on the attempt table. The
-- authoritative BEFORE INSERT trigger calculates user_id and attempt_number
-- and applies the existing verification state machine. A matched attempt with
-- insufficient evidence raises verification_evidence_required; the caller
-- can then record a not_matched attempt through the same safe path.
create function public.service_record_verification_attempt(
  p_request_id uuid,
  p_screenshot_path text,
  p_result public.verification_attempt_result,
  p_failure_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_attempt_number smallint;
  v_owner_id uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if p_request_id is null
     or p_screenshot_path is null
     or btrim(p_screenshot_path)=''
     or length(p_screenshot_path)>1024 then
    raise exception 'invalid_verification_attempt' using errcode = 'check_violation';
  end if;

  if p_result is null then
    raise exception 'invalid_verification_attempt_result' using errcode = 'check_violation';
  end if;

  if p_failure_reason is not null and length(p_failure_reason)>160 then
    raise exception 'invalid_verification_failure_reason' using errcode = 'check_violation';
  end if;

  -- Derive the path owner from the database request, never from a caller-supplied
  -- user id. The BEFORE INSERT trigger re-locks and revalidates the request.
  select r.user_id into v_owner_id
  from public.network_account_verification_requests r
  join public.profiles p on p.id=r.user_id
  where r.id=p_request_id
    and p.account_status='active'
    and r.status='pending'
    and r.expires_at>now()
    and r.attempts_used<3;

  if not found then
    raise exception 'verification_request_unavailable' using errcode = '42501';
  end if;

  if split_part(p_screenshot_path,'/',1) <> v_owner_id::text then
    raise exception 'verification_screenshot_owner_mismatch' using errcode = '42501';
  end if;

  insert into public.network_account_verification_attempts (
    request_id, screenshot_path, result, failure_reason
  ) values (
    p_request_id, p_screenshot_path, p_result, p_failure_reason
  )
  returning attempt_number into v_attempt_number;

  return pg_catalog.jsonb_build_object('attempt_number',v_attempt_number);
end;
$function$;

revoke all on function public.service_record_verification_attempt(
  uuid,text,public.verification_attempt_result,text
) from public, anon, authenticated, service_role;
grant execute on function public.service_record_verification_attempt(
  uuid,text,public.verification_attempt_result,text
) to service_role;

comment on function public.service_record_verification_attempt(
  uuid,text,public.verification_attempt_result,text
) is
  'Trusted server-only verification-attempt writer. The existing navat_before_insert trigger derives identity/attempt number and enforces account, request, expiry, evidence and attempt-limit checks.';

do $verify$
declare
  v_request_fn regprocedure := 'public.service_get_verification_request(uuid)'::regprocedure;
  v_attempt_fn regprocedure := 'public.service_record_verification_attempt(uuid,text,public.verification_attempt_result,text)'::regprocedure;
  v_tables text[] := array[
    'network_account_verification_requests',
    'network_account_verification_attempts'
  ];
  v_table text;
  v_column record;
begin
  foreach v_table in array v_tables loop
    if has_table_privilege('service_role',format('public.%I',v_table),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A3.7.2 verification: service_role has direct table privileges on public.%',v_table;
    end if;
  end loop;
  foreach v_table in array v_tables loop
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
        raise exception 'A3.7.2 verification: service_role has direct column privileges on public.%.%',
          v_table,v_column.column_name;
      end if;
    end loop;
  end loop;

  if has_column_privilege('service_role','public.network_account_verification_requests','code_hash','SELECT')
     or has_column_privilege('service_role','public.network_account_verification_attempts','attempt_number','INSERT')
     or has_column_privilege('service_role','public.network_account_verification_attempts','user_id','INSERT') then
    raise exception 'A3.7.2 verification: sensitive verification column privileges were unexpectedly granted to service_role';
  end if;

  if has_function_privilege('anon',v_request_fn,'EXECUTE')
     or has_function_privilege('authenticated',v_request_fn,'EXECUTE')
     or has_function_privilege('anon',v_attempt_fn,'EXECUTE')
     or has_function_privilege('authenticated',v_attempt_fn,'EXECUTE') then
    raise exception 'A3.7.2 verification: an untrusted API role can execute a service verification RPC';
  end if;

  if exists (
    select 1
    from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid in (v_request_fn,v_attempt_fn)
      and a.grantee=0
      and a.privilege_type='EXECUTE'
  ) then
    raise exception 'A3.7.2 verification: a service verification RPC retains PUBLIC EXECUTE';
  end if;

  if not has_function_privilege('service_role',v_request_fn,'EXECUTE')
     or not has_function_privilege('service_role',v_attempt_fn,'EXECUTE') then
    raise exception 'A3.7.2 verification: service_role is missing an explicit RPC grant';
  end if;
end;
$verify$;
