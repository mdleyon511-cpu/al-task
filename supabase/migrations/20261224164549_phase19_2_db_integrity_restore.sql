-- Phase 19.2: reconcile current Phase 06 RPC contracts without replaying obsolete historical migrations.
-- This migration is additive. It intentionally does NOT recreate legacy rate-limit,
-- campaign-event or screenshot-evidence objects superseded by later phases.
begin;

-- The Phase 06 Pro categories never reached the live enum; restore the exact historical values additively.
alter type public.pro_campaign_category add value if not exists 'instagram';
alter type public.pro_campaign_category add value if not exists 'tiktok';
alter type public.pro_campaign_category add value if not exists 'facebook';
alter type public.pro_campaign_category add value if not exists 'telegram';
alter type public.pro_campaign_category add value if not exists 'threads';
alter type public.pro_campaign_category add value if not exists 'android_app_download';

-- ---------------------------------------------------------------------------
-- 1. Pro campaign requests (current UI reads total_price; expose it as a derived
--    value so the browser never supplies or stores a second price value).
-- ---------------------------------------------------------------------------
create table if not exists public.pro_campaign_requests (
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
  total_price        numeric(20,8) generated always as (quantity::numeric * 0.05::numeric) stored,
  status             public.request_status not null default 'pending',
  campaign_id        uuid references public.campaigns (id) on delete restrict,
  reviewed_by        uuid references public.profiles (id) on delete set null,
  reviewed_at        timestamptz,
  rejection_reason   text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint pcr_code_key unique (request_code),
  constraint pcr_quantity check (quantity between 100 and 10000 and quantity % 100 = 0),
  constraint pcr_text check (
    btrim(title) <> '' and btrim(description) <> '' and btrim(proof_requirements) <> ''
    and char_length(title) <= 200 and char_length(description) <= 4000
    and char_length(proof_requirements) <= 4000
  ),
  constraint pcr_url check (target_url ~* '^https?://[^[:space:]]+$' and char_length(target_url) <= 2048),
  constraint pcr_approved check (status <> 'approved' or (campaign_id is not null and reviewed_by is not null and reviewed_at is not null)),
  constraint pcr_rejected check (status <> 'rejected' or (rejection_reason is not null and reviewed_by is not null and reviewed_at is not null)),
  constraint pcr_pending_clean check (status <> 'pending' or (campaign_id is null and reviewed_at is null)),
  constraint pcr_no_self_review check (reviewed_by is null or reviewed_by <> advertiser_id)
);
alter table public.pro_campaign_requests
  add column if not exists total_price numeric(20,8) generated always as (quantity::numeric * 0.05::numeric) stored;
create unique index if not exists pcr_campaign_key on public.pro_campaign_requests (campaign_id) where campaign_id is not null;
create index if not exists pcr_advertiser_idx on public.pro_campaign_requests (advertiser_id, created_at desc);
create index if not exists pcr_status_idx on public.pro_campaign_requests (status, created_at);
create index if not exists pcr_network_idx on public.pro_campaign_requests (network_id) where network_id is not null;
create index if not exists pcr_reviewed_by_idx on public.pro_campaign_requests (reviewed_by) where reviewed_by is not null;
drop trigger if exists pcr_set_updated_at on public.pro_campaign_requests;
create trigger pcr_set_updated_at before update on public.pro_campaign_requests
  for each row execute function private.set_updated_at();
drop trigger if exists pcr_no_delete on public.pro_campaign_requests;
create trigger pcr_no_delete before delete on public.pro_campaign_requests
  for each row execute function private.prevent_mutation();
alter table public.pro_campaign_requests enable row level security;
revoke all on table public.pro_campaign_requests from public, anon, authenticated, service_role;
grant select on table public.pro_campaign_requests to authenticated, service_role;
drop policy if exists pcr_select_own on public.pro_campaign_requests;
create policy pcr_select_own on public.pro_campaign_requests
  for select to authenticated using (advertiser_id = (select auth.uid()));
drop policy if exists pcr_select_admin on public.pro_campaign_requests;
create policy pcr_select_admin on public.pro_campaign_requests
  for select to authenticated
  using ((select private.has_any_admin_permission(array['pro_campaigns.view', 'pro_campaigns.review'])));

