-- =============================================================================
-- AL Task - Phase 05 - Network Account Management (database part)
-- NOT executed against production by this delivery. The project owner reviews and applies it.
--
-- What Phase 02 ALREADY provides and this migration REUSES unchanged:
--   * user_network_accounts + partial unique index una_one_live_per_user_network
--     (pending / manual_review / verified reserve the slot; rejected / unlinked release it)
--   * una_live_identifier_key (global duplicate protection), insert/update guard triggers
--   * submit_network_account(), unlink_network_account(), evidence table + trusted functions
--
-- What is missing (gap analysis: docs/phase-05-plan.md) and is added here, minimally:
--   1. Worker-readable, append-only account history (network_account_events), written ONLY by a trigger.
--   2. Admin notes / admin identity of verification requests were readable by the owning worker through
--      the API (column grant). Revoked.
--   3. DB-level length / http(s) checks on the stored username and URL (defence in depth).
--   4. unlink_network_account(): a rejected account now gives a clear error instead of a raw trigger error.
--   5. admin_set_network_account_status(): the minimum trusted status-change path (no admin UI: Phase 15).
--   5b. admin_list_network_account_verifications() / admin_list_network_account_events(): admin-only read path for review_note, reviewed_by, actor_id (hidden from workers).
--       admin_set_network_account_status() now also moves the open verification request to manual_review (Phase 02 admin_review_verification needs it).
--   6. Guard trigger: manual_review -> pending is now refused. The Phase 02 guard allowed that backward step by omission;
--      the approved flow is forward-only (pending -> manual_review -> verified / rejected / unlinked). Nothing else changes.
-- Rollback: supabase/rollback/20261117120000_phase05_rollback.sql
-- =============================================================================

-- ---- 1. History ---------------------------------------------------------------------------------------------
create table public.network_account_events (
  id                        uuid primary key default gen_random_uuid(),
  user_network_account_id   uuid not null references public.user_network_accounts (id) on delete restrict,
  user_id                   uuid not null references public.profiles (id) on delete restrict,
  network_id                uuid not null references public.networks (id) on delete restrict,
  action                    text not null,
  previous_status           public.network_account_status,
  new_status                public.network_account_status not null,
  -- 'worker' = the owner acted, 'admin' = another signed-in admin, 'system' = trusted server / no session.
  actor_type                text not null,
  -- Admin identity: NOT readable by workers (no column grant).
  -- ON DELETE RESTRICT (not SET NULL): a referential SET NULL is an UPDATE and would be refused by the append-only trigger below.
  -- Audit rows are never rewritten; a profile that appears as an actor in the history simply cannot be hard-deleted
  -- (same policy as Phase 02: profiles are not hard-deleted, wallets / admin_activity_logs already restrict it).
  actor_id                  uuid references public.profiles (id) on delete restrict,
  -- Set on a 'submitted' event when this account replaces an earlier rejected / unlinked one.
  replaces_account_id       uuid references public.user_network_accounts (id) on delete restrict,
  created_at                timestamptz not null default now(),
  constraint nae2_action_valid check (action in ('submitted', 'status_changed', 'verified', 'rejected', 'unlinked')),
  constraint nae2_actor_valid check (actor_type in ('worker', 'admin', 'system'))
);
create index nae2_account_idx on public.network_account_events (user_network_account_id, created_at);
create index nae2_user_idx on public.network_account_events (user_id, created_at desc);
create index nae2_network_idx on public.network_account_events (network_id);
create index nae2_actor_idx on public.network_account_events (actor_id) where actor_id is not null;
create index nae2_replaces_idx on public.network_account_events (replaces_account_id) where replaces_account_id is not null;

create trigger nae2_append_only before update or delete on public.network_account_events
  for each row execute function private.prevent_mutation();
create trigger nae2_no_truncate before truncate on public.network_account_events
  for each statement execute function private.prevent_mutation();

create or replace function private.record_network_account_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_type  text;
  v_prev  uuid;
  v_action text;
