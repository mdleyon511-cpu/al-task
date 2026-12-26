-- =============================================================================
-- AL Task - Phase 06 - Tasks, Campaigns, Verification pipeline, Admin support
-- ADDITIVE migration on top of Phase 02..05. Nothing is dropped, truncated or reset.
-- No users, admins, prices or transactions are created here. NOT executed by the
-- delivery package: the owner reviews and applies it (see docs/phase-06-migration-guide.md).
--
-- Sections
--   1  enum additions (Pro categories, notification type) + new permission codes
--   2  rate limiting (DB-backed, survives serverless restarts)
--   3  verification pipeline: unique code hash, screenshots (duplicate evidence), RPCs
--   4  (moved) private storage buckets + policies: 20261124120200_phase06_storage.sql
--   5  campaigns: column-level privacy of worker reward snapshots, events, admin readers
--   6  worker task RPCs: search, details, cancel, approval rate
--   7  admin RPCs: dashboard stats, submission / report / queue readers, queued review
--   8  Pro campaign requests (manual approval, fixed pricing, charge at approval)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enum additions (additive; existing values and rows stay valid)
-- -----------------------------------------------------------------------------
alter type public.pro_campaign_category add value if not exists 'instagram';
alter type public.pro_campaign_category add value if not exists 'tiktok';
alter type public.pro_campaign_category add value if not exists 'facebook';
alter type public.pro_campaign_category add value if not exists 'telegram';
alter type public.pro_campaign_category add value if not exists 'threads';
alter type public.pro_campaign_category add value if not exists 'android_app_download';
alter type public.notification_type add value if not exists 'campaign_status';

-- Permission codes. The Phase 02 catalogue is REUSED; only what Phase 06 truly adds is inserted.
insert into public.admin_permissions (code, section, description) values
  ('pro_campaigns.review', 'pro_campaigns', 'Approve or reject Pro campaign requests')
on conflict (code) do nothing;

insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id
  from public.admin_roles r
  join public.admin_permissions p on p.code = 'pro_campaigns.review'
 where r.code in ('super_admin', 'moderator')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- 2. Rate limiting. Fixed window per (bucket, user). The key always contains auth.uid(), so a
--    caller can only ever consume their OWN allowance.
-- -----------------------------------------------------------------------------
create table if not exists private.rate_limits (
  key           text primary key,
  window_start  timestamptz not null,
  hits          integer not null,
  constraint rate_limits_hits_positive check (hits > 0)
);
revoke all on table private.rate_limits from public, anon, authenticated, service_role;

create or replace function public.consume_rate_limit(p_bucket text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_key  text;
  v_hits integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_bucket is null or p_bucket !~ '^[a-z0-9_.-]{1,64}$'
     or p_max is null or p_max < 1 or p_max > 10000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid_rate_limit_arguments' using errcode = 'check_violation';
  end if;
  v_key := p_bucket || ':' || v_uid::text;
  insert into private.rate_limits as rl (key, window_start, hits)
  values (v_key, now(), 1)
  on conflict (key) do update
    set hits = case when rl.window_start + make_interval(secs => p_window_seconds) <= now() then 1 else rl.hits + 1 end,
        window_start = case when rl.window_start + make_interval(secs => p_window_seconds) <= now() then now() else rl.window_start end
  returning hits into v_hits;
  return v_hits <= p_max;
end;
$$;
revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to authenticated;
comment on function public.consume_rate_limit(text, integer, integer) is 'RPC (authenticated): atomic fixed-window counter keyed by bucket + auth.uid(). Returns false once the allowance is used.';

-- -----------------------------------------------------------------------------
-- 3. Verification pipeline
-- -----------------------------------------------------------------------------
-- A verification code can never be reused for another request: its hash is globally unique.
create unique index if not exists navr_code_hash_key on public.network_account_verification_requests (code_hash);

create table public.network_account_screenshots (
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
  -- Duplicate evidence: one image can back exactly ONE submission, across all users and networks.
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
    char_length(storage_path) <= 512 and storage_path !~ '[[:cntrl:]]' and storage_path !~ '(^|/)\.\.(/|$)' and storage_path !~ '^/'
  )
);
create index nas_request_idx on public.network_account_screenshots (request_id, created_at);
create index nas_account_idx on public.network_account_screenshots (user_network_account_id, created_at desc);
create index nas_user_idx on public.network_account_screenshots (user_id);
create trigger nas_append_only before update or delete on public.network_account_screenshots
  for each row execute function private.prevent_mutation();
create trigger nas_no_truncate before truncate on public.network_account_screenshots
  for each statement execute function private.prevent_mutation();

alter table public.network_account_screenshots enable row level security;
revoke all on table public.network_account_screenshots from public, anon, authenticated, service_role;
grant select on public.network_account_screenshots to authenticated, service_role;
create policy nas_select_own on public.network_account_screenshots
  for select to authenticated using (user_id = (select auth.uid()));
create policy nas_select_admin on public.network_account_screenshots
  for select to authenticated using ((select private.has_admin_permission('verification.view')));
comment on table public.network_account_screenshots is 'Append-only evidence log: one row per accepted screenshot (private storage path, SHA-256 for duplicate detection, OCR hints, adapter result, decision). Written only by the trusted server.';

-- Service-role only: issue (or renew) the bio code of an account. The plain code is never stored.
-- Attempts are bound to the ACCOUNT, not to a browser session: one request row is reused (renewed,
-- reopened after expiry) so attempts_used can never be reset by asking for a new code.
create or replace function public.issue_verification_code(p_account_id uuid, p_code_hash text, p_expires_at timestamptz)
returns table (request_id uuid, attempts_used smallint, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc public.user_network_accounts%rowtype;
  v_req public.network_account_verification_requests%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_code_hash' using errcode = 'check_violation';
  end if;
  if p_expires_at is null or p_expires_at < now() + interval '5 minutes' or p_expires_at > now() + interval '7 days' then
    raise exception 'invalid_code_expiry' using errcode = 'check_violation';
  end if;
  select * into v_acc from public.user_network_accounts a where a.id = p_account_id for update;
  if not found then
    raise exception 'network_account_not_found' using errcode = 'no_data_found';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = v_acc.user_id and p.account_status = 'active'
  ) then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if v_acc.status <> 'pending' then
    raise exception 'network_account_not_pending' using errcode = 'check_violation';
  end if;

  select * into v_req from public.network_account_verification_requests r
   where r.user_network_account_id = v_acc.id order by r.created_at desc limit 1 for update;
  if found then
    if v_req.status not in ('pending', 'expired') then
      raise exception 'verification_request_closed' using errcode = 'check_violation';
    end if;
    if v_req.attempts_used >= 3 then
      raise exception 'verification_attempts_exhausted' using errcode = 'check_violation';
    end if;
    update public.network_account_verification_requests r
       set code_hash = p_code_hash, expires_at = p_expires_at, status = 'pending'
     where r.id = v_req.id;
    return query select v_req.id, v_req.attempts_used, p_expires_at;
  else
    insert into public.network_account_verification_requests (user_network_account_id, user_id, code_hash, expires_at)
    values (v_acc.id, v_acc.user_id, p_code_hash, p_expires_at)
    returning id into v_req.id;
    return query select v_req.id, 0::smallint, p_expires_at;
  end if;