insert into public.admin_permissions (code, section, description)
values ('pro_campaigns.review', 'pro_campaigns', 'Approve or reject Pro campaign requests')
on conflict (code) do nothing;

insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id
from public.admin_roles r
join public.admin_permissions p on p.code = 'pro_campaigns.review'
where r.code in ('super_admin', 'moderator')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Worker task eligibility and task-list/detail/cancel RPCs.
--    Keep the historical Phase 06 eligibility rules and use current Phase 17
--    campaign slot accounting.
-- ---------------------------------------------------------------------------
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
as $function$
  select c.id, c.campaign_code, c.campaign_type, c.review_mode, n.id, n.name, n.slug,
         s.service_name, s.service_slug, s.service_category, (c.worker_reward_snapshot / 1000)::numeric,
         greatest(c.quantity_total - c.submitted_count - private.campaign_held_slots(c.id), 0),
         c.launched_at,
         coalesce(
           ct.campaign_id is not null
           and (ct.country_code is null or ct.country_code = p.country_code)
           and (ct.city is null or lower(ct.city) = lower(p.city))
           and (ct.gender is null or ct.gender = p.gender),
           false
         ),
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
    and (
      n.id is null
      or (
        n.is_enabled
        and exists (
          select 1 from public.user_network_accounts a
          where a.user_id = p_uid and a.network_id = n.id and a.status = 'verified'
        )
      )
    )
    and not exists (
      select 1 from public.task_reservations r
      where r.campaign_id = c.id and r.worker_id = p_uid
        and r.status = 'active' and r.expires_at > now()
    )
    and not exists (
      select 1 from public.task_issue_reports r
      where r.campaign_id = c.id and r.reporter_id = p_uid
    )
    and not exists (
      select 1 from public.task_submissions x
      where x.campaign_id = c.id and x.worker_id = p_uid
    );
$function$;
revoke all on function private.available_tasks_for(uuid) from public, anon, authenticated, service_role;