begin
  v_type := case when v_uid is null then 'system' when v_uid = new.user_id then 'worker' else 'admin' end;
  if tg_op = 'INSERT' then
    select a.id into v_prev from public.user_network_accounts a
     where a.user_id = new.user_id and a.network_id = new.network_id and a.id <> new.id
       and a.status in ('rejected', 'unlinked')
     order by a.created_at desc limit 1;
    insert into public.network_account_events (user_network_account_id, user_id, network_id, action, previous_status,
        new_status, actor_type, actor_id, replaces_account_id)
    values (new.id, new.user_id, new.network_id, 'submitted', null, new.status, v_type, v_uid, v_prev);
  elsif new.status is distinct from old.status then
    v_action := case new.status when 'verified' then 'verified' when 'rejected' then 'rejected'
                                when 'unlinked' then 'unlinked' else 'status_changed' end;
    insert into public.network_account_events (user_network_account_id, user_id, network_id, action, previous_status,
        new_status, actor_type, actor_id)
    values (new.id, new.user_id, new.network_id, v_action, old.status, new.status, v_type, v_uid);
  end if;
  return null;
end;
$$;

create trigger una_record_event_ins after insert on public.user_network_accounts
  for each row execute function private.record_network_account_event();
create trigger una_record_event_upd after update of status on public.user_network_accounts
  for each row execute function private.record_network_account_event();

-- Accounts that already exist get one baseline event (idempotent; normally zero rows in production).
insert into public.network_account_events (user_network_account_id, user_id, network_id, action, previous_status,
    new_status, actor_type, created_at)
select a.id, a.user_id, a.network_id, 'submitted', null, a.status, 'system', a.created_at
  from public.user_network_accounts a
 where not exists (select 1 from public.network_account_events e where e.user_network_account_id = a.id);

alter table public.network_account_events enable row level security;
-- Explicit and independent of default privileges: nobody starts with table-level access.
revoke all on table public.network_account_events from public, anon, authenticated;
-- Workers read their own history WITHOUT actor_id; admins (verification.view) may read via the policy too.
grant select (id, user_network_account_id, user_id, network_id, action, previous_status, new_status,
              actor_type, replaces_account_id, created_at)
  on public.network_account_events to authenticated;
-- Phase 02 convention: the trusted server (service_role) can read every table (it writes none of this one).
grant select on public.network_account_events to service_role;
create policy nae2_select_own on public.network_account_events
  for select to authenticated using (user_id = (select auth.uid()));
create policy nae2_select_admin on public.network_account_events
  for select to authenticated using ((select private.has_admin_permission('verification.view')));

comment on table public.network_account_events is 'Append-only history of network account lifecycle (submitted, status changes, rejected, unlinked, replacement link). Written only by trigger private.record_network_account_event(); actor_id is not readable by workers.';
comment on function private.record_network_account_event() is 'SECURITY DEFINER trigger: records account creation and status changes with the actor derived from auth.uid().';

-- ---- 2. Admin notes / admin identity are not for workers ---------------------------------------------------------
-- Phase 02 granted COLUMN-level SELECT only, so a column revoke would already work; to stay correct even if a
-- table-level grant ever exists (e.g. through Supabase default privileges) the table-level privilege is revoked
-- first and exactly the Phase 02 safe columns (minus review_note, reviewed_by) are granted again.
-- code_hash was never in the list and still is not.
revoke select on table public.network_account_verification_requests from public, anon, authenticated;
grant select (id, user_network_account_id, user_id, expires_at, status, attempts_used,
              verified_by_method, screenshot_path, reviewed_at, created_at, updated_at)
  on public.network_account_verification_requests to authenticated;
-- Admins (and Phase 15) read review_note / reviewed_by / actor_id through the authorised RPCs in section 5b.

-- ---- 3. Defence-in-depth input checks ------------------------------------------------------------------------------
-- NOT VALID: enforced for every new/changed row; existing rows (none expected) are not re-checked here.
alter table public.user_network_accounts
  add constraint una_username_length check (account_username is null or char_length(account_username) <= 100) not valid,
  add constraint una_url_length check (account_url is null or char_length(account_url) <= 2048) not valid,
  add constraint una_url_scheme check (account_url is null or account_url ~* '^https?://[^[:space:][:cntrl:]]+$') not valid,
  add constraint una_username_clean check (account_username is null or account_username !~ '[[:cntrl:]]') not valid;

