-- Phase 13.4: Admin-only platform-wide analytics.
-- Public RPC is SECURITY INVOKER. A private aggregate helper re-checks
-- analytics.view using auth.uid() on every call and returns no user-level rows.

create or replace function private.get_admin_platform_analytics_internal(
  p_from date,
  p_to date,
  p_granularity text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_step interval;
  v_result jsonb;
begin
  if v_actor is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_from is null or p_to is null or p_from > p_to
     or (p_to - p_from) > 365 then
    raise exception 'invalid_date_range' using errcode = '22007';
  end if;

  if p_granularity is null or p_granularity not in ('day', 'week', 'month') then
    raise exception 'invalid_granularity' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.admin_user_roles ur
    join public.admin_role_permissions rp on rp.role_id = ur.role_id
    join public.admin_permissions ap on ap.id = rp.permission_id
    where ur.user_id = v_actor
      and ap.code = 'analytics.view'
  ) then
    raise exception 'insufficient_privilege' using errcode = '42501';
  end if;

  v_step := case p_granularity
    when 'day' then interval '1 day'
    when 'week' then interval '1 week'
    else interval '1 month'
  end;

  with bounds as (
    select
      (p_from::timestamp without time zone at time zone 'UTC') as starts_at,
      ((p_to + 1)::timestamp without time zone at time zone 'UTC') as ends_at
  ),
  user_snapshot as (
    select
      count(*)::bigint as registered_users,
      count(*) filter (where p.account_status::text = 'active')::bigint as active_users,
      count(*) filter (where p.account_status::text = 'restricted')::bigint as restricted_users,
      count(*) filter (where p.account_status::text = 'suspended')::bigint as suspended_users
    from public.profiles p
  ),
  role_snapshot as (
    select
      count(distinct ur.user_id) filter (where ur.role::text = 'worker')::bigint as workers_current,
      count(distinct ur.user_id) filter (where ur.role::text = 'advertiser')::bigint as advertisers_current
    from public.user_roles ur
  ),
  user_period as (
    select count(*)::bigint as new_users
    from public.profiles p
    cross join bounds b
    where p.created_at >= b.starts_at and p.created_at < b.ends_at
  ),
  role_period as (
    select
      count(*) filter (where ur.role::text = 'worker')::bigint as new_workers,
      count(*) filter (where ur.role::text = 'advertiser')::bigint as new_advertisers
    from public.user_roles ur
    cross join bounds b
    where ur.created_at >= b.starts_at and ur.created_at < b.ends_at
  ),
  selected_campaigns as (
    select
      c.id,
      c.status::text as status,
      c.quantity_total,
      c.budget_total,
      c.worker_reward_snapshot,
      c.platform_commission_snapshot,
      c.launched_at,
      coalesce(
        n.name,
        case when c.campaign_type::text = 'pro' then 'Pro campaigns' else 'Unassigned' end
      ) as network_name
    from public.campaigns c
    left join public.services s on s.id = c.service_id
    left join public.networks n on n.id = s.network_id
    cross join bounds b
    where c.launched_at >= b.starts_at and c.launched_at < b.ends_at
  ),
  cohort_submission_rollup as (
    select
      ts.campaign_id,
      count(*)::bigint as tasks_submitted,
      count(*) filter (where ts.status::text = 'paid')::bigint as approved_current,
      count(*) filter (where ts.status::text = 'rejected')::bigint as rejected_current,
      count(*) filter (where ts.status::text in ('in_queue', 'pending'))::bigint as awaiting_review_current
    from public.task_submissions ts
    join selected_campaigns sc on sc.id = ts.campaign_id
    group by ts.campaign_id
  ),
  campaign_metrics as (
    select
      sc.*,
      coalesce(sr.tasks_submitted, 0::bigint) as tasks_submitted,
      coalesce(sr.approved_current, 0::bigint) as approved_current,
      coalesce(sr.rejected_current, 0::bigint) as rejected_current,
      coalesce(sr.awaiting_review_current, 0::bigint) as awaiting_review_current,
      (sc.worker_reward_snapshot * sc.quantity_total::numeric / 1000::numeric) as worker_reward_allocation,
      (sc.platform_commission_snapshot * sc.quantity_total::numeric / 1000::numeric) as platform_commission_allocation
    from selected_campaigns sc
    left join cohort_submission_rollup sr on sr.campaign_id = sc.id
  ),
  campaign_period_summary as (
    select
      count(*)::bigint as campaigns_launched,
      count(*) filter (where cm.status = 'active')::bigint as active_campaigns,
      count(*) filter (where cm.status = 'completed')::bigint as completed_campaigns,
      count(*) filter (where cm.status = 'cancelled')::bigint as cancelled_campaigns,
      count(*) filter (where cm.status = 'removed_multiple_reports')::bigint as removed_campaigns,
      coalesce(sum(cm.quantity_total), 0)::bigint as campaign_capacity,
      coalesce(sum(cm.budget_total), 0::numeric) as campaign_budget,
      coalesce(sum(cm.worker_reward_allocation), 0::numeric) as worker_reward_allocation,
      coalesce(sum(cm.platform_commission_allocation), 0::numeric) as platform_commission_allocation
    from campaign_metrics cm
  ),
  submission_period_summary as (
    select
      count(*)::bigint as tasks_submitted,
      count(*) filter (where ts.status::text in ('in_queue', 'pending'))::bigint as awaiting_review_current
    from public.task_submissions ts
    cross join bounds b
    where ts.submitted_at >= b.starts_at and ts.submitted_at < b.ends_at
  ),
  review_period_summary as (
    select
      count(*) filter (where ts.status::text = 'paid')::bigint as approved_reviews,
      count(*) filter (where ts.status::text = 'rejected')::bigint as rejected_reviews
    from public.task_submissions ts
    cross join bounds b
    where ts.reviewed_at is not null
      and ts.reviewed_at >= b.starts_at and ts.reviewed_at < b.ends_at
      and ts.status::text in ('paid', 'rejected')
  ),
  ledger_period_summary as (
    select
      coalesce(sum(t.available_delta) filter (where t.transaction_type::text = 'deposit_credit'), 0::numeric) as deposits_credited,
      coalesce(sum(-t.available_delta) filter (where t.transaction_type::text = 'campaign_charge'), 0::numeric) as campaign_charges,
      coalesce(sum(t.available_delta) filter (where t.transaction_type::text = 'worker_reward_credit'), 0::numeric) as worker_rewards_credited,
      coalesce(sum(-t.reserved_delta) filter (where t.transaction_type::text = 'withdrawal_payout'), 0::numeric) as withdrawal_payouts
    from public.wallet_transactions t
    cross join bounds b
    where t.created_at >= b.starts_at and t.created_at < b.ends_at
      and t.transaction_type::text in (
        'deposit_credit', 'campaign_charge', 'worker_reward_credit', 'withdrawal_payout'
      )
  ),
  support_period_summary as (
    select
      count(*) filter (where st.created_at >= b.starts_at and st.created_at < b.ends_at)::bigint as support_created,
      count(*) filter (
        where coalesce(st.resolved_at, st.closed_at) >= b.starts_at
          and coalesce(st.resolved_at, st.closed_at) < b.ends_at
      )::bigint as support_resolved,
      count(*) filter (where st.status::text not in ('resolved', 'closed'))::bigint as support_open_current
    from public.support_tickets st
    cross join bounds b
  ),
  bucket_series as (
    select generated.bucket_start::date as bucket_start
    from generate_series(
      date_trunc(p_granularity, p_from::timestamp without time zone),
      date_trunc(p_granularity, p_to::timestamp without time zone),
      v_step
    ) as generated(bucket_start)
  ),
  user_buckets as (
    select date_trunc(p_granularity, p.created_at at time zone 'UTC')::date as bucket_start,
      count(*)::bigint as registered_users
    from public.profiles p cross join bounds b
    where p.created_at >= b.starts_at and p.created_at < b.ends_at
    group by 1
  ),
  role_buckets as (
    select date_trunc(p_granularity, ur.created_at at time zone 'UTC')::date as bucket_start,
      count(*) filter (where ur.role::text = 'worker')::bigint as new_workers,
      count(*) filter (where ur.role::text = 'advertiser')::bigint as new_advertisers
    from public.user_roles ur cross join bounds b
    where ur.created_at >= b.starts_at and ur.created_at < b.ends_at
    group by 1
  ),
  campaign_buckets as (
    select date_trunc(p_granularity, cm.launched_at at time zone 'UTC')::date as bucket_start,
      count(*)::bigint as campaigns_launched,
      coalesce(sum(cm.budget_total), 0::numeric) as campaign_budget,
      coalesce(sum(cm.worker_reward_allocation), 0::numeric) as worker_reward_allocation,
      coalesce(sum(cm.platform_commission_allocation), 0::numeric) as platform_commission_allocation
    from campaign_metrics cm
    group by 1
  ),
  submission_buckets as (
    select date_trunc(p_granularity, ts.submitted_at at time zone 'UTC')::date as bucket_start,
      count(*)::bigint as tasks_submitted
    from public.task_submissions ts cross join bounds b
    where ts.submitted_at >= b.starts_at and ts.submitted_at < b.ends_at
    group by 1
  ),
  review_buckets as (
    select date_trunc(p_granularity, ts.reviewed_at at time zone 'UTC')::date as bucket_start,
      count(*) filter (where ts.status::text = 'paid')::bigint as approved_reviews,
      count(*) filter (where ts.status::text = 'rejected')::bigint as rejected_reviews
    from public.task_submissions ts cross join bounds b
    where ts.reviewed_at is not null
      and ts.reviewed_at >= b.starts_at and ts.reviewed_at < b.ends_at
      and ts.status::text in ('paid', 'rejected')
    group by 1
  ),
  ledger_buckets as (
    select date_trunc(p_granularity, t.created_at at time zone 'UTC')::date as bucket_start,
      coalesce(sum(t.available_delta) filter (where t.transaction_type::text = 'deposit_credit'), 0::numeric) as deposits_credited,
      coalesce(sum(-t.available_delta) filter (where t.transaction_type::text = 'campaign_charge'), 0::numeric) as campaign_charges,
      coalesce(sum(t.available_delta) filter (where t.transaction_type::text = 'worker_reward_credit'), 0::numeric) as worker_rewards_credited,
      coalesce(sum(-t.reserved_delta) filter (where t.transaction_type::text = 'withdrawal_payout'), 0::numeric) as withdrawal_payouts
    from public.wallet_transactions t cross join bounds b
    where t.created_at >= b.starts_at and t.created_at < b.ends_at
      and t.transaction_type::text in (
        'deposit_credit', 'campaign_charge', 'worker_reward_credit', 'withdrawal_payout'
      )
    group by 1
  ),
  support_created_buckets as (
    select date_trunc(p_granularity, st.created_at at time zone 'UTC')::date as bucket_start,
      count(*)::bigint as support_created
    from public.support_tickets st cross join bounds b
    where st.created_at >= b.starts_at and st.created_at < b.ends_at
    group by 1
  ),
  support_resolved_buckets as (
    select date_trunc(p_granularity, coalesce(st.resolved_at, st.closed_at) at time zone 'UTC')::date as bucket_start,
      count(*)::bigint as support_resolved
    from public.support_tickets st cross join bounds b
    where coalesce(st.resolved_at, st.closed_at) >= b.starts_at
      and coalesce(st.resolved_at, st.closed_at) < b.ends_at
    group by 1
  ),
  trend_rows as (
    select
      bs.bucket_start,
      coalesce(ub.registered_users, 0::bigint) as registered_users,
      coalesce(rb.new_workers, 0::bigint) as new_workers,
      coalesce(rb.new_advertisers, 0::bigint) as new_advertisers,
      coalesce(cb.campaigns_launched, 0::bigint) as campaigns_launched,
      coalesce(sb.tasks_submitted, 0::bigint) as tasks_submitted,
      coalesce(rv.approved_reviews, 0::bigint) as approved_reviews,
      coalesce(rv.rejected_reviews, 0::bigint) as rejected_reviews,
      coalesce(lb.deposits_credited, 0::numeric) as deposits_credited,
      coalesce(lb.campaign_charges, 0::numeric) as campaign_charges,
      coalesce(lb.worker_rewards_credited, 0::numeric) as worker_rewards_credited,
      coalesce(lb.withdrawal_payouts, 0::numeric) as withdrawal_payouts,
      coalesce(cb.campaign_budget, 0::numeric) as campaign_budget,
      coalesce(cb.worker_reward_allocation, 0::numeric) as worker_reward_allocation,
      coalesce(cb.platform_commission_allocation, 0::numeric) as platform_commission_allocation,
      coalesce(sc.support_created, 0::bigint) as support_created,
      coalesce(sr.support_resolved, 0::bigint) as support_resolved
    from bucket_series bs
    left join user_buckets ub using (bucket_start)
    left join role_buckets rb using (bucket_start)
    left join campaign_buckets cb using (bucket_start)
    left join submission_buckets sb using (bucket_start)
    left join review_buckets rv using (bucket_start)
    left join ledger_buckets lb using (bucket_start)
    left join support_created_buckets sc using (bucket_start)
    left join support_resolved_buckets sr using (bucket_start)
  ),
  network_rollup as (
    select
      cm.network_name,
      count(*)::bigint as campaign_count,
      coalesce(sum(cm.quantity_total), 0)::bigint as campaign_capacity,
      coalesce(sum(cm.tasks_submitted), 0)::bigint as tasks_submitted,
      coalesce(sum(cm.approved_current), 0)::bigint as approved_current,
      coalesce(sum(cm.rejected_current), 0)::bigint as rejected_current,
      coalesce(sum(cm.awaiting_review_current), 0)::bigint as awaiting_review_current,
      coalesce(sum(cm.budget_total), 0::numeric) as campaign_budget,
      coalesce(sum(cm.worker_reward_allocation), 0::numeric) as worker_reward_allocation,
      coalesce(sum(cm.platform_commission_allocation), 0::numeric) as platform_commission_allocation
    from campaign_metrics cm
    group by cm.network_name
  )
  select jsonb_build_object(
    'from', p_from::text,
    'to', p_to::text,
    'granularity', p_granularity,
    'summary', jsonb_build_object(
      'registered_users', us.registered_users,
      'active_users', us.active_users,
      'restricted_users', us.restricted_users,
      'suspended_users', us.suspended_users,
      'workers_current', rs.workers_current,
      'advertisers_current', rs.advertisers_current,
      'new_users', up.new_users,
      'new_workers', rp.new_workers,
      'new_advertisers', rp.new_advertisers,
      'campaigns_launched', cps.campaigns_launched,
      'active_campaigns', cps.active_campaigns,
      'completed_campaigns', cps.completed_campaigns,
      'cancelled_campaigns', cps.cancelled_campaigns,
      'removed_campaigns', cps.removed_campaigns,
      'campaign_capacity', cps.campaign_capacity,
      'campaign_budget', cps.campaign_budget::text,
      'worker_reward_allocation', cps.worker_reward_allocation::text,
      'platform_commission_allocation', cps.platform_commission_allocation::text,
      'tasks_submitted', sps.tasks_submitted,
      'awaiting_review_current', sps.awaiting_review_current,
      'approved_reviews', rps.approved_reviews,
      'rejected_reviews', rps.rejected_reviews,
      'deposits_credited', lps.deposits_credited::text,
      'campaign_charges', lps.campaign_charges::text,
      'worker_rewards_credited', lps.worker_rewards_credited::text,
      'withdrawal_payouts', lps.withdrawal_payouts::text,
      'support_created', stp.support_created,
      'support_resolved', stp.support_resolved,
      'support_open_current', stp.support_open_current
    ),
    'trend', coalesce((
      select jsonb_agg(jsonb_build_object(
        'bucket_start', tr.bucket_start::text,
        'registered_users', tr.registered_users,
        'new_workers', tr.new_workers,
        'new_advertisers', tr.new_advertisers,
        'campaigns_launched', tr.campaigns_launched,
        'tasks_submitted', tr.tasks_submitted,
        'approved_reviews', tr.approved_reviews,
        'rejected_reviews', tr.rejected_reviews,
        'deposits_credited', tr.deposits_credited::text,
        'campaign_charges', tr.campaign_charges::text,
        'worker_rewards_credited', tr.worker_rewards_credited::text,
        'withdrawal_payouts', tr.withdrawal_payouts::text,
        'campaign_budget', tr.campaign_budget::text,
        'worker_reward_allocation', tr.worker_reward_allocation::text,
        'platform_commission_allocation', tr.platform_commission_allocation::text,
        'support_created', tr.support_created,
        'support_resolved', tr.support_resolved
      ) order by tr.bucket_start)
      from trend_rows tr
    ), '[]'::jsonb),
    'network_breakdown', coalesce((
      select jsonb_agg(jsonb_build_object(
        'network_name', nr.network_name,
        'campaign_count', nr.campaign_count,
        'campaign_capacity', nr.campaign_capacity,
        'tasks_submitted', nr.tasks_submitted,
        'approved_current', nr.approved_current,
        'rejected_current', nr.rejected_current,
        'awaiting_review_current', nr.awaiting_review_current,
        'campaign_budget', nr.campaign_budget::text,
        'worker_reward_allocation', nr.worker_reward_allocation::text,
        'platform_commission_allocation', nr.platform_commission_allocation::text
      ) order by nr.campaign_budget desc, nr.network_name)
      from network_rollup nr
    ), '[]'::jsonb)
  )
  into v_result
  from user_snapshot us
  cross join role_snapshot rs
  cross join user_period up
  cross join role_period rp
  cross join campaign_period_summary cps
  cross join submission_period_summary sps
  cross join review_period_summary rps
  cross join ledger_period_summary lps
  cross join support_period_summary stp;

  return v_result;
end;
$function$;

revoke all on function private.get_admin_platform_analytics_internal(date, date, text)
  from public, anon, authenticated, service_role;
grant execute on function private.get_admin_platform_analytics_internal(date, date, text)
  to authenticated;

comment on function private.get_admin_platform_analytics_internal(date, date, text) is
  'Private platform-wide aggregate analytics. Checks auth.uid() against the database analytics.view permission on every call; returns aggregate counts and ledger totals only, without user, proof, or transaction-level details.';

create or replace function public.get_admin_platform_analytics(
  p_from date,
  p_to date,
  p_granularity text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.get_admin_platform_analytics_internal(p_from, p_to, p_granularity);
$function$;

revoke all on function public.get_admin_platform_analytics(date, date, text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_admin_platform_analytics(date, date, text)
  to authenticated;

comment on function public.get_admin_platform_analytics(date, date, text) is
  'Authenticated admin analytics RPC. SECURITY INVOKER wrapper; authorization is rechecked in the private aggregate helper using auth.uid() and analytics.view.';