create or replace function public.search_available_tasks(
  p_network_slug text default null, p_category text default null, p_search text default null,
  p_limit integer default 20, p_offset integer default 0
)
returns table (
  campaign_id uuid, campaign_code text, campaign_type public.campaign_type,
  network_name text, network_slug text, service_name text, service_slug text, service_category text,
  reward_per_task numeric, remaining_slots integer, launched_at timestamptz,
  matches_targeting boolean, total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := private.require_active_user();
  v_q text := nullif(replace(replace(btrim(coalesce(p_search, '')), '%', ''), '_', ''), '');
begin
  if p_network_slug is not null and char_length(p_network_slug) > 80 then
    raise exception 'invalid_network_filter' using errcode = 'check_violation';
  end if;
  if p_category is not null and char_length(p_category) > 80 then
    raise exception 'invalid_category_filter' using errcode = 'check_violation';
  end if;
  if p_offset is not null and p_offset < 0 then
    raise exception 'invalid_page_offset' using errcode = 'check_violation';
  end if;

  return query
  select t.campaign_id, t.campaign_code, t.campaign_type, t.network_name, t.network_slug,
         t.service_name, t.service_slug, t.service_category, t.reward_per_task,
         t.remaining_slots, t.launched_at, t.matches_targeting, count(*) over ()
  from private.available_tasks_for(v_uid) t
  where (p_network_slug is null or t.network_slug = p_network_slug)
    and (p_category is null or t.service_category = p_category)
    and (
      v_q is null
      or t.service_name ilike '%' || v_q || '%'
      or coalesce(t.network_name, '') ilike '%' || v_q || '%'
    )
  order by t.matches_targeting desc, t.launched_at asc
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;
revoke all on function public.search_available_tasks(text, text, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.search_available_tasks(text, text, text, integer, integer) to authenticated;
comment on function public.search_available_tasks(text, text, text, integer, integer) is
  'Authenticated worker task search. Eligibility is derived from verified network accounts, active reservations, prior reports and submissions.';

create or replace function public.get_task_details(p_campaign_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := private.require_active_user();
  v_t record;
  v_res record;
begin
  select * into v_res
  from public.task_reservations r
  where r.campaign_id = p_campaign_id and r.worker_id = v_uid
    and r.status = 'active' and r.expires_at > now();

  if found then
    select c.campaign_code, c.target_url, c.instructions_snapshot,
           (c.worker_reward_snapshot / 1000)::numeric as reward,
           s.service_name, n.name as network_name
    into v_t
    from public.campaigns c
    left join public.services s on s.id = c.service_id
    left join public.pro_campaign_details d on d.campaign_id = c.id
    left join public.networks n on n.id = coalesce(d.network_id, s.network_id)
    where c.id = p_campaign_id;

    return jsonb_build_object(
      'state', 'in_progress', 'campaign_id', p_campaign_id, 'reservation_id', v_res.id,
      'expires_at', v_res.expires_at, 'campaign_code', v_t.campaign_code,
      'network_name', v_t.network_name, 'service_name', v_t.service_name,
      'reward_per_task', v_t.reward, 'instructions', v_t.instructions_snapshot,
      'target_url', v_t.target_url
    );
  end if;

  select * into v_t
  from private.available_tasks_for(v_uid) a
  where a.campaign_id = p_campaign_id;

  if not found then
    raise exception 'campaign_not_available' using errcode = 'check_violation';
  end if;

  return jsonb_build_object(
    'state', 'available', 'campaign_id', p_campaign_id, 'campaign_code', v_t.campaign_code,
    'network_name', v_t.network_name, 'service_name', v_t.service_name,
    'reward_per_task', v_t.reward_per_task, 'remaining_slots', v_t.remaining_slots,
    'instructions', v_t.instructions
  );
end;
$function$;
revoke all on function public.get_task_details(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_task_details(uuid) to authenticated;

create or replace function public.cancel_task_reservation(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := private.require_active_user();
  v_cid uuid;
  v_r public.task_reservations%rowtype;
begin
  select r.campaign_id into v_cid
  from public.task_reservations r
  where r.id = p_reservation_id and r.worker_id = v_uid;
  if not found then
    raise exception 'reservation_not_found' using errcode = 'no_data_found';
  end if;

  -- Preserve the campaign -> reservation lock order used by reserve_task / submit_task.
  perform 1 from public.campaigns c where c.id = v_cid for update;
  select * into v_r from public.task_reservations r where r.id = p_reservation_id for update;

  if v_r.status <> 'active' or v_r.expires_at <= now() then
    raise exception 'reservation_not_active' using errcode = 'check_violation';
  end if;

  update public.task_reservations
  set status = 'released', released_at = now(), release_reason = 'worker_cancelled'
  where id = v_r.id;
end;
$function$;
revoke all on function public.cancel_task_reservation(uuid) from public, anon, authenticated, service_role;
grant execute on function public.cancel_task_reservation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Advertiser campaign statistics. Only the campaign owner can see its
--    counts and regular-campaign financial split.
-- ---------------------------------------------------------------------------
create or replace function public.get_my_campaign_stats(p_campaign_id uuid)
returns table (
  quantity_total integer, submitted_count integer, approved_count bigint, rejected_count bigint,
  awaiting_review_count bigint, in_progress_count bigint, remaining_slots integer,
  distinct_reports bigint, worker_pool_total numeric, platform_revenue_total numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_c public.campaigns%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select * into v_c
  from public.campaigns c
  where c.id = p_campaign_id and c.advertiser_id = v_uid;
  if not found then
    raise exception 'campaign_not_found' using errcode = 'no_data_found';
  end if;

  return query
  select
    v_c.quantity_total, v_c.submitted_count,
    (select count(*) from public.task_submissions s where s.campaign_id = v_c.id and s.status = 'paid'),
    (select count(*) from public.task_submissions s where s.campaign_id = v_c.id and s.status = 'rejected'),
    (select count(*) from public.task_submissions s where s.campaign_id = v_c.id and s.status in ('in_queue', 'pending')),
    (select count(*) from public.task_reservations r where r.campaign_id = v_c.id and r.status = 'active' and r.expires_at > now()),
    greatest(v_c.quantity_total - v_c.submitted_count - private.campaign_held_slots(v_c.id), 0),
    (select count(*) from public.task_issue_reports r where r.campaign_id = v_c.id),
    case when v_c.campaign_type = 'regular' then v_c.quantity_total * v_c.worker_reward_snapshot / 1000 end,
    case when v_c.campaign_type = 'regular' then v_c.quantity_total * v_c.platform_commission_snapshot / 1000 end;
end;
$function$;
revoke all on function public.get_my_campaign_stats(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_my_campaign_stats(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Admin dashboard and bounded list/review RPCs required by current Admin UI.
--    Every privileged function checks its database permission on each call.
-- ---------------------------------------------------------------------------
create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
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
    'available_tasks', (
      select count(*) from public.campaigns c
      where c.status = 'active'
        and c.quantity_total - c.submitted_count - private.campaign_held_slots(c.id) > 0
    ),
    'pending_submissions', (select count(*) from public.task_submissions where status in ('in_queue', 'pending')),
    'open_reports', (select count(*) from public.task_issue_reports where review_status = 'open'),
    'pending_deposits', (select count(*) from public.deposit_requests where status = 'pending'),
    'pending_withdrawals', (select count(*) from public.withdrawal_requests where status = 'pending'),
    'wallet_available_total', (select coalesce(sum(available_balance), 0) from public.wallets),
    'wallet_reserved_total', (select coalesce(sum(reserved_balance), 0) from public.wallets)
  );
end;
$function$;
revoke all on function public.admin_dashboard_stats() from public, anon, authenticated, service_role;
grant execute on function public.admin_dashboard_stats() to authenticated;

create or replace function public.admin_list_campaigns(
  p_status text default null, p_type text default null, p_search text default null,
  p_limit integer default 25, p_offset integer default 0
)
returns table (
  id uuid, campaign_code text, campaign_type public.campaign_type, status public.campaign_status,
  advertiser_id uuid, advertiser_username text, network_name text, service_name text,
  quantity_total integer, submitted_count integer, budget_total numeric,
  launched_at timestamptz, distinct_reports bigint, total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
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
  if p_offset is not null and p_offset < 0 then
    raise exception 'invalid_page_offset' using errcode = 'check_violation';
  end if;

  return query
  select c.id, c.campaign_code, c.campaign_type, c.status,
         c.advertiser_id, p.username, n.name, s.service_name,
         c.quantity_total, c.submitted_count, c.budget_total, c.launched_at,
         (select count(*) from public.task_issue_reports r where r.campaign_id = c.id),
         count(*) over ()
  from public.campaigns c
  join public.profiles p on p.id = c.advertiser_id
  left join public.services s on s.id = c.service_id
  left join public.pro_campaign_details d on d.campaign_id = c.id
  left join public.networks n on n.id = coalesce(d.network_id, s.network_id)
  where (p_status is null or c.status::text = p_status)
    and (p_type is null or c.campaign_type::text = p_type)
    and (
      p_search is null or btrim(p_search) = ''
      or c.campaign_code ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
      or p.username ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
    )
  order by c.launched_at desc
  limit least(greatest(coalesce(p_limit, 25), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;
revoke all on function public.admin_list_campaigns(text, text, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_campaigns(text, text, text, integer, integer) to authenticated;

create or replace function public.admin_list_submissions(
  p_status text default null, p_limit integer default 25, p_offset integer default 0
)
returns table (
  id uuid, status public.submission_status, submitted_at timestamptz, proof_screenshot_path text,
  proof_note text, reward_amount numeric, rejection_reason text, reviewed_at timestamptz,
  worker_id uuid, worker_username text, campaign_id uuid, campaign_code text,
  campaign_type public.campaign_type, network_name text, service_name text,
  target_url text, instructions text, total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.require_admin_permission('task_reviews.view');
  if p_status is not null and p_status not in ('in_queue', 'pending', 'paid', 'rejected') then
    raise exception 'invalid_status_filter' using errcode = 'check_violation';
  end if;
  if p_offset is not null and p_offset < 0 then
    raise exception 'invalid_page_offset' using errcode = 'check_violation';
  end if;

  return query
  select x.id, x.status, x.submitted_at, x.proof_screenshot_path, x.proof_note,
         x.reward_amount, x.rejection_reason, x.reviewed_at, x.worker_id, p.username,
         c.id, c.campaign_code, c.campaign_type, n.name, s.service_name,
         c.target_url, c.instructions_snapshot, count(*) over ()
  from public.task_submissions x
  join public.campaigns c on c.id = x.campaign_id
  join public.profiles p on p.id = x.worker_id
  left join public.services s on s.id = c.service_id
  left join public.pro_campaign_details d on d.campaign_id = c.id
  left join public.networks n on n.id = coalesce(d.network_id, s.network_id)
  where (p_status is null and x.status in ('in_queue', 'pending') or x.status::text = p_status)
  order by x.submitted_at asc
  limit least(greatest(coalesce(p_limit, 25), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;
revoke all on function public.admin_list_submissions(text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_submissions(text, integer, integer) to authenticated;

create or replace function public.admin_list_task_reports(
  p_status text default null, p_limit integer default 25, p_offset integer default 0
)
returns table (
  id uuid, campaign_id uuid, campaign_code text, campaign_status public.campaign_status,
  category public.task_issue_category, details text, review_status public.report_review_status,
  reporter_id uuid, reporter_username text, created_at timestamptz, reviewed_at timestamptz,
  distinct_reports bigint, total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.require_admin_permission('task_reports.view');
  if p_status is not null and p_status not in ('open', 'reviewed', 'dismissed') then
    raise exception 'invalid_status_filter' using errcode = 'check_violation';
  end if;
  if p_offset is not null and p_offset < 0 then
    raise exception 'invalid_page_offset' using errcode = 'check_violation';
  end if;

  return query
  select r.id, r.campaign_id, c.campaign_code, c.status, r.category, r.details,
         r.review_status, r.reporter_id, p.username, r.created_at, r.reviewed_at,
         (select count(distinct x.reporter_id) from public.task_issue_reports x where x.campaign_id = r.campaign_id),
         count(*) over ()
  from public.task_issue_reports r
  join public.campaigns c on c.id = r.campaign_id
  join public.profiles p on p.id = r.reporter_id
  where (p_status is null or r.review_status::text = p_status)
  order by (r.review_status = 'open') desc, r.created_at desc
  limit least(greatest(coalesce(p_limit, 25), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;
revoke all on function public.admin_list_task_reports(text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_task_reports(text, integer, integer) to authenticated;

create or replace function public.admin_resolve_task_report(
  p_report_id uuid, p_status public.report_review_status, p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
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
  perform private.log_admin_activity(
    'resolve_task_report', 'task_issue_reports', p_report_id::text, null,
    jsonb_build_object('status', p_status, 'note', p_note)
  );
end;
$function$;
revoke all on function public.admin_resolve_task_report(uuid, public.report_review_status, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_resolve_task_report(uuid, public.report_review_status, text) to authenticated;

create or replace function public.admin_review_queue_submission(
  p_submission_id uuid, p_approve boolean, p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('task_reviews.review');
begin
  perform private.finalize_submission(
    p_submission_id, 'in_queue', p_approve, 'manual', v_admin, p_reason, '{}'::jsonb
  );
  perform private.log_admin_activity(
    case when p_approve then 'approve_queued_task_submission' else 'reject_queued_task_submission' end,
    'task_submissions', p_submission_id::text, null, jsonb_build_object('reason', p_reason)
  );
end;
$function$;
revoke all on function public.admin_review_queue_submission(uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_review_queue_submission(uuid, boolean, text) to authenticated;

create or replace function public.admin_list_verification_queue(
  p_status text default null, p_search text default null, p_limit integer default 25, p_offset integer default 0
)
returns table (
  account_id uuid, user_id uuid, username text, network_name text, network_slug text,
  account_username text, account_url text, account_status public.network_account_status,
  request_id uuid, request_status public.verification_request_status, attempts_used smallint,
  code_expires_at timestamptz, screenshot_count bigint, created_at timestamptz, total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.require_admin_permission('verification.view');
  if p_status is not null and p_status not in ('pending', 'manual_review', 'verified', 'rejected', 'unlinked') then
    raise exception 'invalid_status_filter' using errcode = 'check_violation';
  end if;
  if p_offset is not null and p_offset < 0 then
    raise exception 'invalid_page_offset' using errcode = 'check_violation';
  end if;

  return query
  select
    a.id, a.user_id, p.username, n.name, n.slug, a.account_username, a.account_url, a.status,
    r.id, r.status, r.attempts_used, r.expires_at,
    (select count(*) from public.network_account_verification_attempts va where va.request_id = r.id),
    a.created_at, count(*) over ()
  from public.user_network_accounts a
  join public.profiles p on p.id = a.user_id
  join public.networks n on n.id = a.network_id
  left join lateral (
    select vr.* from public.network_account_verification_requests vr
    where vr.user_network_account_id = a.id
    order by vr.created_at desc limit 1
  ) r on true
  where (
      (p_status is null and a.status in ('pending', 'manual_review'))
      or (p_status is not null and a.status::text = p_status)
    )
    and (
      p_search is null or btrim(p_search) = ''
      or a.account_username ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
      or p.username ilike '%' || replace(replace(btrim(p_search), '%', ''), '_', '') || '%'
    )
  order by (a.status = 'manual_review') desc, a.created_at asc
  limit least(greatest(coalesce(p_limit, 25), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;
revoke all on function public.admin_list_verification_queue(text, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_verification_queue(text, text, integer, integer) to authenticated;

-- Compatibility with the Phase 06 Admin form, implemented against the current Phase 10
-- append-only evidence/request tables. No legacy screenshot table or status bypass is used.
create or replace function public.admin_decide_verification(
  p_account_id uuid, p_decision text, p_note text default null,
  p_photo_present boolean default null, p_profile_public boolean default null,
  p_public_post_count integer default null, p_observed_identifier text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('verification.review');
  v_acc public.user_network_accounts%rowtype;
  v_req public.network_account_verification_requests%rowtype;
  v_evidence_id uuid;
begin
  if p_decision is null or p_decision not in ('approve', 'reject', 'keep') then
    raise exception 'invalid_decision' using errcode = 'check_violation';
  end if;

  select * into v_acc
  from public.user_network_accounts a
  where a.id = p_account_id
  for update;
  if not found then
    raise exception 'network_account_not_found' using errcode = 'no_data_found';
  end if;
  if v_acc.user_id = v_admin then
    raise exception 'cannot_review_own_request' using errcode = '42501';
  end if;
  if v_acc.status not in ('pending', 'manual_review') then
    raise exception 'network_account_not_awaiting_verification' using errcode = 'check_violation';
  end if;

  select * into v_req
  from public.network_account_verification_requests r
  where r.user_network_account_id = v_acc.id
  order by r.created_at desc
  limit 1
  for update;
  if not found then
    raise exception 'verification_request_not_found' using errcode = 'no_data_found';
  end if;
  if v_req.status not in ('pending', 'manual_review') then
    raise exception 'verification_request_not_open' using errcode = 'check_violation';
  end if;

  if p_decision = 'keep' then
    update public.network_account_verification_requests
    set status = 'manual_review', review_note = nullif(btrim(coalesce(p_note, '')), '')
    where id = v_req.id and status = 'pending';
    if v_acc.status = 'pending' then
      update public.user_network_accounts set status = 'manual_review' where id = v_acc.id;
    end if;
    perform private.log_admin_activity(
      'keep_network_account_in_manual_review', 'user_network_accounts', v_acc.id::text,
      jsonb_build_object('status', v_acc.status),
      jsonb_build_object('status', 'manual_review', 'note', p_note)
    );
    return;
  end if;

  if p_decision = 'reject' and coalesce(btrim(p_note), '') = '' then
    raise exception 'rejection_reason_required' using errcode = 'check_violation';
  end if;

  if p_decision = 'approve' then
    if p_photo_present is null or p_profile_public is null
       or p_public_post_count is null or p_public_post_count < 0
       or coalesce(btrim(p_observed_identifier), '') = '' then
      raise exception 'invalid_evidence' using errcode = 'check_violation';
    end if;

    v_evidence_id := public.record_network_account_evidence(
      p_account_id, p_photo_present, p_profile_public,
      p_public_post_count, p_observed_identifier, null
    );
    if not exists (
      select 1 from public.network_account_evidence e
      where e.id = v_evidence_id and e.meets_requirements
    ) then
      raise exception 'verification_evidence_does_not_meet_requirements' using errcode = 'check_violation';
    end if;
  end if;

  if v_req.status = 'pending' then
    update public.network_account_verification_requests
    set status = 'manual_review'
    where id = v_req.id and status = 'pending';
  end if;

  perform public.admin_review_verification(v_req.id, p_decision = 'approve', p_note);
end;
$function$;
revoke all on function public.admin_decide_verification(uuid, text, text, boolean, boolean, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_decide_verification(uuid, text, text, boolean, boolean, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Pro campaign request creation and atomic Admin approval/rejection.
-- ---------------------------------------------------------------------------
create or replace function public.create_pro_campaign_request(
  p_category public.pro_campaign_category, p_title text, p_description text,
  p_proof_requirements text, p_target_url text, p_quantity integer,
  p_request_id uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := private.require_active_user();
  v_existing uuid;
  v_net uuid;
begin
  if p_request_id is null then
    raise exception 'request_id_required' using errcode = 'check_violation';
  end if;

  select r.id into v_existing
  from public.pro_campaign_requests r
  where r.id = p_request_id and r.advertiser_id = v_uid;
  if found then
    return v_existing;
  end if;
  if exists (select 1 from public.pro_campaign_requests r where r.id = p_request_id) then
    raise exception 'request_id_conflict' using errcode = 'unique_violation';
  end if;

  if p_category::text not in ('instagram', 'tiktok', 'facebook', 'telegram', 'threads', 'android_app_download') then
    raise exception 'invalid_pro_category' using errcode = 'check_violation';
  end if;
  if p_category::text <> 'android_app_download' then
    select n.id into v_net
    from public.networks n
    where n.slug = p_category::text and n.is_enabled;
    if v_net is null then
      raise exception 'network_unavailable' using errcode = 'no_data_found';
    end if;
  end if;

  insert into public.pro_campaign_requests (
    id, advertiser_id, category, network_id, title, description,
    proof_requirements, target_url, quantity
  )
  values (
    p_request_id, v_uid, p_category, v_net, btrim(p_title), btrim(p_description),
    btrim(p_proof_requirements), btrim(p_target_url), p_quantity
  );
  return p_request_id;
end;
$function$;
revoke all on function public.create_pro_campaign_request(public.pro_campaign_category, text, text, text, text, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_pro_campaign_request(public.pro_campaign_category, text, text, text, text, integer, uuid) to authenticated;

create or replace function public.admin_review_pro_campaign_request(
  p_request_id uuid, p_approve boolean, p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('pro_campaigns.review');
  v_r public.pro_campaign_requests%rowtype;
  v_cid uuid := gen_random_uuid();
  v_budget numeric(20,8);
  v_tx uuid;
  c_adv constant numeric(12,4) := 50;
  c_wrk constant numeric(12,4) := 20;
  c_plt constant numeric(12,4) := 30;
begin
  select * into v_r
  from public.pro_campaign_requests r
  where r.id = p_request_id
  for update;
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
    v_budget := v_r.total_price;
    v_tx := private.apply_wallet_transaction(
      v_r.advertiser_id, 'campaign_charge', -v_budget, 0,
      'campaign_charge:' || v_cid::text, 'campaign', v_cid,
      'Pro campaign charge (' || v_r.request_code || ')', v_admin, '{}'::jsonb
    );

    insert into public.campaigns (
      id, advertiser_id, service_id, campaign_type, review_mode, target_url,
      quantity_total, budget_total, advertiser_price_snapshot, worker_reward_snapshot,
      platform_commission_snapshot, instructions_snapshot, charge_transaction_id
    )
    values (
      v_cid, v_r.advertiser_id, null, 'pro', 'manual', v_r.target_url,
      v_r.quantity, v_budget, c_adv, c_wrk, c_plt,
      v_r.description || E'\n\nProof requirements:\n' || v_r.proof_requirements, v_tx
    );

    insert into public.pro_campaign_details (
      campaign_id, network_id, category, title, description, proof_requirements
    )
    values (
      v_cid, v_r.network_id, v_r.category, v_r.title,
      v_r.description, v_r.proof_requirements
    );

    update public.pro_campaign_requests
    set status = 'approved', campaign_id = v_cid, reviewed_by = v_admin, reviewed_at = now()
    where id = v_r.id;

    perform private.create_notification(
      v_r.advertiser_id, 'campaign_status', 'Pro campaign approved',
      'Your Pro campaign request ' || v_r.request_code || ' was approved and launched.',
      'campaign', v_cid
    );
  else
    if coalesce(btrim(p_reason), '') = '' then
      raise exception 'rejection_reason_required' using errcode = 'check_violation';
    end if;

    update public.pro_campaign_requests
    set status = 'rejected', rejection_reason = p_reason,
        reviewed_by = v_admin, reviewed_at = now()
    where id = v_r.id;

    perform private.create_notification(
      v_r.advertiser_id, 'campaign_status', 'Pro campaign request rejected',
      'Your Pro campaign request ' || v_r.request_code || ' was rejected. No charge was made. ' || p_reason,
      'pro_campaign_request', v_r.id
    );
    v_cid := null;
  end if;

  perform private.log_admin_activity(
    case when p_approve then 'approve_pro_campaign_request' else 'reject_pro_campaign_request' end,
    'pro_campaign_requests', v_r.id::text,
    jsonb_build_object('status', v_r.status),
    jsonb_build_object('approved', p_approve, 'reason', p_reason, 'campaign_id', v_cid)
  );
  return v_cid;
end;
$function$;
revoke all on function public.admin_review_pro_campaign_request(uuid, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_review_pro_campaign_request(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Recreate only the three private upload buckets used by the current server
--    upload adapter. No browser write policy is introduced.
-- ---------------------------------------------------------------------------
do $storage$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'Supabase Storage schema is unavailable; Phase 19.2 storage repair cannot continue';
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values
    ('network-evidence', 'network-evidence', false, 5242880, array['image/png', 'image/jpeg', 'image/webp']),
    ('task-proofs', 'task-proofs', false, 5242880, array['image/png', 'image/jpeg', 'image/webp']),
    ('deposit-proofs', 'deposit-proofs', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists al_evidence_read_own on storage.objects;
  drop policy if exists al_evidence_read_admin on storage.objects;
  drop policy if exists al_proofs_read_own on storage.objects;
  drop policy if exists al_proofs_read_admin on storage.objects;
  drop policy if exists al_deposit_read_own on storage.objects;
  drop policy if exists al_deposit_read_admin on storage.objects;

  create policy al_evidence_read_own on storage.objects
    for select to authenticated
    using (bucket_id = 'network-evidence' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy al_evidence_read_admin on storage.objects
    for select to authenticated
    using (bucket_id = 'network-evidence' and (select private.has_admin_permission('verification.view')));

  create policy al_proofs_read_own on storage.objects
    for select to authenticated
    using (bucket_id = 'task-proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy al_proofs_read_admin on storage.objects
    for select to authenticated
    using (bucket_id = 'task-proofs' and (select private.has_admin_permission('task_reviews.view')));

  create policy al_deposit_read_own on storage.objects
    for select to authenticated
    using (bucket_id = 'deposit-proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy al_deposit_read_admin on storage.objects
    for select to authenticated
    using (bucket_id = 'deposit-proofs' and (select private.has_admin_permission('deposits.view')));
end;
$storage$;

-- ---------------------------------------------------------------------------
-- 7. Validate deferred Phase 09 content constraints. A read-only live scan
--    immediately before this migration found zero violations in all five.
-- ---------------------------------------------------------------------------
alter table public.guide_categories validate constraint gc_text_length;
alter table public.guides validate constraint g_text_length;
alter table public.platform_rule_versions validate constraint prv_text_length;
alter table public.platform_rule_versions validate constraint prv_text_safe;
alter table public.platform_rules validate constraint pr_title_length;

-- Function contract descriptions used by maintainers and database introspection.
comment on function public.admin_dashboard_stats() is 'Admin dashboard counts; checks dashboard.view on every call.';
comment on function public.admin_list_verification_queue(text, text, integer, integer) is 'Admin verification queue, backed by current verification-attempt rows rather than the retired screenshot table.';
comment on function public.admin_decide_verification(uuid, text, text, boolean, boolean, integer, text) is 'Phase 06 Admin form adapter over Phase 10 append-only evidence and manual-review RPCs; verified status still requires computed evidence.meets_requirements.';
comment on function public.admin_review_pro_campaign_request(uuid, boolean, text) is 'Atomic Pro request approval/rejection. Approval debits the advertiser wallet and creates the campaign in the same transaction.';
comment on function public.search_available_tasks(text, text, text, integer, integer) is 'Worker task list; target URLs remain hidden until an active reservation exists.';

commit;