-- ---- 4. unlink: clear error for a rejected account -----------------------------------------------------------------
create or replace function public.unlink_network_account(p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_acc public.user_network_accounts%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select * into v_acc from public.user_network_accounts a where a.id = p_account_id and a.user_id = v_uid for update;
  if not found then
    raise exception 'network_account_not_found' using errcode = 'no_data_found';
  end if;
  if v_acc.status = 'unlinked' then
    return;
  end if;
  if v_acc.status = 'rejected' then
    -- Already released by the rejection; nothing to unlink.
    raise exception 'network_account_not_active' using errcode = 'check_violation';
  end if;
  update public.network_account_verification_requests r
     set status = 'cancelled'
   where r.user_network_account_id = v_acc.id and r.status in ('pending', 'manual_review');
  update public.user_network_accounts a set status = 'unlinked', unlinked_at = now() where a.id = v_acc.id;
end;
$$;
comment on function public.unlink_network_account(uuid) is 'RPC (authenticated): unlink own live network account (pending / manual_review / verified). Rejected accounts are already released.';

-- ---- 5. Minimum trusted status change (no admin UI here) -------------------------------------------------------
-- Needed because admin_review_verification() only works for requests already in manual_review, while
-- accounts can wait in 'pending'. Admin with verification.review only; never the account owner. The
-- status guard trigger still decides which transitions are legal and demands trusted evidence for 'verified'.
-- The reason is stored in the admin activity log ONLY (never shown to the worker).
create or replace function public.admin_set_network_account_status(
  p_account_id uuid,
  p_new_status public.network_account_status,
  p_reason     text default null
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
  if v_acc.user_id = v_admin then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if p_new_status = 'unlinked' then
    raise exception 'admin_cannot_unlink' using errcode = 'check_violation';
  end if;
  if p_new_status = 'rejected' and coalesce(btrim(p_reason), '') = '' then
    raise exception 'rejection_reason_required' using errcode = 'check_violation';
  end if;
  if p_new_status is not distinct from v_acc.status then
    raise exception 'status_unchanged' using errcode = 'check_violation';
  end if;

  update public.user_network_accounts a
     set status = p_new_status,
         verified_at = case when p_new_status = 'verified' then now() else a.verified_at end
   where a.id = v_acc.id;                        -- guard trigger: legal transition + evidence for 'verified'
  -- Keep the open verification request in step with the account (same transaction as the account update above).
  -- Same semantics as Phase 02: reviewed_by / reviewed_at / review_note are set when a DECISION is taken
  -- (verified / rejected). Moving to manual_review is not a decision: only the status changes, so the Phase 02
  -- function admin_review_verification() (which requires request.status = 'manual_review') and Phase 15 can see it.
  update public.network_account_verification_requests r
     set status = case p_new_status when 'verified' then 'verified'::public.verification_request_status
                                    when 'rejected' then 'rejected'::public.verification_request_status
                                    else 'manual_review'::public.verification_request_status end,
         verified_by_method = case when p_new_status = 'verified' then 'manual'::public.verification_method else r.verified_by_method end,
         reviewed_by = case when p_new_status in ('verified', 'rejected') then v_admin else r.reviewed_by end,
         reviewed_at = case when p_new_status in ('verified', 'rejected') then now() else r.reviewed_at end,
         review_note = case when p_new_status in ('verified', 'rejected') then p_reason else r.review_note end
   where r.user_network_account_id = v_acc.id and r.status in ('pending', 'manual_review')
     and p_new_status in ('verified', 'rejected', 'manual_review');
  perform private.create_notification(v_acc.user_id, 'account_verification_result',
    case p_new_status when 'verified' then 'Account verified' when 'rejected' then 'Account verification rejected' else 'Account under review' end,
    case p_new_status when 'verified' then 'Our team verified your network account.'
                      when 'rejected' then 'Our team could not verify your network account. You can submit a replacement account.'
                      else 'Your network account is under manual review.' end,
    'user_network_account', v_acc.id);
  perform private.log_admin_activity('set_network_account_status', 'user_network_accounts', v_acc.id::text,
    jsonb_build_object('status', v_acc.status), jsonb_build_object('status', p_new_status, 'reason', p_reason));
end;
$$;
grant execute on function public.admin_set_network_account_status(uuid, public.network_account_status, text) to authenticated;
comment on function public.admin_set_network_account_status(uuid, public.network_account_status, text) is 'RPC (admin: verification.review): minimum trusted status change for a network account. Not for the owner. Legal transitions and evidence are enforced by the guard trigger. Reason stays in the admin log.';

revoke execute on function public.admin_set_network_account_status(uuid, public.network_account_status, text) from public, anon;

-- ---- 5b. Admin read path for the columns workers can no longer read -------------------------------------------
-- verification.view is required (checked inside, SECURITY DEFINER, search_path ''). code_hash is never returned.
create or replace function public.admin_list_network_account_verifications(p_account_id uuid default null)
returns table (id uuid, user_network_account_id uuid, user_id uuid, status public.verification_request_status,
               attempts_used smallint, verified_by_method public.verification_method, reviewed_by uuid,
               reviewed_at timestamptz, review_note text, expires_at timestamptz, created_at timestamptz, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('verification.view');
  return query
    select r.id, r.user_network_account_id, r.user_id, r.status, r.attempts_used, r.verified_by_method, r.reviewed_by,
           r.reviewed_at, r.review_note, r.expires_at, r.created_at, r.updated_at
      from public.network_account_verification_requests r
     where p_account_id is null or r.user_network_account_id = p_account_id
     order by r.created_at desc
     limit 200;
end;
$$;
revoke execute on function public.admin_list_network_account_verifications(uuid) from public, anon;
grant execute on function public.admin_list_network_account_verifications(uuid) to authenticated;
comment on function public.admin_list_network_account_verifications(uuid) is 'RPC (admin: verification.view): verification requests including reviewer and note; never code_hash.';

create or replace function public.admin_list_network_account_events(p_account_id uuid)
returns table (id uuid, user_network_account_id uuid, user_id uuid, network_id uuid, action text,
               previous_status public.network_account_status, new_status public.network_account_status,
               actor_type text, actor_id uuid, replaces_account_id uuid, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin_permission('verification.view');
  return query
    select e.id, e.user_network_account_id, e.user_id, e.network_id, e.action, e.previous_status, e.new_status,
           e.actor_type, e.actor_id, e.replaces_account_id, e.created_at
      from public.network_account_events e
     where e.user_network_account_id = p_account_id
     order by e.created_at desc, e.id desc
     limit 500;
end;
$$;
revoke execute on function public.admin_list_network_account_events(uuid) from public, anon;
grant execute on function public.admin_list_network_account_events(uuid) to authenticated;
comment on function public.admin_list_network_account_events(uuid) is 'RPC (admin: verification.view): account history including the acting admin id.';

-- ---- 6. Status guard: forward-only flow ---------------------------------------------------------------------------
-- Identical to the Phase 02 function except for the one marked block (manual_review -> pending is refused).
create or replace function private.guard_network_account_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.id, new.user_id, new.network_id, new.normalized_identifier,
      new.account_username, new.account_url, new.created_at)
     is distinct from
     (old.id, old.user_id, old.network_id, old.normalized_identifier,
      old.account_username, old.account_url, old.created_at) then
    raise exception 'Network account owner, network, identifier, username and URL are immutable'
      using errcode = 'restrict_violation';
  end if;
  if new.status is distinct from old.status then
    if old.status in ('rejected', 'unlinked') then
      raise exception 'Network account status % is final', old.status using errcode = 'restrict_violation';
    end if;
    if old.status = 'verified' and new.status <> 'unlinked' then
      raise exception 'A verified network account can only be unlinked' using errcode = 'restrict_violation';
    end if;
    -- Phase 05 (only change): no backward step from manual_review to pending.
    if old.status = 'manual_review' and new.status = 'pending' then
      raise exception 'A network account in manual review cannot go back to pending' using errcode = 'restrict_violation';
    end if;
    if new.status = 'verified' and not exists (
         select 1 from public.network_account_evidence e
          where e.user_network_account_id = new.id and e.meets_requirements) then
      raise exception 'verification_evidence_required' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
