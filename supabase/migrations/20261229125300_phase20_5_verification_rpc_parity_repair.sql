-- AL Task Phase 20.5 — restore the non-financial network-account verification RPC surface.
-- Additive repair only: do not replay the broad Phase 06 migration.
-- The obsolete consume_rate_limit call is replaced by the existing Phase 17.3 shared limiter in
-- src/lib/verification/core/pipeline.ts. This migration does not touch wallet/payment/campaign-charge data.
begin;

-- Phase 06's original migration expects globally unique one-time verification hashes.
-- Production preflight on 2026-12-29 found zero request rows and zero duplicate / malformed hashes.
create unique index if not exists navr_code_hash_key
  on public.network_account_verification_requests (code_hash);

-- Append-only metadata for private network-evidence Storage objects.
-- Upload bytes remain in the existing private Storage bucket; this table stores only metadata/path.
create table if not exists public.network_account_screenshots (
  id                       uuid primary key default gen_random_uuid(),
  request_id               uuid not null references public.network_account_verification_requests (id) on delete restrict,
  user_network_account_id  uuid not null references public.user_network_accounts (id) on delete restrict,
  user_id                  uuid not null references public.profiles (id) on delete restrict,
  storage_path             text not null,
  content_sha256           text not null,
  mime_type                text not null,
  size_bytes               integer not null,
  width                    integer not null,
  height                   integer not null,
  ocr_status               text not null,
  ocr_code_found           boolean not null default false,
  ocr_username_found       boolean not null default false,
  ocr_confidence           smallint,
  adapter                  text not null,
  adapter_outcome          text not null,
  decision                 text not null,
  attempt_number           smallint,
  created_at               timestamptz not null default now(),
  constraint nas_path_key unique (storage_path),
  constraint nas_sha_key unique (content_sha256),
  constraint nas_sha_format check (content_sha256 ~ '^[0-9a-f]{64}$'),
  constraint nas_mime check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  constraint nas_size check (size_bytes between 1 and 8388608),
  constraint nas_dimensions check (width between 200 and 8000 and height between 200 and 8000),
  constraint nas_ocr_status check (ocr_status in ('ok', 'unclear', 'unavailable')),
  constraint nas_confidence check (ocr_confidence is null or ocr_confidence between 0 and 100),
  constraint nas_outcome check (adapter_outcome in ('verified', 'mismatch', 'unsupported', 'unavailable', 'ocr_only')),
  constraint nas_decision check (decision in ('verified', 'retry', 'manual_review')),
  constraint nas_path_shape check (
    char_length(storage_path) <= 512
    and storage_path !~ '[[:cntrl:]]'
    and storage_path !~ '(^|/)\.\.(/|$)'
    and storage_path !~ '^/'
  )
);

create index if not exists nas_request_idx on public.network_account_screenshots (request_id, created_at);
create index if not exists nas_account_idx on public.network_account_screenshots (user_network_account_id, created_at desc);
create index if not exists nas_user_idx on public.network_account_screenshots (user_id);

drop trigger if exists nas_append_only on public.network_account_screenshots;
create trigger nas_append_only
  before update or delete on public.network_account_screenshots
  for each row execute function private.prevent_mutation();
drop trigger if exists nas_no_truncate on public.network_account_screenshots;
create trigger nas_no_truncate
  before truncate on public.network_account_screenshots
  for each statement execute function private.prevent_mutation();

alter table public.network_account_screenshots enable row level security;
revoke all on table public.network_account_screenshots from public, anon, authenticated, service_role;
grant select on table public.network_account_screenshots to authenticated, service_role;

drop policy if exists nas_select_own on public.network_account_screenshots;
create policy nas_select_own on public.network_account_screenshots
  for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists nas_select_admin on public.network_account_screenshots;
create policy nas_select_admin on public.network_account_screenshots
  for select to authenticated
  using ((select private.has_admin_permission('verification.view')));

comment on table public.network_account_screenshots is
  'Append-only metadata for private network-evidence screenshots. File bytes stay in private Storage; no direct client writes.';

