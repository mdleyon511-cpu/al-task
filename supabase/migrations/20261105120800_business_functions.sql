-- =============================================================================
-- AL Task - Phase 02 / Migration 8 of 10
-- Atomic business operations and privileged helpers.
--
-- Conventions
--   * Every SECURITY DEFINER function pins `search_path = ''` and fully
--     qualifies every object it touches.
--   * Money only moves through private.apply_wallet_transaction().
--   * User-facing RPCs derive the actor from auth.uid(); they never trust a
--     user id supplied by the caller (except service_role-only functions).
--   * EXECUTE privileges are granted explicitly in migration 9.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guards
-- -----------------------------------------------------------------------------
create or replace function private.require_active_user()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not private.is_account_active(v_uid) then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

create or replace function private.require_admin_permission(p_permission text)
returns uuid
language plpgsql
stable
set search_path = ''
as $
declare
  v_uid uuid := private.require_active_user();
begin
  if not private.has_admin_permission(p_permission) then
    raise exception 'missing_admin_permission:%', p_permission using errcode = '42501';
  end if;
  return v_uid;
end;
$;

create or replace function private.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $
  select exists (
    select 1
    from public.admin_user_roles aur
    join public.admin_roles ar on ar.id = aur.role_id
    join public.profiles p on p.id = aur.user_id
    where aur.user_id = (select auth.uid())
      and p.account_status = 'active'
      and ar.code = 'super_admin'
  );
$;

-- -----------------------------------------------------------------------------
-- Notifications on account restriction (fires for any code path)
-- -----------------------------------------------------------------------------
create or replace function private.notify_account_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.account_status is distinct from old.account_status then
    perform private.create_notification(
      new.id, 'account_restriction',
      case new.account_status when 'active' then 'Your account restriction was lifted'
                              else 'Your account has been restricted' end,
      case new.account_status when 'active' then 'Your account is active again.'
                              else 'Your account status is now "' || new.account_status::text || '". Contact support for details.' end,
      'profile', new.id
    );
  end if;
  return new;
end;
$$;

create trigger profiles_notify_status
  after update of account_status on public.profiles
  for each row execute function private.notify_account_status_change();

-- -----------------------------------------------------------------------------
-- Network account verification: attempt bookkeeping (max 3 automatic attempts)
-- The server (service role) inserts attempts; this trigger enforces the rules.
-- -----------------------------------------------------------------------------
create or replace function private.verification_attempt_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.network_account_verification_requests%rowtype;
begin
  select * into v_req
    from public.network_account_verification_requests r
   where r.id = new.request_id
   for update;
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
  if v_req.expires_at <= now() then
    raise exception 'verification_code_expired' using errcode = 'check_violation';
  end if;
  if v_req.attempts_used >= 3 then
    raise exception 'verification_attempts_exhausted' using errcode = 'check_violation';
  end if;

  new.attempt_number := v_req.attempts_used + 1;
  new.user_id := v_req.user_id;

  if new.result = 'matched' then
    -- A bio-code match alone never verifies an account: trusted evidence (photo, public profile,
    -- required public posts, identity match) must already be recorded for it.
    if not exists (select 1 from public.network_account_evidence e
                    where e.user_network_account_id = v_req.user_network_account_id and e.meets_requirements) then
      raise exception 'verification_evidence_required' using errcode = 'check_violation';
    end if;
    update public.network_account_verification_requests r
       set attempts_used = new.attempt_number, status = 'verified',
           verified_by_method = 'automatic', screenshot_path = new.screenshot_path
     where r.id = v_req.id;
    update public.user_network_accounts a
       set status = 'verified', verified_at = now()
     where a.id = v_req.user_network_account_id;
    perform private.create_notification(v_req.user_id, 'account_verification_result',
      'Account verified', 'Your network account was verified successfully.',
      'user_network_account', v_req.user_network_account_id);
  elsif new.attempt_number >= 3 then
    update public.network_account_verification_requests r
       set attempts_used = 3, status = 'manual_review', screenshot_path = new.screenshot_path
     where r.id = v_req.id;
    update public.user_network_accounts a
       set status = 'manual_review'
     where a.id = v_req.user_network_account_id;
    perform private.create_notification(v_req.user_id, 'account_verification_result',
      'Manual review required',
      'Automatic verification did not succeed after 3 attempts. Our team will review your account manually.',
      'user_network_account', v_req.user_network_account_id);
  else
    update public.network_account_verification_requests r
       set attempts_used = new.attempt_number, screenshot_path = new.screenshot_path
     where r.id = v_req.id;
  end if;
  return new;
end;
$$;

create trigger navat_before_insert
  before insert on public.network_account_verification_attempts
  for each row execute function private.verification_attempt_before_insert();

-- Worker links a network account (conditions must be confirmed).
create or replace function public.submit_network_account(
  p_network_id               uuid,
  p_account_username         text,
  p_account_url              text,
  p_declared_profile_photo   boolean,
  p_declared_profile_public  boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_active_user();
  v_user  text := nullif(btrim(coalesce(p_account_username, '')), '');
  v_url   text := nullif(btrim(coalesce(p_account_url, '')), '');
  v_norm_user text;
  v_norm_url  text;
  v_id    uuid;
  v_constraint text;
begin
  if not (coalesce(p_declared_profile_photo, false) and coalesce(p_declared_profile_public, false)) then
    raise exception 'account_conditions_not_confirmed' using errcode = 'check_violation';
  end if;
  if v_user is null and v_url is null then
    raise exception 'account_identifier_required' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.networks n where n.id = p_network_id and n.is_enabled) then
    raise exception 'network_unavailable' using errcode = 'no_data_found';
  end if;
  v_norm_user := private.normalize_network_identifier(v_user);
  v_norm_url  := private.normalize_network_identifier(v_url);
  if v_norm_user is not null and v_norm_url is not null and v_norm_user <> v_norm_url then
    raise exception 'username_and_url_mismatch' using errcode = 'check_violation';
  end if;

  insert into public.user_network_accounts (
    user_id, network_id, account_username, account_url, normalized_identifier,
    declared_profile_photo, declared_profile_public
  ) values (
    v_uid, p_network_id, v_user, v_url, coalesce(v_norm_url, v_norm_user), true, true
  )
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    -- una_one_live_per_user_network : this worker already holds a live account on the network
    -- una_live_identifier_key       : another account (any user) already holds this identifier
    if v_constraint = 'una_one_live_per_user_network' then
      raise exception 'network_slot_already_used' using errcode = 'unique_violation';
    end if;
    raise exception 'network_account_already_linked' using errcode = 'unique_violation';
end;
$$;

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
  update public.network_account_verification_requests r
     set status = 'cancelled'
   where r.user_network_account_id = v_acc.id and r.status in ('pending', 'manual_review');
  update public.user_network_accounts a set status = 'unlinked', unlinked_at = now() where a.id = v_acc.id;
end;
$$;