exception when unique_violation then
  raise exception 'verification_code_reused' using errcode = 'unique_violation';
end;
$$;
revoke all on function public.issue_verification_code(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.issue_verification_code(uuid, text, timestamptz) to service_role;

-- Service-role only: the server cannot decide with certainty (unsupported network, unreadable
-- screenshot, inaccessible public profile). The request moves to manual review WITHOUT consuming an
-- attempt: an unreadable image is never held against the worker.
create or replace function public.escalate_verification_to_manual_review(p_request_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.network_account_verification_requests%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_req from public.network_account_verification_requests r where r.id = p_request_id for update;
  if not found then
    raise exception 'verification_request_not_found' using errcode = 'no_data_found';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = v_req.user_id and p.account_status = 'active'
  ) then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'verification_request_not_open' using errcode = 'check_violation';
  end if;
  update public.user_network_accounts a set status = 'manual_review'
   where a.id = v_req.user_network_account_id and a.status = 'pending';
  update public.network_account_verification_requests r set status = 'manual_review' where r.id = v_req.id;
  perform private.create_notification(v_req.user_id, 'account_verification_result', 'Manual review required',
    'Your screenshot was received. Our team will review this account manually.',
    'user_network_account', v_req.user_network_account_id);
end;
$$;
revoke all on function public.escalate_verification_to_manual_review(uuid, text) from public, anon, authenticated;
grant execute on function public.escalate_verification_to_manual_review(uuid, text) to service_role;

-- Service-role only: true when this image content was already submitted by anyone.
create or replace function public.is_screenshot_duplicate(p_sha256 text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return exists (select 1 from public.network_account_screenshots s where s.content_sha256 = p_sha256);
end;
$$;
revoke all on function public.is_screenshot_duplicate(text) from public, anon, authenticated;
grant execute on function public.is_screenshot_duplicate(text) to service_role;

-- Service-role only: write the evidence row once the decision is known.
create or replace function public.record_network_account_screenshot(
  p_request_id uuid, p_storage_path text, p_sha256 text, p_mime text, p_size integer, p_width integer, p_height integer,
  p_ocr_status text, p_ocr_code_found boolean, p_ocr_username_found boolean, p_ocr_confidence integer,
  p_adapter text, p_outcome text, p_decision text, p_attempt_number integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.network_account_verification_requests%rowtype;
  v_id  uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_req from public.network_account_verification_requests r where r.id = p_request_id;
  if not found then
    raise exception 'verification_request_not_found' using errcode = 'no_data_found';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = v_req.user_id and p.account_status = 'active'
  ) then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  -- Owner-scoped path: <user_id>/<request_id>/<file>
  if p_storage_path is null or left(p_storage_path, char_length(v_req.user_id::text || '/' || v_req.id::text || '/'))
       <> v_req.user_id::text || '/' || v_req.id::text || '/' then
    raise exception 'invalid_evidence_path' using errcode = 'check_violation';
  end if;
  insert into public.network_account_screenshots (
    request_id, user_network_account_id, user_id, storage_path, content_sha256, mime_type, size_bytes, width, height,
    ocr_status, ocr_code_found, ocr_username_found, ocr_confidence, adapter, adapter_outcome, decision, attempt_number
  ) values (
    v_req.id, v_req.user_network_account_id, v_req.user_id, p_storage_path, p_sha256, p_mime, p_size, p_width, p_height,
    p_ocr_status, coalesce(p_ocr_code_found, false), coalesce(p_ocr_username_found, false), p_ocr_confidence,
    p_adapter, p_outcome, p_decision, p_attempt_number
  ) returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'duplicate_evidence' using errcode = 'unique_violation';
end;
$$;
revoke all on function public.record_network_account_screenshot(uuid, text, text, text, integer, integer, integer, text, boolean, boolean, integer, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.record_network_account_screenshot(uuid, text, text, text, integer, integer, integer, text, boolean, boolean, integer, text, text, text, integer) to service_role;

-- Service-role only: housekeeping for codes that were never used. The account stays pending and the
-- worker can renew the code on the SAME request (attempts are kept).
create or replace function public.expire_verification_requests()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  with u as (
    update public.network_account_verification_requests r set status = 'expired'
     where r.status = 'pending' and r.expires_at <= now() returning 1)
  select count(*) into v_count from u;
  return v_count;
end;
$$;
revoke all on function public.expire_verification_requests() from public, anon, authenticated;
grant execute on function public.expire_verification_requests() to service_role;

-- Workers read their own verification state through this function: attempts used / left and expiry.
-- Never the code hash, the reviewer or the review note.
create or replace function public.get_my_verification_state(p_account_id uuid)
returns table (request_id uuid, status public.verification_request_status, attempts_used smallint, attempts_remaining integer,
               expires_at timestamptz, code_expired boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  return query
    select r.id, r.status, r.attempts_used, greatest(3 - r.attempts_used, 0)::integer, r.expires_at, (r.expires_at <= now())
      from public.network_account_verification_requests r
     where r.user_network_account_id = p_account_id and r.user_id = v_uid
     order by r.created_at desc limit 1;
end;
$$;
revoke all on function public.get_my_verification_state(uuid) from public, anon, authenticated;
grant execute on function public.get_my_verification_state(uuid) to authenticated;

-- Admin: decide a verification in ONE transaction (evidence + account + request + audit).
--   approve: records the Admin's observations as trusted evidence, then marks the account verified
--   reject : reason required; releases the network slot
--   keep   : moves a pending account to manual review, or just logs a note for one already there
create or replace function public.admin_decide_verification(
  p_account_id uuid, p_decision text, p_note text default null,
  p_photo_present boolean default null, p_profile_public boolean default null,
  p_public_post_count integer default null, p_observed_identifier text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('verification.review');
  v_acc   public.user_network_accounts%rowtype;
begin
  select * into v_acc from public.user_network_accounts a where a.id = p_account_id for update;
  if not found then
    raise exception 'network_account_not_found' using errcode = 'no_data_found';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = v_acc.user_id and p.account_status = 'active'
  ) then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if v_acc.user_id = v_admin then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if v_acc.status not in ('pending', 'manual_review') then
    raise exception 'network_account_not_awaiting_verification' using errcode = 'check_violation';
  end if;

  if p_decision = 'approve' then
    perform public.record_network_account_evidence(p_account_id, p_photo_present, p_profile_public, p_public_post_count, p_observed_identifier, null);
    perform public.admin_set_network_account_status(p_account_id, 'verified', p_note);
  elsif p_decision = 'reject' then
    perform public.admin_set_network_account_status(p_account_id, 'rejected', p_note);
  elsif p_decision = 'keep' then
    if v_acc.status = 'pending' then
      perform public.admin_set_network_account_status(p_account_id, 'manual_review', p_note);
    else
      perform private.log_admin_activity('keep_network_account_in_manual_review', 'user_network_accounts', p_account_id::text,
        jsonb_build_object('status', v_acc.status), jsonb_build_object('note', p_note));
    end if;
  else
    raise exception 'invalid_decision' using errcode = 'check_violation';
  end if;
end;
$$;
revoke all on function public.admin_decide_verification(uuid, text, text, boolean, boolean, integer, text) from public, anon, authenticated;
grant execute on function public.admin_decide_verification(uuid, text, text, boolean, boolean, integer, text) to authenticated;

-- Admin reader: verification queue (account + owner username + network + request state). verification.view.
create or replace function public.admin_list_verification_queue(p_status text default null, p_search text default null,
                                                                  p_limit integer default 25, p_offset integer default 0)
returns table (account_id uuid, user_id uuid, username text, network_name text, network_slug text, account_username text,
               account_url text, account_status public.network_account_status, request_id uuid,
               request_status public.verification_request_status, attempts_used smallint, code_expires_at timestamptz,
               screenshot_count bigint, created_at timestamptz, total_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('verification.view');
  if p_status is not null and p_status not in ('pending', 'manual_review', 'verified', 'rejected', 'unlinked') then
    raise exception 'invalid_status_filter' using errcode = 'check_violation';
  end if;
  return query
    select a.id, a.user_id, p.username, n.name, n.slug, a.account_username, a.account_url, a.status,
           r.id, r.status, r.attempts_used, r.expires_at,
           (select count(*) from public.network_account_screenshots s where s.user_network_account_id = a.id),
           a.created_at, count(*) over ()
      from public.user_network_accounts a
      join public.profiles p on p.id = a.user_id
      join public.networks n on n.id = a.network_id
      left join lateral (select x.* from public.network_account_verification_requests x
                          where x.user_network_account_id = a.id order by x.created_at desc limit 1) r on true
     where (p_status is null and a.status in ('pending', 'manual_review') or a.status::text = p_status)
       and (p_search is null or btrim(p_search) = ''
            or a.account_username ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
            or p.username ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%')
     order by (a.status = 'manual_review') desc, a.created_at asc
     limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.admin_list_verification_queue(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_verification_queue(text, text, integer, integer) to authenticated;

create or replace function public.admin_list_verification_screenshots(p_account_id uuid)
returns table (id uuid, storage_path text, mime_type text, size_bytes integer, width integer, height integer, ocr_status text,
               ocr_code_found boolean, ocr_username_found boolean, ocr_confidence smallint, adapter text,
               adapter_outcome text, decision text, attempt_number smallint, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('verification.view');
  return query
    select s.id, s.storage_path, s.mime_type, s.size_bytes, s.width, s.height, s.ocr_status, s.ocr_code_found,
           s.ocr_username_found, s.ocr_confidence, s.adapter, s.adapter_outcome, s.decision, s.attempt_number, s.created_at
      from public.network_account_screenshots s where s.user_network_account_id = p_account_id
     order by s.created_at desc limit 50;
end;
$$;
revoke all on function public.admin_list_verification_screenshots(uuid) from public, anon, authenticated;
grant execute on function public.admin_list_verification_screenshots(uuid) to authenticated;

-- Attempt history for the admin detail page (the attempts table itself is readable by admins already).
-- 4. Private storage buckets and policies: see migration 20261124120200_phase06_storage.sql

-- -----------------------------------------------------------------------------
-- 5. Campaigns
-- -----------------------------------------------------------------------------
-- 5a. The per-worker reward and the platform commission of a campaign are internal. Advertisers (and
--     any non-RPC reader) lose column access to them; Admin reads full rows through admin_get_campaign().
revoke select on table public.campaigns from authenticated;
grant select (id, campaign_code, advertiser_id, service_id, instruction_template_id, instructions_version, campaign_type,
              review_mode, target_url, quantity_total, submitted_count, budget_total, advertiser_price_snapshot,
              instructions_snapshot, status, charge_transaction_id, unspent_amount_at_close, created_at, launched_at,
              completed_at, cancelled_at, removed_at, updated_at)
  on public.campaigns to authenticated;

-- 5b. Campaign events (append-only): cancellation and the automatic multi-report removal are recorded.
create table public.campaign_events (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.campaigns (id) on delete restrict,
  event_type   text not null,
  actor_id     uuid references public.profiles (id) on delete restrict,   -- NULL = the system (automatic removal)
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  constraint ce_type check (event_type in ('launched', 'cancelled', 'removed_multiple_reports', 'completed'))
);
create unique index ce_one_event_per_type on public.campaign_events (campaign_id, event_type);
create index ce_actor_idx on public.campaign_events (actor_id) where actor_id is not null;
create trigger ce_append_only before update or delete on public.campaign_events
  for each row execute function private.prevent_mutation();
create trigger ce_no_truncate before truncate on public.campaign_events
  for each statement execute function private.prevent_mutation();
alter table public.campaign_events enable row level security;
revoke all on table public.campaign_events from public, anon, authenticated, service_role;
grant select on public.campaign_events to authenticated, service_role;
create policy ce_select_own on public.campaign_events for select to authenticated
  using (exists (select 1 from public.campaigns c where c.id = campaign_id and c.advertiser_id = (select auth.uid())));
create policy ce_select_admin on public.campaign_events for select to authenticated
  using ((select private.has_any_admin_permission(array['campaigns.view', 'pro_campaigns.view'])));

create or replace function private.record_campaign_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text;
  v_actor uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    v_type := 'launched';
  elsif new.status is distinct from old.status then
    v_type := new.status::text;
  else
    return null;
  end if;
  insert into public.campaign_events (campaign_id, event_type, actor_id, details)
  values (new.id, v_type,
          case when v_type = 'removed_multiple_reports' then null else v_actor end,
          case when v_type = 'removed_multiple_reports'
               then jsonb_build_object('distinct_reports', (select count(*) from public.task_issue_reports r where r.campaign_id = new.id))
               when v_type = 'cancelled' then jsonb_build_object('refund', false, 'unspent_amount', new.unspent_amount_at_close)
               else '{}'::jsonb end)
  on conflict (campaign_id, event_type) do nothing;
  return null;
end;
$$;
create trigger campaigns_record_event_ins after insert on public.campaigns
  for each row execute function private.record_campaign_event();
create trigger campaigns_record_event_upd after update of status on public.campaigns
  for each row execute function private.record_campaign_event();

-- 5c. Advertiser statistics for ONE own campaign. Counts only; no worker identities, no per-worker reward.
create or replace function public.get_my_campaign_stats(p_campaign_id uuid)
returns table (quantity_total integer, submitted_count integer, approved_count bigint, rejected_count bigint,
               awaiting_review_count bigint, in_progress_count bigint, remaining_slots integer, distinct_reports bigint,
               worker_pool_total numeric, platform_revenue_total numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_c   public.campaigns%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select * into v_c from public.campaigns c where c.id = p_campaign_id and c.advertiser_id = v_uid;
  if not found then
    raise exception 'campaign_not_found' using errcode = 'no_data_found';
  end if;
  return query select
    v_c.quantity_total, v_c.submitted_count,
    (select count(*) from public.task_submissions s where s.campaign_id = v_c.id and s.status = 'paid'),
    (select count(*) from public.task_submissions s where s.campaign_id = v_c.id and s.status = 'rejected'),
    (select count(*) from public.task_submissions s where s.campaign_id = v_c.id and s.status in ('in_queue', 'pending')),
    (select count(*) from public.task_reservations r where r.campaign_id = v_c.id and r.status = 'active' and r.expires_at > now()),
    greatest(v_c.quantity_total - v_c.submitted_count - private.campaign_held_slots(v_c.id), 0),
    (select count(*) from public.task_issue_reports r where r.campaign_id = v_c.id),
    -- Pool / revenue are disclosed for regular campaigns only (Pro reward rules stay internal).
    case when v_c.campaign_type = 'regular' then v_c.quantity_total * v_c.worker_reward_snapshot / 1000 end,
    case when v_c.campaign_type = 'regular' then v_c.quantity_total * v_c.platform_commission_snapshot / 1000 end;
end;
$$;
revoke all on function public.get_my_campaign_stats(uuid) from public, anon, authenticated;
grant execute on function public.get_my_campaign_stats(uuid) to authenticated;

-- 5d. Admin readers (campaigns.view or pro_campaigns.view). Full rows incl. snapshots.
create or replace function public.admin_list_campaigns(p_status text default null, p_type text default null, p_search text default null,
                                                         p_limit integer default 25, p_offset integer default 0)
returns table (id uuid, campaign_code text, campaign_type public.campaign_type, status public.campaign_status,
               advertiser_id uuid, advertiser_username text, network_name text, service_name text, quantity_total integer,
               submitted_count integer, budget_total numeric, launched_at timestamptz, distinct_reports bigint, total_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_any_admin_permission(array['campaigns.view', 'pro_campaigns.view']) then
    raise exception 'missing_admin_permission:campaigns.view' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('active', 'completed', 'cancelled', 'removed_multiple_reports') then
    raise exception 'invalid_status_filter' using errcode = 'check_violation';
  end if;
  if p_type is not null and p_type not in ('regular', 'pro') then
    raise exception 'invalid_type_filter' using errcode = 'check_violation';
  end if;
  return query
    select c.id, c.campaign_code, c.campaign_type, c.status, c.advertiser_id, p.username, n.name, s.service_name,
           c.quantity_total, c.submitted_count, c.budget_total, c.launched_at,
           (select count(*) from public.task_issue_reports r where r.campaign_id = c.id), count(*) over ()
      from public.campaigns c
      join public.profiles p on p.id = c.advertiser_id
      left join public.services s on s.id = c.service_id
      left join public.pro_campaign_details d on d.campaign_id = c.id
      left join public.networks n on n.id = coalesce(d.network_id, s.network_id)
     where (p_status is null or c.status::text = p_status)
       and (p_type is null or c.campaign_type::text = p_type)
       and (p_search is null or btrim(p_search) = ''
            or c.campaign_code ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
            or p.username ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%')
     order by c.launched_at desc
     limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.admin_list_campaigns(text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_campaigns(text, text, text, integer, integer) to authenticated;

create or replace function public.admin_get_campaign(p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.campaigns%rowtype;
begin
  if not private.has_any_admin_permission(array['campaigns.view', 'pro_campaigns.view']) then
    raise exception 'missing_admin_permission:campaigns.view' using errcode = '42501';
  end if;
  select * into v_c from public.campaigns c where c.id = p_campaign_id;
  if not found then
    raise exception 'campaign_not_found' using errcode = 'no_data_found';
  end if;
  return to_jsonb(v_c) || jsonb_build_object(
    'advertiser_username', (select p.username from public.profiles p where p.id = v_c.advertiser_id),
    'distinct_reports', (select count(*) from public.task_issue_reports r where r.campaign_id = v_c.id),
    'submissions_by_status', coalesce((select jsonb_object_agg(x.status, x.n)
                                         from (select status, count(*) n from public.task_submissions where campaign_id = v_c.id group by 1) x), '{}'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('event_type', e.event_type, 'actor_id', e.actor_id, 'details', e.details, 'created_at', e.created_at) order by e.created_at)
                          from public.campaign_events e where e.campaign_id = v_c.id), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_get_campaign(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_campaign(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Worker task RPCs
-- -----------------------------------------------------------------------------
-- One place for the "which tasks may this worker see" rule (same predicate as get_available_tasks).
create or replace function private.available_tasks_for(p_uid uuid)
returns table (
  campaign_id uuid, campaign_code text, campaign_type public.campaign_type, review_mode public.review_mode,
  network_id uuid, network_name text, network_slug text, service_name text, service_slug text, service_category text,
  reward_per_task numeric, remaining_slots integer, launched_at timestamptz, matches_targeting boolean, instructions text
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.campaign_code, c.campaign_type, c.review_mode, n.id, n.name, n.slug, s.service_name, s.service_slug,
         s.service_category, (c.worker_reward_snapshot / 1000)::numeric,
         greatest(c.quantity_total - c.submitted_count - private.campaign_held_slots(c.id), 0),
         c.launched_at,
         coalesce(ct.campaign_id is not null
                  and (ct.country_code is null or ct.country_code = p.country_code)
                  and (ct.city is null or lower(ct.city) = lower(p.city))
                  and (ct.gender is null or ct.gender = p.gender), false),
         c.instructions_snapshot
    from public.campaigns c
    join public.profiles p on p.id = p_uid
    left join public.services s on s.id = c.service_id
    left join public.pro_campaign_details pcd on pcd.campaign_id = c.id
    left join public.networks n on n.id = coalesce(pcd.network_id, s.network_id)
    left join public.campaign_targeting ct on ct.campaign_id = c.id
   where c.status = 'active'
     and c.advertiser_id <> p_uid
     and (c.quantity_total - c.submitted_count - private.campaign_held_slots(c.id)) > 0
     and (c.service_id is null or s.is_enabled)
     and (n.id is null or (n.is_enabled
          and exists (select 1 from public.user_network_accounts a
                       where a.user_id = p_uid and a.network_id = n.id and a.status = 'verified')))
     and not exists (select 1 from public.task_reservations r
                      where r.campaign_id = c.id and r.worker_id = p_uid and r.status = 'active' and r.expires_at > now())
     and not exists (select 1 from public.task_issue_reports r where r.campaign_id = c.id and r.reporter_id = p_uid)
     and not exists (select 1 from public.task_submissions x where x.campaign_id = c.id and x.worker_id = p_uid);
$$;
revoke all on function private.available_tasks_for(uuid) from public, anon, authenticated;

create or replace function public.search_available_tasks(p_network_slug text default null, p_category text default null,
                                                           p_search text default null, p_limit integer default 20,
                                                           p_offset integer default 0)
returns table (
  campaign_id uuid, campaign_code text, campaign_type public.campaign_type, network_name text, network_slug text,
  service_name text, service_slug text, service_category text, reward_per_task numeric, remaining_slots integer,
  launched_at timestamptz, matches_targeting boolean, total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_q   text := nullif(replace(replace(btrim(coalesce(p_search, '')), '%', ''), '_', ''), '');
begin
  return query
    select t.campaign_id, t.campaign_code, t.campaign_type, t.network_name, t.network_slug, t.service_name, t.service_slug,
           t.service_category, t.reward_per_task, t.remaining_slots, t.launched_at, t.matches_targeting, count(*) over ()
      from private.available_tasks_for(v_uid) t
     where (p_network_slug is null or t.network_slug = p_network_slug)
       and (p_category is null or t.service_category = p_category)
       and (v_q is null or t.service_name ilike '%' || v_q || '%' or coalesce(t.network_name, '') ilike '%' || v_q || '%')
     order by t.matches_targeting desc, t.launched_at asc
     limit least(greatest(coalesce(p_limit, 20), 1), 50) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.search_available_tasks(text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.search_available_tasks(text, text, text, integer, integer) to authenticated;

-- Details for ONE task. The target link is only revealed once the worker has started the task
-- (an active reservation), so the list cannot be scraped for links.
create or replace function public.get_task_details(p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_t   record;
  v_res record;
begin
  select * into v_res from public.task_reservations r
   where r.campaign_id = p_campaign_id and r.worker_id = v_uid and r.status = 'active' and r.expires_at > now();
  if found then
    select c.campaign_code, c.target_url, c.instructions_snapshot, (c.worker_reward_snapshot / 1000)::numeric as reward, s.service_name, n.name as network_name
      into v_t
      from public.campaigns c
      left join public.services s on s.id = c.service_id
      left join public.pro_campaign_details d on d.campaign_id = c.id
      left join public.networks n on n.id = coalesce(d.network_id, s.network_id)
     where c.id = p_campaign_id;
    return jsonb_build_object('state', 'in_progress', 'campaign_id', p_campaign_id, 'reservation_id', v_res.id,
      'expires_at', v_res.expires_at, 'campaign_code', v_t.campaign_code, 'network_name', v_t.network_name,
      'service_name', v_t.service_name, 'reward_per_task', v_t.reward, 'instructions', v_t.instructions_snapshot,
      'target_url', v_t.target_url);
  end if;
  select * into v_t from private.available_tasks_for(v_uid) a where a.campaign_id = p_campaign_id;
  if not found then
    raise exception 'campaign_not_available' using errcode = 'check_violation';
  end if;
  return jsonb_build_object('state', 'available', 'campaign_id', p_campaign_id, 'campaign_code', v_t.campaign_code,
    'network_name', v_t.network_name, 'service_name', v_t.service_name, 'reward_per_task', v_t.reward_per_task,
    'remaining_slots', v_t.remaining_slots, 'instructions', v_t.instructions);
end;
$$;
revoke all on function public.get_task_details(uuid) from public, anon, authenticated;
grant execute on function public.get_task_details(uuid) to authenticated;

-- Worker cancels their own in-progress task: the reservation is released (slot returns to the pool).
-- There is no penalty and no financial movement. A SUBMITTED task cannot be cancelled.
-- Lock order identical to reserve_task / submit_task: campaign, then reservation.
create or replace function public.cancel_task_reservation(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_cid uuid;
  v_r   public.task_reservations%rowtype;
begin
  select r.campaign_id into v_cid from public.task_reservations r where r.id = p_reservation_id and r.worker_id = v_uid;
  if not found then
    raise exception 'reservation_not_found' using errcode = 'no_data_found';
  end if;
  perform 1 from public.campaigns c where c.id = v_cid for update;
  select * into v_r from public.task_reservations r where r.id = p_reservation_id for update;
  if v_r.status <> 'active' then
    raise exception 'reservation_not_active' using errcode = 'check_violation';
  end if;
  update public.task_reservations r
     set status = 'released', released_at = now(), release_reason = 'worker_cancelled'
   where r.id = v_r.id;
end;
$$;
revoke all on function public.cancel_task_reservation(uuid) from public, anon, authenticated;
grant execute on function public.cancel_task_reservation(uuid) to authenticated;

-- Approval rate = approved (paid) submissions / ALL submitted submissions. Zero submissions -> NULL (not 0%).
create or replace function private.worker_stats(p_uid uuid)
returns table (total_submitted bigint, approved bigint, rejected bigint, awaiting_review bigint, approval_rate_percent numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select count(*), count(*) filter (where s.status = 'paid'), count(*) filter (where s.status = 'rejected'),
         count(*) filter (where s.status in ('in_queue', 'pending')),
         case when count(*) = 0 then null else round(100.0 * count(*) filter (where s.status = 'paid') / count(*), 2) end
    from public.task_submissions s where s.worker_id = p_uid;
$$;
revoke all on function private.worker_stats(uuid) from public, anon, authenticated;

create or replace function public.get_my_worker_stats()
returns table (total_submitted bigint, approved bigint, rejected bigint, awaiting_review bigint, approval_rate_percent numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  return query select * from private.worker_stats(v_uid);
end;
$$;
revoke all on function public.get_my_worker_stats() from public, anon, authenticated;
grant execute on function public.get_my_worker_stats() to authenticated;

create or replace function public.admin_get_worker_stats(p_user_id uuid)
returns table (total_submitted bigint, approved bigint, rejected bigint, awaiting_review bigint, approval_rate_percent numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('users.view');
  return query select * from private.worker_stats(p_user_id);
end;
$$;
revoke all on function public.admin_get_worker_stats(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_worker_stats(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Admin RPCs
-- -----------------------------------------------------------------------------
-- Regular campaigns use automatic review, but no permitted public source can verify most actions on the
-- 20 networks. Their submissions therefore wait "In Queue" and an Admin decides. Same machinery as the
-- Pro (pending) review: reward credited exactly once (idempotency key), own submissions refused.
create or replace function public.admin_review_queue_submission(p_submission_id uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('task_reviews.review');
begin
  perform private.finalize_submission(p_submission_id, 'in_queue', p_approve, 'manual', v_admin, p_reason, '{}'::jsonb);
  perform private.log_admin_activity(
    case when p_approve then 'approve_queued_task_submission' else 'reject_queued_task_submission' end,
    'task_submissions', p_submission_id::text, null, jsonb_build_object('reason', p_reason));
end;
$$;
revoke all on function public.admin_review_queue_submission(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_review_queue_submission(uuid, boolean, text) to authenticated;

create or replace function public.admin_list_submissions(p_status text default null, p_limit integer default 25, p_offset integer default 0)
returns table (id uuid, status public.submission_status, submitted_at timestamptz, proof_screenshot_path text, proof_note text,
               reward_amount numeric, rejection_reason text, reviewed_at timestamptz, worker_id uuid, worker_username text,
               campaign_id uuid, campaign_code text, campaign_type public.campaign_type, network_name text, service_name text,
               target_url text, instructions text, total_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('task_reviews.view');
  if p_status is not null and p_status not in ('in_queue', 'pending', 'paid', 'rejected') then
    raise exception 'invalid_status_filter' using errcode = 'check_violation';
  end if;
  return query
    select x.id, x.status, x.submitted_at, x.proof_screenshot_path, x.proof_note, x.reward_amount, x.rejection_reason,
           x.reviewed_at, x.worker_id, p.username, c.id, c.campaign_code, c.campaign_type, n.name, s.service_name,
           c.target_url, c.instructions_snapshot, count(*) over ()
      from public.task_submissions x
      join public.campaigns c on c.id = x.campaign_id
      join public.profiles p on p.id = x.worker_id
      left join public.services s on s.id = c.service_id
      left join public.pro_campaign_details d on d.campaign_id = c.id
      left join public.networks n on n.id = coalesce(d.network_id, s.network_id)
     where (p_status is null and x.status in ('in_queue', 'pending') or x.status::text = p_status)
     order by x.submitted_at asc
     limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.admin_list_submissions(text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_submissions(text, integer, integer) to authenticated;

create or replace function public.admin_list_task_reports(p_status text default null, p_limit integer default 25, p_offset integer default 0)
returns table (id uuid, campaign_id uuid, campaign_code text, campaign_status public.campaign_status, category public.task_issue_category,
               details text, review_status public.report_review_status, reporter_id uuid, reporter_username text,
               created_at timestamptz, reviewed_at timestamptz, distinct_reports bigint, total_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('task_reports.view');
  if p_status is not null and p_status not in ('open', 'reviewed', 'dismissed') then
    raise exception 'invalid_status_filter' using errcode = 'check_violation';
  end if;
  return query
    select r.id, r.campaign_id, c.campaign_code, c.status, r.category, r.details, r.review_status, r.reporter_id, p.username,
           r.created_at, r.reviewed_at,
           (select count(distinct x.reporter_id) from public.task_issue_reports x where x.campaign_id = r.campaign_id), count(*) over ()
      from public.task_issue_reports r
      join public.campaigns c on c.id = r.campaign_id
      join public.profiles p on p.id = r.reporter_id
     where (p_status is null or r.review_status::text = p_status)
     order by (r.review_status = 'open') desc, r.created_at desc
     limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.admin_list_task_reports(text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_task_reports(text, integer, integer) to authenticated;

-- Report resolution: one audited call (reviewed_by is the caller; the triggers log the change too).
create or replace function public.admin_resolve_task_report(p_report_id uuid, p_status public.report_review_status, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('task_reports.manage');
begin
  if p_status = 'open' then
    raise exception 'invalid_report_status' using errcode = 'check_violation';
  end if;
  update public.task_issue_reports r
     set review_status = p_status, reviewed_by = v_admin, reviewed_at = now()
   where r.id = p_report_id and r.review_status = 'open';
  if not found then
    raise exception 'report_not_open' using errcode = 'check_violation';
  end if;
  perform private.log_admin_activity('resolve_task_report', 'task_issue_reports', p_report_id::text, null,
    jsonb_build_object('status', p_status, 'note', p_note));
end;
$$;
revoke all on function public.admin_resolve_task_report(uuid, public.report_review_status, text) from public, anon, authenticated;
grant execute on function public.admin_resolve_task_report(uuid, public.report_review_status, text) to authenticated;

create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('dashboard.view');
  return jsonb_build_object(
    'generated_at', now(),
    'users_total', (select count(*) from public.profiles),
    'workers', (select count(distinct user_id) from public.user_roles where role = 'worker'),
    'advertisers', (select count(distinct user_id) from public.user_roles where role = 'advertiser'),
    'pending_verifications', (select count(*) from public.user_network_accounts where status in ('pending', 'manual_review')),
    'manual_review_verifications', (select count(*) from public.user_network_accounts where status = 'manual_review'),
    'active_campaigns', (select count(*) from public.campaigns where status = 'active'),
    'available_tasks', (select count(*) from public.campaigns c where c.status = 'active'
                          and c.quantity_total - c.submitted_count - private.campaign_held_slots(c.id) > 0),
    'pending_submissions', (select count(*) from public.task_submissions where status in ('in_queue', 'pending')),
    'open_reports', (select count(*) from public.task_issue_reports where review_status = 'open'),
    'pending_deposits', (select count(*) from public.deposit_requests where status = 'pending'),
    'pending_withdrawals', (select count(*) from public.withdrawal_requests where status = 'pending'),
    'wallet_available_total', (select coalesce(sum(available_balance), 0) from public.wallets),
    'wallet_reserved_total', (select coalesce(sum(reserved_balance), 0) from public.wallets));
end;
$$;
revoke all on function public.admin_dashboard_stats() from public, anon, authenticated;
grant execute on function public.admin_dashboard_stats() to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Pro campaign requests. The advertiser describes the job; Admin approves manually. The advertiser
--    never sets or sees a per-worker reward. Fixed pricing (approved): 5 USD per 100 accounts =
--    50 / 1000, of which the worker pool is 20 / 1000 and AL Task revenue 30 / 1000.
--    The charge happens atomically AT APPROVAL (a rejected request never moved any money, so no
--    refund or credit transaction ever exists). Insufficient funds at approval keeps it pending.
-- -----------------------------------------------------------------------------
create table public.pro_campaign_requests (
  id                 uuid primary key default gen_random_uuid(),
  request_code       text not null default private.generate_code('PRQ'),
  advertiser_id      uuid not null references public.profiles (id) on delete restrict,
  category           public.pro_campaign_category not null,
  network_id         uuid references public.networks (id) on delete restrict,
  title              text not null,
  description        text not null,
  proof_requirements text not null,
  target_url         text not null,
  quantity           integer not null,
  status             public.request_status not null default 'pending',
  campaign_id        uuid references public.campaigns (id) on delete restrict,
  reviewed_by        uuid references public.profiles (id) on delete set null,
  reviewed_at        timestamptz,
  rejection_reason   text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint pcr_code_key unique (request_code),
  constraint pcr_quantity check (quantity between 100 and 10000 and quantity % 100 = 0),
  constraint pcr_text check (btrim(title) <> '' and btrim(description) <> '' and btrim(proof_requirements) <> ''
                             and char_length(title) <= 200 and char_length(description) <= 4000 and char_length(proof_requirements) <= 4000),
  constraint pcr_url check (target_url ~* '^https?://[^[:space:]]+$' and char_length(target_url) <= 2048),
  constraint pcr_approved check (status <> 'approved' or (campaign_id is not null and reviewed_by is not null and reviewed_at is not null)),
  constraint pcr_rejected check (status <> 'rejected' or (rejection_reason is not null and reviewed_by is not null and reviewed_at is not null)),
  constraint pcr_pending_clean check (status <> 'pending' or (campaign_id is null and reviewed_at is null)),
  constraint pcr_no_self_review check (reviewed_by is null or reviewed_by <> advertiser_id)
);
create unique index pcr_campaign_key on public.pro_campaign_requests (campaign_id) where campaign_id is not null;
create index pcr_advertiser_idx on public.pro_campaign_requests (advertiser_id, created_at desc);
create index pcr_status_idx on public.pro_campaign_requests (status, created_at);
create index pcr_network_idx on public.pro_campaign_requests (network_id) where network_id is not null;
create index pcr_reviewed_by_idx on public.pro_campaign_requests (reviewed_by) where reviewed_by is not null;
create trigger pcr_set_updated_at before update on public.pro_campaign_requests
  for each row execute function private.set_updated_at();
create trigger pcr_no_delete before delete on public.pro_campaign_requests
  for each row execute function private.prevent_mutation();
alter table public.pro_campaign_requests enable row level security;
revoke all on table public.pro_campaign_requests from public, anon, authenticated, service_role;
grant select on public.pro_campaign_requests to authenticated, service_role;
create policy pcr_select_own on public.pro_campaign_requests for select to authenticated
  using (advertiser_id = (select auth.uid()));
create policy pcr_select_admin on public.pro_campaign_requests for select to authenticated
  using ((select private.has_any_admin_permission(array['pro_campaigns.view', 'pro_campaigns.review'])));

create or replace function public.create_pro_campaign_request(
  p_category public.pro_campaign_category, p_title text, p_description text,
  p_proof_requirements text, p_target_url text, p_quantity integer, p_request_id uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_existing uuid;
  v_net uuid;
begin
  select r.id into v_existing from public.pro_campaign_requests r where r.id = p_request_id and r.advertiser_id = v_uid;
  if found then
    return v_existing;
  end if;
  if exists (select 1 from public.pro_campaign_requests r where r.id = p_request_id) then
    raise exception 'request_id_conflict' using errcode = 'unique_violation';
  end if;
  -- Only the six approved categories may be requested (legacy enum values stay valid for old rows only).
  if p_category::text not in ('instagram', 'tiktok', 'facebook', 'telegram', 'threads', 'android_app_download') then
    raise exception 'invalid_pro_category' using errcode = 'check_violation';
  end if;
  -- The network is derived from the category on the server (never taken from the browser).
  -- 'android_app_download' is a general Pro campaign without a network.
  if p_category::text <> 'android_app_download' then
    select n.id into v_net from public.networks n where n.slug = p_category::text and n.is_enabled;
    if v_net is null then
      raise exception 'network_unavailable' using errcode = 'no_data_found';
    end if;
  end if;
  insert into public.pro_campaign_requests (id, advertiser_id, category, network_id, title, description, proof_requirements, target_url, quantity)
  values (p_request_id, v_uid, p_category, v_net, btrim(p_title), btrim(p_description), btrim(p_proof_requirements), btrim(p_target_url), p_quantity);
  return p_request_id;
end;
$$;
revoke all on function public.create_pro_campaign_request(public.pro_campaign_category, text, text, text, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.create_pro_campaign_request(public.pro_campaign_category, text, text, text, text, integer, uuid) to authenticated;

create or replace function public.admin_review_pro_campaign_request(p_request_id uuid, p_approve boolean, p_reason text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := private.require_admin_permission('pro_campaigns.review');
  v_r      public.pro_campaign_requests%rowtype;
  v_cid    uuid := gen_random_uuid();
  v_budget numeric(20,8);
  v_tx     uuid;
  -- Approved fixed Pro pricing, per 1000 accounts (= 5 USD / 2 USD / 3 USD per 100).
  c_adv constant numeric(12,4) := 50;
  c_wrk constant numeric(12,4) := 20;
  c_plt constant numeric(12,4) := 30;
begin
  select * into v_r from public.pro_campaign_requests r where r.id = p_request_id for update;
  if not found then
    raise exception 'pro_request_not_found' using errcode = 'no_data_found';
  end if;
  if v_r.advertiser_id = v_admin then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if v_r.status <> 'pending' then
    raise exception 'pro_request_not_pending' using errcode = 'check_violation';
  end if;

  if p_approve then
    v_budget := v_r.quantity * c_adv / 1000;
    v_tx := private.apply_wallet_transaction(v_r.advertiser_id, 'campaign_charge', -v_budget, 0,
      'campaign_charge:' || v_cid::text, 'campaign', v_cid, 'Pro campaign charge (' || v_r.request_code || ')', v_admin);
    insert into public.campaigns (id, advertiser_id, service_id, campaign_type, review_mode, target_url, quantity_total, budget_total,
                                  advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot,
                                  instructions_snapshot, charge_transaction_id)
    values (v_cid, v_r.advertiser_id, null, 'pro', 'manual', v_r.target_url, v_r.quantity, v_budget, c_adv, c_wrk, c_plt,
            v_r.description || E'\n\nProof requirements:\n' || v_r.proof_requirements, v_tx);
    insert into public.pro_campaign_details (campaign_id, network_id, category, title, description, proof_requirements)
    values (v_cid, v_r.network_id, v_r.category, v_r.title, v_r.description, v_r.proof_requirements);
    update public.pro_campaign_requests r
       set status = 'approved', campaign_id = v_cid, reviewed_by = v_admin, reviewed_at = now()
     where r.id = v_r.id;
    perform private.create_notification(v_r.advertiser_id, 'campaign_status', 'Pro campaign approved',
      'Your Pro campaign request ' || v_r.request_code || ' was approved and launched.', 'campaign', v_cid);
  else
    if coalesce(btrim(p_reason), '') = '' then
      raise exception 'rejection_reason_required' using errcode = 'check_violation';
    end if;
    update public.pro_campaign_requests r
       set status = 'rejected', rejection_reason = p_reason, reviewed_by = v_admin, reviewed_at = now()
     where r.id = v_r.id;
    perform private.create_notification(v_r.advertiser_id, 'campaign_status', 'Pro campaign request rejected',
      'Your Pro campaign request ' || v_r.request_code || ' was rejected. No charge was made. ' || p_reason, 'pro_campaign_request', v_r.id);
    v_cid := null;
  end if;
  perform private.log_admin_activity(case when p_approve then 'approve_pro_campaign_request' else 'reject_pro_campaign_request' end,
    'pro_campaign_requests', v_r.id::text, jsonb_build_object('status', v_r.status),
    jsonb_build_object('approved', p_approve, 'reason', p_reason, 'campaign_id', v_cid));
  return v_cid;
end;
$$;
revoke all on function public.admin_review_pro_campaign_request(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_review_pro_campaign_request(uuid, boolean, text) to authenticated;

-- ---- SELECT access for the trusted server on the tables it reads (reports / jobs) -------------------
grant select on public.network_account_screenshots, public.campaign_events, public.pro_campaign_requests to service_role;

-- ---- Documentation of every new SECURITY DEFINER function ---------------------------------------------------
comment on function public.issue_verification_code(uuid, text, timestamptz) is 'RPC (service_role only): issue or renew the bio-code hash on the account''s single request row; attempts_used is preserved, never reset.';
comment on function public.escalate_verification_to_manual_review(uuid, text) is 'RPC (service_role only): safe fallback to manual review without consuming an attempt.';
comment on function public.is_screenshot_duplicate(text) is 'RPC (service_role only): true when this image hash was already submitted by anyone.';
comment on function public.record_network_account_screenshot(uuid, text, text, text, integer, integer, integer, text, boolean, boolean, integer, text, text, text, integer) is 'RPC (service_role only): append one evidence row (owner-scoped path, SHA-256, OCR hints, adapter outcome, decision).';
comment on function public.expire_verification_requests() is 'RPC (service_role only): marks unused expired codes; the account stays pending and the code can be renewed.';
comment on function public.get_my_verification_state(uuid) is 'RPC (authenticated): own verification state - attempts used / left, expiry. Never the code hash.';
comment on function public.admin_decide_verification(uuid, text, text, boolean, boolean, integer, text) is 'RPC (admin: verification.review): approve / reject / keep in one transaction; evidence, account, request and audit change together.';
comment on function public.admin_list_verification_queue(text, text, integer, integer) is 'RPC (admin: verification.view): paged verification queue.';
comment on function public.admin_list_verification_screenshots(uuid) is 'RPC (admin: verification.view): evidence rows of one account (paths for signed URLs).';
comment on function public.get_my_campaign_stats(uuid) is 'RPC (authenticated): counts for ONE own campaign; pool/revenue only for regular campaigns.';
comment on function public.admin_list_campaigns(text, text, text, integer, integer) is 'RPC (admin: campaigns.view / pro_campaigns.view): paged campaign list.';
comment on function public.admin_get_campaign(uuid) is 'RPC (admin: campaigns.view / pro_campaigns.view): full campaign row with snapshots, counts and events.';
comment on function public.search_available_tasks(text, text, text, integer, integer) is 'RPC (authenticated worker): eligible tasks with network / category / text filters and a total count.';
comment on function public.get_task_details(uuid) is 'RPC (authenticated worker): task details; the target link only after the task was started.';
comment on function public.cancel_task_reservation(uuid) is 'RPC (authenticated worker): release own active reservation (no penalty, no money movement).';
comment on function public.get_my_worker_stats() is 'RPC (authenticated): own approval rate = approved / total submitted (NULL when nothing submitted).';
comment on function public.admin_get_worker_stats(uuid) is 'RPC (admin: users.view): approval statistics of one worker.';
comment on function public.admin_review_queue_submission(uuid, boolean, text) is 'RPC (admin: task_reviews.review): approve / reject an In Queue submission; reward credited exactly once.';
comment on function public.admin_list_submissions(text, integer, integer) is 'RPC (admin: task_reviews.view): paged submissions with campaign and worker username.';
comment on function public.admin_list_task_reports(text, integer, integer) is 'RPC (admin: task_reports.view): paged reports with distinct reporter counts per campaign.';
comment on function public.admin_resolve_task_report(uuid, public.report_review_status, text) is 'RPC (admin: task_reports.manage): resolve an open report and audit it.';
comment on function public.admin_dashboard_stats() is 'RPC (admin: dashboard.view): live counts for the admin dashboard.';
comment on function public.create_pro_campaign_request(public.pro_campaign_category, text, text, text, text, integer, uuid) is 'RPC (authenticated advertiser): request a Pro campaign; idempotent by request id; nothing is charged until an Admin approves.';
comment on function public.admin_review_pro_campaign_request(uuid, boolean, text) is 'RPC (admin: pro_campaigns.review): approve (atomic fixed-price charge + campaign) or reject (no money moved).';