-- Service-role only: issue or renew the one code row for a pending account.
-- The plaintext code is never stored; only its SHA-256 hash reaches this function.
create or replace function public.issue_verification_code(
  p_account_id uuid,
  p_code_hash text,
  p_expires_at timestamptz
)
returns table (request_id uuid, attempts_used smallint, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_acc public.user_network_accounts%rowtype;
  v_req public.network_account_verification_requests%rowtype;
begin
  if (select auth.jwt() ->> 'role') is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_code_hash' using errcode = 'check_violation';
  end if;
  if p_expires_at is null
     or p_expires_at < now() + interval '5 minutes'
     or p_expires_at > now() + interval '7 days' then
    raise exception 'invalid_code_expiry' using errcode = 'check_violation';
  end if;

  select * into v_acc
    from public.user_network_accounts a
   where a.id = p_account_id
   for update;
  if not found then
    raise exception 'network_account_not_found' using errcode = 'no_data_found';
  end if;
  if v_acc.status <> 'pending' then
    raise exception 'network_account_not_pending' using errcode = 'check_violation';
  end if;

  select * into v_req
    from public.network_account_verification_requests r
   where r.user_network_account_id = v_acc.id
   order by r.created_at desc
   limit 1
   for update;

  if found then
    if v_req.status not in ('pending', 'expired') then
      raise exception 'verification_request_closed' using errcode = 'check_violation';
    end if;
    if v_req.attempts_used >= 3 then
      raise exception 'verification_attempts_exhausted' using errcode = 'check_violation';
    end if;
    update public.network_account_verification_requests r
       set code_hash = p_code_hash,
           expires_at = p_expires_at,
           status = 'pending'
     where r.id = v_req.id;
    return query select v_req.id, v_req.attempts_used, p_expires_at;
  else
    insert into public.network_account_verification_requests (
      user_network_account_id, user_id, code_hash, expires_at
    ) values (
      v_acc.id, v_acc.user_id, p_code_hash, p_expires_at
    )
    returning id into v_req.id;
    return query select v_req.id, 0::smallint, p_expires_at;
  end if;
exception
  when unique_violation then
    raise exception 'verification_code_reused' using errcode = 'unique_violation';
end;
$function$;

revoke all on function public.issue_verification_code(uuid, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.issue_verification_code(uuid, text, timestamptz) to service_role;
comment on function public.issue_verification_code(uuid, text, timestamptz) is
  'Service-role-only code issuance. The one request row is reused and the attempt counter is never reset.';

-- Service-role only: unreadable / unsupported profiles move to manual review without consuming an attempt.
create or replace function public.escalate_verification_to_manual_review(
  p_request_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_req public.network_account_verification_requests%rowtype;
  v_acc public.user_network_accounts%rowtype;
begin
  if (select auth.jwt() ->> 'role') is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_req
    from public.network_account_verification_requests r
   where r.id = p_request_id
   for update;
  if not found then
    raise exception 'verification_request_not_found' using errcode = 'no_data_found';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'verification_request_not_open' using errcode = 'check_violation';
  end if;

  select * into v_acc
    from public.user_network_accounts a
   where a.id = v_req.user_network_account_id
   for update;
  if not found or v_acc.status <> 'pending' then
    raise exception 'network_account_not_pending' using errcode = 'check_violation';
  end if;

  update public.user_network_accounts a
     set status = 'manual_review'
   where a.id = v_acc.id;
  update public.network_account_verification_requests r
     set status = 'manual_review'
   where r.id = v_req.id;

  perform private.create_notification(
    v_req.user_id,
    'account_verification_result',
    'Manual review required',
    'Your screenshot was received. Our team will review this account manually.',
    'user_network_account',
    v_req.user_network_account_id
  );
end;
$function$;

revoke all on function public.escalate_verification_to_manual_review(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.escalate_verification_to_manual_review(uuid, text) to service_role;
comment on function public.escalate_verification_to_manual_review(uuid, text) is
  'Service-role-only safe fallback. Changes a pending request to manual review without incrementing attempts.';

-- Service-role only: global duplicate check against the append-only screenshot metadata.
create or replace function public.is_screenshot_duplicate(p_sha256 text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if (select auth.jwt() ->> 'role') is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_screenshot_hash' using errcode = 'check_violation';
  end if;
  return exists (
    select 1
      from public.network_account_screenshots s
     where s.content_sha256 = p_sha256
  );
end;
$function$;

revoke all on function public.is_screenshot_duplicate(text)
  from public, anon, authenticated, service_role;
grant execute on function public.is_screenshot_duplicate(text) to service_role;
comment on function public.is_screenshot_duplicate(text) is
  'Service-role-only lookup for a previously submitted screenshot hash.';

-- Service-role only: persist metadata after a verification decision has been committed.
create or replace function public.record_network_account_screenshot(
  p_request_id uuid,
  p_storage_path text,
  p_sha256 text,
  p_mime text,
  p_size integer,
  p_width integer,
  p_height integer,
  p_ocr_status text,
  p_ocr_code_found boolean,
  p_ocr_username_found boolean,
  p_ocr_confidence integer,
  p_adapter text,
  p_outcome text,
  p_decision text,
  p_attempt_number integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_req public.network_account_verification_requests%rowtype;
  v_id uuid;
begin
  if (select auth.jwt() ->> 'role') is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select * into v_req
    from public.network_account_verification_requests r
   where r.id = p_request_id;
  if not found then
    raise exception 'verification_request_not_found' using errcode = 'no_data_found';
  end if;

  -- Owner-scoped path: <user_id>/<request_id>/<file>.
  if p_storage_path is null
     or left(p_storage_path, char_length(v_req.user_id::text || '/' || v_req.id::text || '/'))
        <> v_req.user_id::text || '/' || v_req.id::text || '/' then
    raise exception 'invalid_evidence_path' using errcode = 'check_violation';
  end if;

  insert into public.network_account_screenshots (
    request_id,
    user_network_account_id,
    user_id,
    storage_path,
    content_sha256,
    mime_type,
    size_bytes,
    width,
    height,
    ocr_status,
    ocr_code_found,
    ocr_username_found,
    ocr_confidence,
    adapter,
    adapter_outcome,
    decision,
    attempt_number
  ) values (
    v_req.id,
    v_req.user_network_account_id,
    v_req.user_id,
    p_storage_path,
    p_sha256,
    p_mime,
    p_size,
    p_width,
    p_height,
    p_ocr_status,
    coalesce(p_ocr_code_found, false),
    coalesce(p_ocr_username_found, false),
    p_ocr_confidence,
    p_adapter,
    p_outcome,
    p_decision,
    p_attempt_number
  )
  returning id into v_id;

  return v_id;
exception
  when unique_violation then
    raise exception 'duplicate_evidence' using errcode = 'unique_violation';
end;
$function$;

revoke all on function public.record_network_account_screenshot(
  uuid, text, text, text, integer, integer, integer, text, boolean, boolean, integer, text, text, text, integer
) from public, anon, authenticated, service_role;
grant execute on function public.record_network_account_screenshot(
  uuid, text, text, text, integer, integer, integer, text, boolean, boolean, integer, text, text, text, integer
) to service_role;
comment on function public.record_network_account_screenshot(
  uuid, text, text, text, integer, integer, integer, text, boolean, boolean, integer, text, text, text, integer
) is 'Service-role-only append of owner-scoped screenshot metadata after the verification attempt is recorded.';

-- Service-role only: expire codes that were never used; the account stays pending.
create or replace function public.expire_verification_requests()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer;
begin
  if (select auth.jwt() ->> 'role') is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  with updated as (
    update public.network_account_verification_requests r
       set status = 'expired'
     where r.status = 'pending'
       and r.expires_at <= now()
    returning 1
  )
  select count(*) into v_count from updated;

  return v_count;
end;
$function$;

revoke all on function public.expire_verification_requests()
  from public, anon, authenticated, service_role;
grant execute on function public.expire_verification_requests() to service_role;
comment on function public.expire_verification_requests() is
  'Service-role-only expiry sweep. Account remains pending and the same request can be renewed.';

-- Authenticated Worker: expose only the caller's own state; never code_hash or reviewer details.
create or replace function public.get_my_verification_state(p_account_id uuid)
returns table (
  request_id uuid,
  status public.verification_request_status,
  attempts_used smallint,
  attempts_remaining integer,
  expires_at timestamptz,
  code_expired boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  return query
    select r.id,
           r.status,
           r.attempts_used,
           greatest(3 - r.attempts_used, 0)::integer,
           r.expires_at,
           (r.expires_at <= now())
      from public.network_account_verification_requests r
     where r.user_network_account_id = p_account_id
       and r.user_id = v_uid
     order by r.created_at desc
     limit 1;
end;
$function$;

revoke all on function public.get_my_verification_state(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_verification_state(uuid) to authenticated;
comment on function public.get_my_verification_state(uuid) is
  'Authenticated owner-only verification state. Does not expose code_hash, reviewer identity or review notes.';

-- Admin evidence reader. The database re-checks the permission on every call.
create or replace function public.admin_list_verification_screenshots(p_account_id uuid)
returns table (
  id uuid,
  storage_path text,
  mime_type text,
  size_bytes integer,
  width integer,
  height integer,
  ocr_status text,
  ocr_code_found boolean,
  ocr_username_found boolean,
  ocr_confidence smallint,
  adapter text,
  adapter_outcome text,
  decision text,
  attempt_number smallint,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.require_admin_permission('verification.view');

  return query
    select s.id,
           s.storage_path,
           s.mime_type,
           s.size_bytes,
           s.width,
           s.height,
           s.ocr_status,
           s.ocr_code_found,
           s.ocr_username_found,
           s.ocr_confidence,
           s.adapter,
           s.adapter_outcome,
           s.decision,
           s.attempt_number,
           s.created_at
      from public.network_account_screenshots s
     where s.user_network_account_id = p_account_id
     order by s.created_at desc
     limit 50;
end;
$function$;

revoke all on function public.admin_list_verification_screenshots(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_list_verification_screenshots(uuid) to authenticated;
comment on function public.admin_list_verification_screenshots(uuid) is
  'Admin-only, verification.view permission checked reader for evidence metadata and private Storage paths.';

commit;