create or replace function public.admin_review_verification(p_request_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('verification.review');
  v_req   public.network_account_verification_requests%rowtype;
begin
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
  if v_req.user_id = v_admin then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if v_req.status <> 'manual_review' then
    raise exception 'verification_not_in_manual_review' using errcode = 'check_violation';
  end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'rejection_reason_required' using errcode = 'check_violation';
  end if;
  if p_approve and not exists (select 1 from public.network_account_evidence e
                                where e.user_network_account_id = v_req.user_network_account_id and e.meets_requirements) then
    raise exception 'verification_evidence_required' using errcode = 'check_violation';
  end if;

  update public.network_account_verification_requests r
     set status = case when p_approve then 'verified'::public.verification_request_status else 'rejected'::public.verification_request_status end,
         verified_by_method = case when p_approve then 'manual'::public.verification_method else r.verified_by_method end,
         reviewed_by = v_admin, reviewed_at = now(), review_note = p_note
   where r.id = v_req.id;
  update public.user_network_accounts a
     set status = case when p_approve then 'verified'::public.network_account_status else 'rejected'::public.network_account_status end,
         verified_at = case when p_approve then now() else a.verified_at end
   where a.id = v_req.user_network_account_id;
  perform private.create_notification(v_req.user_id, 'account_verification_result',
    case when p_approve then 'Account verified' else 'Account verification rejected' end,
    case when p_approve then 'Our team verified your network account.'
         else 'Our team could not verify your network account. ' || coalesce(p_note, '') end,
    'user_network_account', v_req.user_network_account_id);
  perform private.log_admin_activity(
    case when p_approve then 'approve_network_account_verification' else 'reject_network_account_verification' end,
    'network_account_verification_requests', v_req.id::text,
    jsonb_build_object('status', v_req.status), jsonb_build_object('approved', p_approve, 'note', p_note));
end;
$$;

-- Records the evidence a verification decision rests on. Callable ONLY by the trusted server
-- (service_role) or an Admin with verification.review; workers have no path to it. The caller
-- supplies observations; identity match, required post count and owner are derived by the
-- table trigger. Does NOT verify the account by itself.
create or replace function public.record_network_account_evidence(
  p_account_id               uuid,
  p_profile_photo_present    boolean,
  p_profile_is_public        boolean,
  p_public_post_count        integer,
  p_observed_identifier      text,
  p_screenshot_path          text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_owner  uuid;
  v_source public.verification_method;
  v_id     uuid;
begin
  -- Authorize the trusted writer before resolving the target account id.
  -- This prevents unauthorized callers from probing another account's state.
  if v_uid is null then
    if (select auth.role()) is distinct from 'service_role' then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    v_source := 'automatic';
  else
    perform private.require_admin_permission('verification.review');
    v_source := 'manual';
  end if;

  -- service_role bypasses RLS, so target ownership/account state must be checked
  -- explicitly before any automatic or manual evidence write.
  select a.user_id into v_owner
  from public.user_network_accounts a
  where a.id = p_account_id;

  if not found then
    raise exception 'network_account_not_found' using errcode = 'no_data_found';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = v_owner and p.account_status = 'active'
  ) then
    raise exception 'account_not_active' using errcode = '42501';
  end if;

  if v_uid is not null and v_owner = v_uid then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if p_profile_photo_present is null or p_profile_is_public is null
     or p_public_post_count is null or p_public_post_count < 0
     or coalesce(btrim(p_observed_identifier), '') = '' then
    raise exception 'invalid_evidence' using errcode = 'check_violation';
  end if;

  insert into public.network_account_evidence (
    user_network_account_id, user_id, recorded_by, source, profile_photo_present, profile_is_public,
    public_post_count, observed_identifier, identity_matches, required_public_posts, evidence_screenshot_path
  ) values (
    p_account_id, v_uid, v_uid, v_source, p_profile_photo_present, p_profile_is_public,
    p_public_post_count, btrim(p_observed_identifier), false, 0, nullif(btrim(coalesce(p_screenshot_path, '')), '')
  )
  returning id into v_id;     -- user_id / identity_matches / required_public_posts are overwritten by the trigger

  if v_uid is not null then
    perform private.log_admin_activity('record_network_account_evidence', 'network_account_evidence', v_id::text,
      null, jsonb_build_object('account_id', p_account_id, 'public_post_count', p_public_post_count));
  end if;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Instruction templates: "editing" = a new immutable revision becomes current.
-- -----------------------------------------------------------------------------
create or replace function public.admin_save_instruction_template(
  p_service_id    uuid,
  p_title         text,
  p_instructions  text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin   uuid := private.require_admin_permission('services.manage');
  v_title   text := btrim(coalesce(p_title, ''));
  v_text    text := btrim(coalesce(p_instructions, ''));
  v_current public.service_instruction_templates%rowtype;
  v_id      uuid;
begin
  if v_title = '' or v_text = '' then
    raise exception 'template_title_and_instructions_required' using errcode = 'check_violation';
  end if;
  -- Serialise all revisions of one service on the service row.
  perform 1 from public.services s where s.id = p_service_id for no key update;
  if not found then
    raise exception 'service_not_found' using errcode = 'no_data_found';
  end if;

  select * into v_current from public.service_instruction_templates t
   where t.service_id = p_service_id and t.is_active;
  if found and v_current.title = v_title and v_current.instructions = v_text then
    return v_current.id;          -- nothing changed: no new revision
  end if;

  update public.service_instruction_templates t set is_active = false
   where t.service_id = p_service_id and t.is_active;

  insert into public.service_instruction_templates (service_id, title, instructions, is_active, created_by)
  values (p_service_id, v_title, v_text, true, v_admin)
  returning id into v_id;

  -- Audit: the generic audit trigger on service_instruction_templates already records
  -- the retired and the new revision against this admin, so no extra entry is written.
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Campaign lifecycle
-- -----------------------------------------------------------------------------

-- Internal: close an ACTIVE campaign (caller holds the row lock). Never refunds.
create or replace function private.close_campaign(p_campaign_id uuid, p_status public.campaign_status, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.campaigns%rowtype;
begin
  if p_status not in ('cancelled', 'removed_multiple_reports') then
    raise exception 'invalid_close_status' using errcode = 'check_violation';
  end if;
  select * into v_c from public.campaigns c where c.id = p_campaign_id for update;
  if not found then
    raise exception 'campaign_not_found' using errcode = 'no_data_found';
  end if;
  if v_c.status <> 'active' then
    raise exception 'campaign_not_active' using errcode = 'check_violation';
  end if;

  update public.campaigns c
     set status = p_status,
         cancelled_at = case when p_status = 'cancelled' then now() else c.cancelled_at end,
         removed_at   = case when p_status = 'removed_multiple_reports' then now() else c.removed_at end,
         unspent_amount_at_close = (c.quantity_total - c.submitted_count) * c.advertiser_price_snapshot / 1000
   where c.id = v_c.id;

  update public.task_reservations r
     set status = 'cancelled', released_at = now(), release_reason = p_reason
   where r.campaign_id = v_c.id and r.status = 'active';
  -- NOTE: deliberately no wallet movement. Closed-campaign funds are not refunded.
end;
$$;

create or replace function public.launch_campaign(
  p_service_id    uuid,
  p_target_url    text,
  p_quantity      integer,
  p_country_code  text default null,
  p_city          text default null,
  p_gender        public.gender_type default null,
  p_request_id    uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := private.require_active_user();
  v_service  public.services%rowtype;
  v_template public.service_instruction_templates%rowtype;
  v_existing uuid;
  v_budget   numeric(20,8);
  v_tx       uuid;
  v_country  text := nullif(upper(btrim(coalesce(p_country_code, ''))), '');
  v_city     text := nullif(btrim(coalesce(p_city, '')), '');
begin
  -- Idempotent replay of the same request returns the same campaign.
  select c.id into v_existing from public.campaigns c where c.id = p_request_id and c.advertiser_id = v_uid;
  if found then
    return v_existing;
  end if;
  if exists (select 1 from public.campaigns c where c.id = p_request_id) then
    raise exception 'request_id_conflict' using errcode = 'unique_violation';
  end if;

  if p_quantity is null or p_quantity < 1 or p_quantity > 10000 then
    raise exception 'invalid_quantity' using errcode = 'check_violation';
  end if;

  select s.* into v_service
    from public.services s
    join public.networks n on n.id = s.network_id
   where s.id = p_service_id and s.is_enabled and n.is_enabled;
  if not found then
    raise exception 'service_unavailable' using errcode = 'no_data_found';
  end if;

  select t.* into v_template
    from public.service_instruction_templates t
   where t.service_id = v_service.id and t.is_active;
  if not found then
    raise exception 'instruction_template_missing' using errcode = 'no_data_found';
  end if;

  v_budget := p_quantity * v_service.advertiser_price_per_1000 / 1000;

  -- The ENTIRE cost is charged at launch (fails atomically on insufficient funds).
  v_tx := private.apply_wallet_transaction(
    v_uid, 'campaign_charge', -v_budget, 0,
    'campaign_charge:' || p_request_id::text, 'campaign', p_request_id,
    'Campaign launch charge', v_uid
  );

  insert into public.campaigns (
    id, advertiser_id, service_id, instruction_template_id, instructions_version,
    campaign_type, review_mode, target_url, quantity_total, budget_total,
    advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot,
    instructions_snapshot, charge_transaction_id
  ) values (
    p_request_id, v_uid, v_service.id, v_template.id, v_template.version,
    'regular', 'automatic', btrim(p_target_url), p_quantity, v_budget,   -- regular campaigns are ALWAYS automatic review
    v_service.advertiser_price_per_1000, v_service.worker_reward_per_1000, v_service.platform_commission_per_1000,
    v_template.instructions, v_tx
  );

  if v_country is not null or v_city is not null or p_gender is not null then
    insert into public.campaign_targeting (campaign_id, country_code, city, gender)
    values (p_request_id, v_country, v_city, p_gender);
  end if;

  return p_request_id;
end;
$$;

-- Advertiser cancels own campaign. No refund. Active reservations are cancelled.
create or replace function public.cancel_campaign(p_campaign_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  perform 1 from public.campaigns c where c.id = p_campaign_id and c.advertiser_id = v_uid for update;
  if not found then
    raise exception 'campaign_not_found' using errcode = 'no_data_found';
  end if;
  perform private.close_campaign(p_campaign_id, 'cancelled', 'campaign_cancelled');
end;
$$;

create or replace function public.admin_cancel_campaign(p_campaign_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('campaigns.manage');
begin
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'reason_required' using errcode = 'check_violation';
  end if;
  perform private.close_campaign(p_campaign_id, 'cancelled', 'campaign_cancelled');
  perform private.log_admin_activity('cancel_campaign', 'campaigns', p_campaign_id::text, null,
    jsonb_build_object('reason', p_reason));
end;
$$;

-- -----------------------------------------------------------------------------
-- Worker task flow
-- -----------------------------------------------------------------------------
create or replace function public.get_available_tasks(p_limit integer default 50, p_offset integer default 0)
returns table (
  campaign_id         uuid,
  campaign_code       text,
  campaign_type       public.campaign_type,
  review_mode         public.review_mode,
  network_id          uuid,          -- EFFECTIVE network = coalesce(pro_campaign_details.network_id, services.network_id); NULL only for a general Pro campaign (no explicit network AND no service)
  network_name        text,
  network_slug        text,
  service_name        text,
  reward_per_task     numeric,
  remaining_slots     integer,       -- quantity - submitted - unexpired active reservations
  launched_at         timestamptz,
  matches_targeting   boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
begin
  return query
  select c.id, c.campaign_code, c.campaign_type, c.review_mode,
         n.id, n.name, n.slug, s.service_name,
         (c.worker_reward_snapshot / 1000)::numeric,
         greatest(c.quantity_total - c.submitted_count - private.campaign_held_slots(c.id), 0),
         c.launched_at,
         coalesce(
           ct.campaign_id is not null
           and (ct.country_code is null or ct.country_code = p.country_code)
           and (ct.city is null or lower(ct.city) = lower(p.city))
           and (ct.gender is null or ct.gender = p.gender),
           false)
    from public.campaigns c
    join public.profiles p on p.id = v_uid
    left join public.services s on s.id = c.service_id
    left join public.pro_campaign_details pcd on pcd.campaign_id = c.id
    left join public.networks n on n.id = coalesce(pcd.network_id, s.network_id)
    left join public.campaign_targeting ct on ct.campaign_id = c.id
   where c.status = 'active'
     and c.advertiser_id <> v_uid
     -- capacity: slots held by unexpired active reservations are NOT offered
     and (c.quantity_total - c.submitted_count - private.campaign_held_slots(c.id)) > 0
     and (c.service_id is null or s.is_enabled)
     -- campaigns with an effective network (regular; Pro with an explicit network; Pro that inherits its
     -- service's network) need an enabled network and a verified account of the worker;
     -- only a general Pro campaign (no explicit network, no service) has no network (n is null)
     and (n.id is null or (n.is_enabled
          and exists (select 1 from public.user_network_accounts a
                       where a.user_id = v_uid and a.network_id = n.id and a.status = 'verified')))
     -- the worker's own live reservation is shown under My Tasks, not here
     and not exists (select 1 from public.task_reservations r
                      where r.campaign_id = c.id and r.worker_id = v_uid
                        and r.status = 'active' and r.expires_at > now())
     and not exists (select 1 from public.task_issue_reports r where r.campaign_id = c.id and r.reporter_id = v_uid)
     and not exists (select 1 from public.task_submissions x where x.campaign_id = c.id and x.worker_id = v_uid)
   order by 12 desc, 11 asc
   limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Reserve one slot for 30 minutes.
-- LOCK ORDER (identical in reserve_task, submit_task, close_campaign, report_task_issue):
--     campaigns (ascending id)  ->  task_reservations
-- Everything that changes how many slots are free first takes the campaign row lock,
-- so two sessions racing for the last slot are serialised on that row.
create or replace function public.reserve_task(p_campaign_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := private.require_active_user();
  v_stale_cid  uuid;
  v_lock_ids   uuid[];
  v_c          public.campaigns%rowtype;
  v_network    uuid;
  v_svc_ok     boolean;
  v_id         uuid;
begin
  -- 1. Which campaigns must be locked? The target, plus the campaign of this worker's
  --    own stale (expired but not yet swept) reservation, if any. Lock in id order.
  select r.campaign_id into v_stale_cid
    from public.task_reservations r
   where r.worker_id = v_uid and r.status = 'active' and r.expires_at <= now()
   limit 1;
  v_lock_ids := array(
    select distinct x from unnest(array[p_campaign_id, v_stale_cid]) as x where x is not null order by x);
  perform 1 from public.campaigns c where c.id = any (v_lock_ids) order by c.id for update;

  -- 2. Free this worker's own stale reservation so they are never stuck "In Progress".
  update public.task_reservations r
     set status = 'expired', released_at = now(), release_reason = 'expired'
   where r.worker_id = v_uid and r.status = 'active' and r.expires_at <= now();

  -- 3. Validate the (now locked) campaign.
  select * into v_c from public.campaigns c where c.id = p_campaign_id;
  if not found or v_c.status <> 'active' then
    raise exception 'campaign_not_available' using errcode = 'check_violation';
  end if;
  if v_c.advertiser_id = v_uid then
    raise exception 'cannot_work_own_campaign' using errcode = '42501';
  end if;
  if exists (select 1 from public.task_issue_reports r where r.campaign_id = v_c.id and r.reporter_id = v_uid) then
    raise exception 'campaign_not_available' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.task_submissions x where x.campaign_id = v_c.id and x.worker_id = v_uid) then
    raise exception 'already_submitted' using errcode = 'unique_violation';
  end if;

  -- 4. Service / network availability and the worker's verified account. The EFFECTIVE network is
  --    coalesce(pro_campaign_details.network_id, services.network_id): an explicit Pro network wins,
  --    a Pro campaign without one inherits its service's network, and only a Pro campaign with neither
  --    has no network (no verified account needed).
  select (s.id is null or s.is_enabled), coalesce(pcd.network_id, s.network_id)
    into v_svc_ok, v_network
    from public.campaigns c
    left join public.services s on s.id = c.service_id
    left join public.pro_campaign_details pcd on pcd.campaign_id = c.id
   where c.id = v_c.id;
  if not v_svc_ok then
    raise exception 'campaign_not_available' using errcode = 'check_violation';
  end if;
  if v_network is not null then
    if not exists (select 1 from public.networks n where n.id = v_network and n.is_enabled) then
      raise exception 'campaign_not_available' using errcode = 'check_violation';
    end if;
    if not exists (select 1 from public.user_network_accounts a
                    where a.user_id = v_uid and a.network_id = v_network and a.status = 'verified') then
      raise exception 'verified_network_account_required' using errcode = '42501';
    end if;
  end if;

  -- 5. One active reservation per worker (the partial unique index is the final guard).
  if exists (select 1 from public.task_reservations r where r.worker_id = v_uid and r.status = 'active') then
    raise exception 'active_reservation_exists' using errcode = 'unique_violation';
  end if;

  -- 6. Capacity: submitted tasks + unexpired active reservations must leave a free slot.
  if v_c.submitted_count + private.campaign_held_slots(v_c.id) >= v_c.quantity_total then
    raise exception 'campaign_capacity_exhausted' using errcode = 'check_violation';
  end if;

  insert into public.task_reservations (campaign_id, worker_id)
  values (v_c.id, v_uid)
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'active_reservation_exists' using errcode = 'unique_violation';
end;
$$;

-- Submit proof. A slot is consumed ONLY here. The screenshot path is mandatory;
-- the note is optional. Lock order: campaign -> reservation (same as reserve_task).
create or replace function public.submit_task(
  p_reservation_id         uuid,
  p_proof_screenshot_path  text,
  p_proof_note             text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_active_user();
  v_path  text := nullif(btrim(coalesce(p_proof_screenshot_path, '')), '');
  v_note  text := nullif(btrim(coalesce(p_proof_note, '')), '');
  v_cid   uuid;
  v_c     public.campaigns%rowtype;
  v_r     public.task_reservations%rowtype;
  v_id    uuid;
  v_new_count integer;
  v_constraint text;
begin
  if v_path is null then
    raise exception 'proof_screenshot_required' using errcode = 'check_violation';
  end if;

  -- Bind the proof object to this authenticated Worker and this exact reservation.
  -- A direct Data API RPC caller must not be able to register an arbitrary or
  -- another user's Storage path even when the UI/server action is bypassed.
  if split_part(v_path, '/', 1) <> v_uid::text
     or split_part(v_path, '/', 2) <> p_reservation_id::text
     or v_path !~ (
       '^' || v_uid::text || '/' || p_reservation_id::text ||
       '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](png|jpg|webp)
  select r.campaign_id into v_cid
    from public.task_reservations r
   where r.id = p_reservation_id and r.worker_id = v_uid;
  if not found then
    raise exception 'reservation_not_found' using errcode = 'no_data_found';
  end if;

  select * into v_c from public.campaigns c where c.id = v_cid for update;
  select * into v_r from public.task_reservations r where r.id = p_reservation_id for update;

  if v_r.status <> 'active' then
    raise exception 'reservation_not_active' using errcode = 'check_violation';
  end if;
  if v_r.expires_at <= now() then
    raise exception 'reservation_expired' using errcode = 'check_violation';
  end if;
  if v_c.status <> 'active' then
    raise exception 'campaign_not_active' using errcode = 'check_violation';
  end if;
  if v_c.submitted_count >= v_c.quantity_total then
    raise exception 'campaign_full' using errcode = 'check_violation';
  end if;

  -- Initial status follows the campaign type (regular -> in_queue, pro -> pending).
  -- private.guard_submission_review_mode re-checks this on every insert.
  insert into public.task_submissions (
    campaign_id, worker_id, reservation_id, proof_screenshot_path, proof_note, status, reward_amount
  ) values (
    v_c.id, v_uid, v_r.id, v_path, v_note,
    case v_c.campaign_type when 'pro' then 'pending'::public.submission_status
                           else 'in_queue'::public.submission_status end,
    v_c.worker_reward_snapshot / 1000
  )
  returning id into v_id;

  update public.task_reservations r
     set status = 'completed', released_at = now(), release_reason = 'submitted'
   where r.id = v_r.id;

  v_new_count := v_c.submitted_count + 1;
  update public.campaigns c
     set submitted_count = v_new_count,
         status = case when v_new_count >= c.quantity_total then 'completed'::public.campaign_status else c.status end,
         completed_at = case when v_new_count >= c.quantity_total then now() else c.completed_at end
   where c.id = v_c.id;

  -- Campaign reached its quantity: nothing may stay "In Progress" on it.
  if v_new_count >= v_c.quantity_total then
    update public.task_reservations r
       set status = 'cancelled', released_at = now(), release_reason = 'campaign_completed'
     where r.campaign_id = v_c.id and r.status = 'active';
  end if;

  return v_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'ts_screenshot_path_key' then
      raise exception 'proof_screenshot_already_used' using errcode = 'unique_violation';
    end if;
    raise exception 'already_submitted' using errcode = 'unique_violation';
end;
$$;
     ) then
    raise exception 'proof_screenshot_path_invalid' using errcode = 'check_violation';
  end if;

  -- Find the campaign without locking, then lock in the global order.
  select r.campaign_id into v_cid
    from public.task_reservations r
   where r.id = p_reservation_id and r.worker_id = v_uid;
  if not found then
    raise exception 'reservation_not_found' using errcode = 'no_data_found';
  end if;

  select * into v_c from public.campaigns c where c.id = v_cid for update;
  select * into v_r from public.task_reservations r where r.id = p_reservation_id for update;

  if v_r.status <> 'active' then
    raise exception 'reservation_not_active' using errcode = 'check_violation';
  end if;
  if v_r.expires_at <= now() then
    raise exception 'reservation_expired' using errcode = 'check_violation';
  end if;
  if v_c.status <> 'active' then
    raise exception 'campaign_not_active' using errcode = 'check_violation';
  end if;
  if v_c.submitted_count >= v_c.quantity_total then
    raise exception 'campaign_full' using errcode = 'check_violation';
  end if;

  -- Initial status follows the campaign type (regular -> in_queue, pro -> pending).
  -- private.guard_submission_review_mode re-checks this on every insert.
  insert into public.task_submissions (
    campaign_id, worker_id, reservation_id, proof_screenshot_path, proof_note, status, reward_amount
  ) values (
    v_c.id, v_uid, v_r.id, v_path, v_note,
    case v_c.campaign_type when 'pro' then 'pending'::public.submission_status
                           else 'in_queue'::public.submission_status end,
    v_c.worker_reward_snapshot / 1000
  )
  returning id into v_id;

  update public.task_reservations r
     set status = 'completed', released_at = now(), release_reason = 'submitted'
   where r.id = v_r.id;

  v_new_count := v_c.submitted_count + 1;
  update public.campaigns c
     set submitted_count = v_new_count,
         status = case when v_new_count >= c.quantity_total then 'completed'::public.campaign_status else c.status end,
         completed_at = case when v_new_count >= c.quantity_total then now() else c.completed_at end
   where c.id = v_c.id;

  -- Campaign reached its quantity: nothing may stay "In Progress" on it.
  if v_new_count >= v_c.quantity_total then
    update public.task_reservations r
       set status = 'cancelled', released_at = now(), release_reason = 'campaign_completed'
     where r.campaign_id = v_c.id and r.status = 'active';
  end if;

  return v_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'ts_screenshot_path_key' then
      raise exception 'proof_screenshot_already_used' using errcode = 'unique_violation';
    end if;
    raise exception 'already_submitted' using errcode = 'unique_violation';
end;
$$;

create or replace function public.report_task_issue(
  p_campaign_id uuid,
  p_category    public.task_issue_category,
  p_details     text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := private.require_active_user();
  v_c     public.campaigns%rowtype;
  v_id    uuid;
  v_count integer;
begin
  select * into v_c from public.campaigns c where c.id = p_campaign_id for update;
  if not found then
    raise exception 'campaign_not_found' using errcode = 'no_data_found';
  end if;
  if v_c.advertiser_id = v_uid then
    raise exception 'cannot_report_own_campaign' using errcode = '42501';
  end if;
  if v_c.status <> 'active' then
    raise exception 'campaign_not_active' using errcode = 'check_violation';
  end if;

  begin
    insert into public.task_issue_reports (reporter_id, campaign_id, category, details)
    values (v_uid, v_c.id, p_category, nullif(btrim(coalesce(p_details, '')), ''))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'already_reported' using errcode = 'unique_violation';
  end;

  -- Release ONLY this worker's reservation so they can pick another task.
  update public.task_reservations r
     set status = 'released', released_at = now(), release_reason = 'worker_report'
   where r.campaign_id = v_c.id and r.worker_id = v_uid and r.status = 'active';

  select count(*) into v_count from public.task_issue_reports r where r.campaign_id = v_c.id;
  if v_count >= 10 then
    perform private.close_campaign(v_c.id, 'removed_multiple_reports', 'campaign_removed');
  end if;
  return v_id;
end;
$$;

-- Sweeps expired reservations (to be scheduled by the server in a later phase).
-- Capacity never depends on this sweep (expired rows are ignored by
-- private.campaign_held_slots); it only keeps statuses tidy. Rows are locked in id
-- order with SKIP LOCKED so concurrent sweeps / submissions cannot deadlock.
create or replace function public.release_expired_reservations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  -- Defense in depth: besides the EXECUTE grant (service_role only), refuse any caller whose JWT role
  -- is not service_role, so an accidental later GRANT cannot expose this trusted function.
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  with doomed as (
    select r.id
      from public.task_reservations r
     where r.status = 'active' and r.expires_at <= now()
     order by r.id
       for update skip locked
  ), u as (
    update public.task_reservations r
       set status = 'expired', released_at = now(), release_reason = 'expired'
      from doomed d
     where r.id = d.id
    returning 1
  )
  select count(*) into v_count from u;
  return v_count;
end;
$$;

-- Worker "My Tasks" with the five user-visible statuses.
create or replace function public.get_my_tasks()
returns table (
  item_id        uuid,
  campaign_id    uuid,
  campaign_code  text,
  network_name   text,
  service_name   text,
  target_url     text,
  instructions   text,
  reward_amount  numeric,
  task_status    text,        -- in_progress | in_queue | pending | paid | rejected
  started_at     timestamptz,
  expires_at     timestamptz,
  submitted_at   timestamptz
)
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
  select r.id, c.id, c.campaign_code, n.name, s.service_name, c.target_url, c.instructions_snapshot,
         (c.worker_reward_snapshot / 1000)::numeric, 'in_progress'::text,
         r.reserved_at, r.expires_at, null::timestamptz
    from public.task_reservations r
    join public.campaigns c on c.id = r.campaign_id
    left join public.services s on s.id = c.service_id
    left join public.pro_campaign_details pcd on pcd.campaign_id = c.id
    left join public.networks n on n.id = coalesce(pcd.network_id, s.network_id)
   where r.worker_id = v_uid and r.status = 'active' and r.expires_at > now()
  union all
  select x.id, c.id, c.campaign_code, n.name, s.service_name, c.target_url, c.instructions_snapshot,
         x.reward_amount, x.status::text, x.submitted_at, null::timestamptz, x.submitted_at
    from public.task_submissions x
    join public.campaigns c on c.id = x.campaign_id
    left join public.services s on s.id = c.service_id
    left join public.pro_campaign_details pcd on pcd.campaign_id = c.id
    left join public.networks n on n.id = coalesce(pcd.network_id, s.network_id)
   where x.worker_id = v_uid
  order by 10 desc;
end;
$$;

-- -----------------------------------------------------------------------------
-- Reviews: payment happens in the SAME transaction as the Paid status.
-- -----------------------------------------------------------------------------
create or replace function private.award_achievements(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tasks  bigint;
  v_earned numeric;
begin
  select count(*) into v_tasks from public.task_submissions s where s.worker_id = p_user_id and s.status = 'paid';
  select w.total_earned into v_earned from public.wallets w where w.user_id = p_user_id;
  insert into public.user_achievements (user_id, achievement_id)
  select p_user_id, d.id
    from public.achievement_definitions d
   where d.is_active
     and ((d.achievement_type = 'tasks_completed' and v_tasks >= d.threshold)
       or (d.achievement_type = 'earnings' and coalesce(v_earned, 0) >= d.threshold))
  on conflict (user_id, achievement_id) do nothing;
end;
$$;

create or replace function private.finalize_submission(
  p_submission_id  uuid,
  p_expected       public.submission_status,
  p_approve        boolean,
  p_review_type    public.review_type,
  p_reviewer       uuid,
  p_reason         text,
  p_details        jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s  public.task_submissions%rowtype;
  v_tx uuid;
begin
  select * into v_s from public.task_submissions s where s.id = p_submission_id for update;
  if not found then
    raise exception 'submission_not_found' using errcode = 'no_data_found';
  end if;
  if v_s.status <> p_expected then
    raise exception 'submission_not_reviewable' using errcode = 'check_violation';
  end if;
  if p_reviewer is not null and p_reviewer = v_s.worker_id then
    raise exception 'cannot_review_own_submission' using errcode = '42501';
  end if;
  if not p_approve and coalesce(btrim(p_reason), '') = '' then
    raise exception 'rejection_reason_required' using errcode = 'check_violation';
  end if;

  if p_approve then
    v_tx := private.apply_wallet_transaction(
      v_s.worker_id, 'worker_reward_credit', v_s.reward_amount, 0,
      'submission_reward:' || v_s.id::text, 'task_submission', v_s.id,
      'Task reward', p_reviewer
    );
    update public.task_submissions s
       set status = 'paid', reward_transaction_id = v_tx, reviewed_at = now()
     where s.id = v_s.id;
    perform private.create_notification(v_s.worker_id, 'task_approved', 'Task approved',
      'Your task was approved and the reward was added to your wallet.', 'task_submission', v_s.id);
    perform private.award_achievements(v_s.worker_id);
  else
    update public.task_submissions s
       set status = 'rejected', rejection_reason = p_reason, reviewed_at = now()
     where s.id = v_s.id;
    perform private.create_notification(v_s.worker_id, 'task_rejected', 'Task rejected',
      'Your task was rejected. ' || p_reason, 'task_submission', v_s.id);
  end if;

  insert into public.task_reviews (submission_id, review_type, decision, reviewer_id, reason, details)
  values (v_s.id, p_review_type, case when p_approve then 'approved'::public.review_decision else 'rejected'::public.review_decision end,
          p_reviewer, p_reason, coalesce(p_details, '{}'::jsonb));
end;
$$;

-- Automatic review result (service role only; OCR/automation arrives later).
create or replace function public.complete_automatic_review(
  p_submission_id uuid,
  p_approve       boolean,
  p_reason        text default null,
  p_details       jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Defense in depth: besides the EXECUTE grant (service_role only), refuse any caller whose JWT role
  -- is not service_role, so an accidental later GRANT cannot expose this trusted function.
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  perform private.finalize_submission(p_submission_id, 'in_queue', p_approve, 'automatic', null, p_reason, p_details);
end;
$$;

-- Manual (Pro) review by an authorised admin.
create or replace function public.admin_review_submission(p_submission_id uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('task_reviews.review');
begin
  perform private.finalize_submission(p_submission_id, 'pending', p_approve, 'manual', v_admin, p_reason, '{}'::jsonb);
  perform private.log_admin_activity(
    case when p_approve then 'approve_task_submission' else 'reject_task_submission' end,
    'task_submissions', p_submission_id::text, null, jsonb_build_object('reason', p_reason));
end;
$$;

-- -----------------------------------------------------------------------------
-- Deposits
-- -----------------------------------------------------------------------------
create or replace function public.create_deposit_request(
  p_payment_method_id  uuid,
  p_amount_usd         numeric,
  p_tx_hash            text,
  p_quote_id           uuid default null,
  p_screenshot_path    text default null,
  p_note               text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := private.require_active_user();
  v_pm     public.payment_methods%rowtype;
  v_quote  public.exchange_rate_quotes%rowtype;
  v_id     uuid;
begin
  select * into v_pm from public.payment_methods m where m.id = p_payment_method_id and m.is_enabled;
  if not found then
    raise exception 'payment_method_unavailable' using errcode = 'no_data_found';
  end if;
  if p_amount_usd is null or p_amount_usd < v_pm.min_amount or p_amount_usd > v_pm.max_amount
     or p_amount_usd < 5 or p_amount_usd > 500 or scale(p_amount_usd) > 2 then
    raise exception 'invalid_deposit_amount' using errcode = 'check_violation';
  end if;

  if v_pm.asset = 'TRX' then
    -- TRX requires a valid, unexpired, matching rate lock.
    select * into v_quote from public.exchange_rate_quotes q
     where q.id = p_quote_id and q.user_id = v_uid and q.payment_method_id = v_pm.id;
    if not found then
      raise exception 'quote_required' using errcode = 'check_violation';
    end if;
    if v_quote.expires_at <= now() then
      raise exception 'quote_expired' using errcode = 'check_violation';
    end if;
    if v_quote.usd_amount <> p_amount_usd then
      raise exception 'quote_amount_mismatch' using errcode = 'check_violation';
    end if;
  elsif p_quote_id is not null then
    raise exception 'quote_not_applicable' using errcode = 'check_violation';
  end if;

  insert into public.deposit_requests (user_id, payment_method_id, quote_id, amount_usd, tx_hash, screenshot_path, note)
  values (v_uid, v_pm.id, p_quote_id, p_amount_usd, btrim(p_tx_hash),
          nullif(btrim(coalesce(p_screenshot_path, '')), ''), nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'duplicate_deposit_request' using errcode = 'unique_violation';
end;
$$;

create or replace function public.admin_review_deposit(p_request_id uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('deposits.review');
  v_r     public.deposit_requests%rowtype;
  v_tx    uuid;
begin
  select * into v_r from public.deposit_requests d where d.id = p_request_id for update;
  if not found then
    raise exception 'deposit_request_not_found' using errcode = 'no_data_found';
  end if;
  if v_r.user_id = v_admin then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if v_r.status <> 'pending' then
    raise exception 'deposit_request_not_pending' using errcode = 'check_violation';
  end if;

  if p_approve then
    v_tx := private.apply_wallet_transaction(
      v_r.user_id, 'deposit_credit', v_r.amount_usd, 0,
      'deposit_credit:' || v_r.id::text, 'deposit_request', v_r.id, 'Add Funds (' || v_r.request_code || ')', v_admin
    );
    update public.deposit_requests d
       set status = 'approved', reviewed_by = v_admin, reviewed_at = now(), credit_transaction_id = v_tx
     where d.id = v_r.id;
    perform private.create_notification(v_r.user_id, 'add_funds_status', 'Funds added',
      'Your deposit ' || v_r.request_code || ' was approved and added to your wallet.', 'deposit_request', v_r.id);
  else
    if coalesce(btrim(p_reason), '') = '' then
      raise exception 'rejection_reason_required' using errcode = 'check_violation';
    end if;
    update public.deposit_requests d
       set status = 'rejected', reviewed_by = v_admin, reviewed_at = now(), rejection_reason = p_reason
     where d.id = v_r.id;
    perform private.create_notification(v_r.user_id, 'add_funds_status', 'Deposit rejected',
      'Your deposit ' || v_r.request_code || ' was rejected. ' || p_reason, 'deposit_request', v_r.id);
  end if;

  perform private.log_admin_activity(
    case when p_approve then 'approve_deposit' else 'reject_deposit' end,
    'deposit_requests', v_r.id::text, jsonb_build_object('status', v_r.status),
    jsonb_build_object('approved', p_approve, 'amount_usd', v_r.amount_usd, 'reason', p_reason));
end;
$$;

-- -----------------------------------------------------------------------------
-- Withdrawals
-- -----------------------------------------------------------------------------
create or replace function public.request_withdrawal(
  p_payment_method_id    uuid,
  p_amount_gross         numeric,
  p_destination_address  text,
  p_request_id           uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := private.require_active_user();
  v_pm   public.payment_methods%rowtype;
  v_net  numeric(14,4);
  v_tx   uuid;
  v_existing uuid;
begin
  select w.id into v_existing from public.withdrawal_requests w where w.id = p_request_id and w.user_id = v_uid;
  if found then
    return v_existing;
  end if;
  if exists (select 1 from public.withdrawal_requests w where w.id = p_request_id) then
    raise exception 'request_id_conflict' using errcode = 'unique_violation';
  end if;

  select * into v_pm from public.payment_methods m where m.id = p_payment_method_id and m.withdrawal_enabled;
  if not found then
    raise exception 'withdrawal_method_unavailable' using errcode = 'no_data_found';
  end if;
  if p_amount_gross is null or p_amount_gross <= 0 or scale(p_amount_gross) > 2 then
    raise exception 'invalid_withdrawal_amount' using errcode = 'check_violation';
  end if;
  -- The minimum applies to the requested (gross) amount, BEFORE the network fee.
  if p_amount_gross < v_pm.withdrawal_min_gross then
    raise exception 'below_minimum_withdrawal' using errcode = 'check_violation';
  end if;
  v_net := p_amount_gross - v_pm.withdrawal_network_fee;
  if v_net <= 0 then
    raise exception 'amount_does_not_cover_network_fee' using errcode = 'check_violation';
  end if;

  -- Hold the gross amount: available -> reserved.
  v_tx := private.apply_wallet_transaction(
    v_uid, 'withdrawal_hold', -p_amount_gross, p_amount_gross,
    'withdrawal_hold:' || p_request_id::text, 'withdrawal_request', p_request_id,
    'Withdrawal request', v_uid
  );

  insert into public.withdrawal_requests (
    id, user_id, payment_method_id, destination_address, amount_gross, network_fee, net_amount, hold_transaction_id
  ) values (
    p_request_id, v_uid, v_pm.id, btrim(p_destination_address), p_amount_gross, v_pm.withdrawal_network_fee, v_net, v_tx
  );
  return p_request_id;
end;
$$;

create or replace function public.admin_complete_withdrawal(p_request_id uuid, p_tx_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('withdrawals.process');
  v_r     public.withdrawal_requests%rowtype;
  v_tx    uuid;
begin
  select * into v_r from public.withdrawal_requests w where w.id = p_request_id for update;
  if not found then
    raise exception 'withdrawal_request_not_found' using errcode = 'no_data_found';
  end if;
  if v_r.user_id = v_admin then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if v_r.status <> 'pending' then
    raise exception 'withdrawal_request_not_pending' using errcode = 'check_violation';
  end if;
  if char_length(coalesce(btrim(p_tx_hash), '')) < 8 then
    raise exception 'transaction_hash_required' using errcode = 'check_violation';
  end if;

  v_tx := private.apply_wallet_transaction(
    v_r.user_id, 'withdrawal_payout', 0, -v_r.amount_gross,
    'withdrawal_payout:' || v_r.id::text, 'withdrawal_request', v_r.id,
    'Withdrawal paid (' || v_r.request_code || ')', v_admin
  );
  update public.withdrawal_requests w
     set status = 'completed', tx_hash = btrim(p_tx_hash), settlement_transaction_id = v_tx,
         reviewed_by = v_admin, reviewed_at = now()
   where w.id = v_r.id;
  perform private.create_notification(v_r.user_id, 'withdrawal_status', 'Withdrawal completed',
    'Your withdrawal ' || v_r.request_code || ' was sent.', 'withdrawal_request', v_r.id);
  perform private.log_admin_activity('complete_withdrawal', 'withdrawal_requests', v_r.id::text,
    jsonb_build_object('status', v_r.status), jsonb_build_object('tx_hash', btrim(p_tx_hash), 'net_amount', v_r.net_amount));
end;
$$;

-- Rejection: $1 fixed penalty is kept, the remainder returns to the Available balance.
create or replace function public.admin_reject_withdrawal(p_request_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin   uuid := private.require_admin_permission('withdrawals.process');
  v_r       public.withdrawal_requests%rowtype;
  v_penalty numeric := private.withdrawal_rejection_penalty();
  v_release uuid;
begin
  select * into v_r from public.withdrawal_requests w where w.id = p_request_id for update;
  if not found then
    raise exception 'withdrawal_request_not_found' using errcode = 'no_data_found';
  end if;
  if v_r.user_id = v_admin then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if v_r.status <> 'pending' then
    raise exception 'withdrawal_request_not_pending' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'rejection_reason_required' using errcode = 'check_violation';
  end if;

  -- 1) release the full held amount back to Available ...
  v_release := private.apply_wallet_transaction(
    v_r.user_id, 'withdrawal_release', v_r.amount_gross, -v_r.amount_gross,
    'withdrawal_release:' || v_r.id::text, 'withdrawal_request', v_r.id,
    'Withdrawal rejected: held amount released', v_admin
  );
  -- 2) ... then take the fixed penalty out of it.
  perform private.apply_wallet_transaction(
    v_r.user_id, 'withdrawal_penalty', -v_penalty, 0,
    'withdrawal_penalty:' || v_r.id::text, 'withdrawal_request', v_r.id,
    'Withdrawal rejection penalty', v_admin
  );

  update public.withdrawal_requests w
     set status = 'rejected', rejection_reason = p_reason, rejection_penalty = v_penalty,
         settlement_transaction_id = v_release, reviewed_by = v_admin, reviewed_at = now()
   where w.id = v_r.id;
  perform private.create_notification(v_r.user_id, 'withdrawal_status', 'Withdrawal rejected',
    'Your withdrawal ' || v_r.request_code || ' was rejected. ' || (v_r.amount_gross - v_penalty)::text
      || ' was returned to your wallet after a ' || v_penalty::text || ' penalty. Reason: ' || p_reason,
    'withdrawal_request', v_r.id);
  perform private.log_admin_activity('reject_withdrawal', 'withdrawal_requests', v_r.id::text,
    jsonb_build_object('status', v_r.status),
    jsonb_build_object('reason', p_reason, 'penalty', v_penalty, 'returned', v_r.amount_gross - v_penalty));
end;
$$;

create or replace function public.admin_adjust_wallet(
  p_user_id          uuid,
  p_amount           numeric,
  p_reason           text,
  p_idempotency_key  text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('wallets.adjust');
  v_tx    uuid;
begin
  if p_user_id = v_admin then
    raise exception 'cannot_adjust_own_wallet' using errcode = '42501';
  end if;
  if p_amount is null or p_amount = 0 then
    raise exception 'invalid_adjustment_amount' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' or coalesce(btrim(p_idempotency_key), '') = '' then
    raise exception 'reason_and_idempotency_key_required' using errcode = 'check_violation';
  end if;
  v_tx := private.apply_wallet_transaction(
    p_user_id, 'admin_adjustment', p_amount, 0,
    'admin_adjustment:' || btrim(p_idempotency_key), 'admin_adjustment', null, p_reason, v_admin,
    jsonb_build_object('admin_id', v_admin)
  );
  perform private.log_admin_activity('adjust_wallet', 'wallets', p_user_id::text, null,
    jsonb_build_object('amount', p_amount, 'reason', p_reason, 'transaction_id', v_tx));
  return v_tx;
end;
$$;

-- -----------------------------------------------------------------------------
-- Admin user / role management
-- -----------------------------------------------------------------------------
create or replace function public.admin_set_account_status(p_user_id uuid, p_status public.account_status, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('users.manage');
  v_old   public.account_status;
begin
  if p_user_id = v_admin then
    raise exception 'cannot_change_own_status' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'reason_required' using errcode = 'check_violation';
  end if;
  select p.account_status into v_old from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'no_data_found';
  end if;
  update public.profiles p set account_status = p_status where p.id = p_user_id;
  perform private.log_admin_activity('set_account_status', 'profiles', p_user_id::text,
    jsonb_build_object('account_status', v_old), jsonb_build_object('account_status', p_status, 'reason', p_reason));
end;
$$;

create or replace function public.admin_assign_role(p_user_id uuid, p_role_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('admin_security.manage');
  v_role  public.admin_roles%rowtype;
begin
  select * into v_role from public.admin_roles r where r.code = p_role_code;
  if not found then
    raise exception 'admin_role_not_found' using errcode = 'no_data_found';
  end if;
  if v_role.code = 'super_admin' and not private.is_super_admin() then
    raise exception 'only_super_admin_can_manage_super_admin' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'no_data_found';
  end if;
  insert into public.admin_user_roles (user_id, role_id, assigned_by)
  values (p_user_id, v_role.id, v_admin)
  on conflict (user_id, role_id) do nothing;
  perform private.log_admin_activity('assign_admin_role', 'admin_user_roles', p_user_id::text, null,
    jsonb_build_object('role', v_role.code));
end;
$$;

create or replace function public.admin_revoke_role(p_user_id uuid, p_role_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin_permission('admin_security.manage');
  v_role  public.admin_roles%rowtype;
begin
  select * into v_role from public.admin_roles r where r.code = p_role_code;
  if not found then
    raise exception 'admin_role_not_found' using errcode = 'no_data_found';
  end if;
  if v_role.code = 'super_admin' then
    if not private.is_super_admin() then
      raise exception 'only_super_admin_can_manage_super_admin' using errcode = '42501';
    end if;
    -- Never leave the platform without a Super Admin.
    perform 1 from public.admin_user_roles aur where aur.role_id = v_role.id for update;
    if (select count(*) from public.admin_user_roles aur where aur.role_id = v_role.id) <= 1 then
      raise exception 'cannot_remove_last_super_admin' using errcode = 'check_violation';
    end if;
  end if;
  delete from public.admin_user_roles aur where aur.user_id = p_user_id and aur.role_id = v_role.id;
  perform private.log_admin_activity('revoke_admin_role', 'admin_user_roles', p_user_id::text,
    jsonb_build_object('role', v_role.code), null);
end;
$$;

-- -----------------------------------------------------------------------------
-- Documentation of every privileged (SECURITY DEFINER) function
-- -----------------------------------------------------------------------------
comment on function private.require_active_user() is 'Returns auth.uid() when the account is active, else raises. Invoker rights.';
comment on function private.require_admin_permission(text) is 'Returns auth.uid() when the caller holds the admin permission, else raises 42501. Invoker rights.';
comment on function private.is_super_admin() is 'SECURITY DEFINER: true when auth.uid() holds the super_admin role.';
comment on function private.notify_account_status_change() is 'SECURITY DEFINER trigger: notifies the user when account_status changes.';
comment on function private.verification_attempt_before_insert() is 'SECURITY DEFINER trigger: enforces max 3 attempts, expiry, status transitions and notifications for verification attempts.';
comment on function private.close_campaign(uuid, public.campaign_status, text) is 'SECURITY DEFINER: closes an active campaign (cancel/removal), cancels reservations, records unspent amount. NEVER refunds.';
comment on function private.award_achievements(uuid) is 'SECURITY DEFINER: grants achievement tiers reached by paid tasks / lifetime earnings.';
comment on function private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb) is 'SECURITY DEFINER: approves (credits wallet, marks Paid) or rejects a submission atomically and records the review.';
comment on function public.submit_network_account(uuid, text, text, boolean, boolean) is 'RPC (authenticated): link a network account; normalizes identifier for global duplicate protection.';
comment on function public.unlink_network_account(uuid) is 'RPC (authenticated): unlink own network account.';
comment on function public.record_network_account_evidence(uuid, boolean, boolean, integer, text, text) is 'RPC (service_role or admin: verification.review): records trusted verification evidence; derives identity match and required post count. Never callable by workers.';
comment on function public.admin_review_verification(uuid, boolean, text) is 'RPC (admin: verification.review): manual verification decision after 3 failed automatic attempts.';
comment on function public.launch_campaign(uuid, text, integer, text, text, public.gender_type, uuid) is 'RPC (authenticated): atomically charges the full cost, snapshots prices + instructions, creates the campaign. Idempotent on p_request_id.';
comment on function public.cancel_campaign(uuid) is 'RPC (authenticated): cancel own campaign. No refund. Cancels active reservations.';
comment on function public.admin_cancel_campaign(uuid, text) is 'RPC (admin: campaigns.manage): cancel any campaign. No refund.';
comment on function public.get_available_tasks(integer, integer) is 'RPC (authenticated): worker task list. Targeted matches first; everyone eligible sees tasks immediately.';
comment on function public.reserve_task(uuid) is 'RPC (authenticated): start a 30-minute In Progress reservation (one active per worker). Holds one slot under a campaign row lock; never exceeds capacity.';
comment on function public.submit_task(uuid, text, text) is 'RPC (authenticated): submit proof (screenshot path mandatory, note optional). Consumes a slot exactly once; completes the campaign when full and cancels leftover reservations (campaign_completed).';
comment on function public.admin_save_instruction_template(uuid, text, text) is 'RPC (admin: services.manage): saves an instruction template as a NEW immutable revision and makes it the current one. Launched campaigns are unaffected.';
comment on function public.report_task_issue(uuid, public.task_issue_category, text) is 'RPC (authenticated): internal issue report; 10 distinct reporters remove the campaign (no refund).';
comment on function public.release_expired_reservations() is 'RPC (service_role only: EXECUTE grant + in-function auth.role() check): releases expired reservations.';
comment on function public.get_my_tasks() is 'RPC (authenticated): My Tasks with the five user-visible statuses.';
comment on function public.complete_automatic_review(uuid, boolean, text, jsonb) is 'RPC (service_role only: EXECUTE grant + in-function auth.role() check): automatic review outcome for In Queue submissions.';
comment on function public.admin_review_submission(uuid, boolean, text) is 'RPC (admin: task_reviews.review): manual review of Pending (Pro) submissions.';
comment on function public.create_deposit_request(uuid, numeric, text, uuid, text, text) is 'RPC (authenticated): create a pending deposit request; TRX requires a valid unexpired quote.';
comment on function public.admin_review_deposit(uuid, boolean, text) is 'RPC (admin: deposits.review): approve (credits wallet) or reject. Cannot review own request.';
comment on function public.request_withdrawal(uuid, numeric, text, uuid) is 'RPC (authenticated): validates minimum on gross amount, holds funds, stores gross/fee/net.';
comment on function public.admin_complete_withdrawal(uuid, text) is 'RPC (admin: withdrawals.process): records payout hash and clears the reserved hold.';
comment on function public.admin_reject_withdrawal(uuid, text) is 'RPC (admin: withdrawals.process): returns held funds minus the fixed $1 penalty.';
comment on function public.admin_adjust_wallet(uuid, numeric, text, text) is 'RPC (admin: wallets.adjust): idempotent audited balance adjustment.';
comment on function public.admin_set_account_status(uuid, public.account_status, text) is 'RPC (admin: users.manage): change a user account status.';
comment on function public.admin_assign_role(uuid, text) is 'RPC (admin: admin_security.manage): assign an admin role. Only a Super Admin may assign super_admin.';
comment on function public.admin_revoke_role(uuid, text) is 'RPC (admin: admin_security.manage): revoke an admin role. The last Super Admin cannot be removed.';
