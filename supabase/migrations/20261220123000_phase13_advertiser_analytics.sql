-- Phase 13.3: aggregate-only advertiser campaign analytics.
-- The private SECURITY DEFINER helper is necessary because advertisers may
-- read their own campaign rows, but task_submissions deliberately has no
-- advertiser-facing row policy (it contains worker proof metadata).
-- The exposed public RPC is SECURITY INVOKER and accepts no owner identifier.

create or replace function private.get_my_advertiser_analytics_internal(
  p_from date,
  p_to date,
  p_granularity text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_step interval;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_from is null or p_to is null or p_from > p_to
     or (p_to - p_from) > 365 then
    raise exception 'invalid_date_range' using errcode = '22007';
  end if;

  if p_granularity is null or p_granularity not in ('day', 'week', 'month') then
    raise exception 'invalid_granularity' using errcode = '22023';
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
  selected_campaigns as (
    select
      c.id,
      c.campaign_code,
      c.campaign_type::text as campaign_type,
      c.status::text as status,
      c.quantity_total,
      c.budget_total,
      c.launched_at,
      coalesce(n.name, case when c.campaign_type = 'pro' then 'Pro campaigns' else 'Other' end) as network_name,
      coalesce(s.service_name, case when c.campaign_type = 'pro' then 'Pro campaign' else 'Unassigned service' end) as service_name
    from public.campaigns c
    left join public.services s on s.id = c.service_id
    left join public.networks n on n.id = s.network_id
    cross join bounds b
    where c.advertiser_id = v_user_id
      and c.launched_at >= b.starts_at
      and c.launched_at < b.ends_at
  ),
  submission_rollup as (
    select
      s.campaign_id,
      count(*)::bigint as tasks_submitted,
      count(*) filter (where s.status = 'paid')::bigint as approved,
      count(*) filter (where s.status = 'rejected')::bigint as rejected,
      count(*) filter (where s.status in ('in_queue', 'pending'))::bigint as awaiting_review
    from public.task_submissions s
    join selected_campaigns c on c.id = s.campaign_id
    group by s.campaign_id
  ),
  campaign_metrics as (
    select
      c.*,
      coalesce(s.tasks_submitted, 0::bigint) as tasks_submitted,
      coalesce(s.approved, 0::bigint) as approved,
      coalesce(s.rejected, 0::bigint) as rejected,
      coalesce(s.awaiting_review, 0::bigint) as awaiting_review,
      case
        when c.quantity_total <= 0 then null::numeric
        else least(100::numeric, round(100.0 * coalesce(s.tasks_submitted, 0) / c.quantity_total, 2))
      end as fulfillment_rate_percent
    from selected_campaigns c
    left join submission_rollup s on s.campaign_id = c.id
  ),
  campaign_summary as (
    select
      count(*)::bigint as campaign_count,
      count(*) filter (where status = 'active')::bigint as active_campaigns,
      count(*) filter (where status = 'completed')::bigint as completed_campaigns,
      count(*) filter (where status = 'cancelled')::bigint as cancelled_campaigns,
      count(*) filter (where status = 'removed_multiple_reports')::bigint as removed_campaigns,
      coalesce(sum(quantity_total), 0)::bigint as total_quantity,
      coalesce(sum(tasks_submitted), 0)::bigint as tasks_submitted,
      coalesce(sum(approved), 0)::bigint as approved,
      coalesce(sum(rejected), 0)::bigint as rejected,
      coalesce(sum(awaiting_review), 0)::bigint as awaiting_review,
      coalesce(sum(budget_total), 0::numeric) as total_spend
    from campaign_metrics
  ),
  bucket_series as (
    select generated.bucket_start::date as bucket_start
    from generate_series(
      date_trunc(p_granularity, p_from::timestamp without time zone),
      date_trunc(p_granularity, p_to::timestamp without time zone),
      v_step
    ) as generated(bucket_start)
  ),
  trend_rollup as (
    select
      date_trunc(p_granularity, c.launched_at at time zone 'UTC')::date as bucket_start,
      count(*)::bigint as campaign_count,
      coalesce(sum(c.quantity_total), 0)::bigint as total_quantity,
      coalesce(sum(c.tasks_submitted), 0)::bigint as tasks_submitted,
      coalesce(sum(c.approved), 0)::bigint as approved,
      coalesce(sum(c.rejected), 0)::bigint as rejected,
      coalesce(sum(c.awaiting_review), 0)::bigint as awaiting_review,
      coalesce(sum(c.budget_total), 0::numeric) as total_spend
    from campaign_metrics c
    group by 1
  ),
  network_rollup as (
    select
      c.network_name,
      count(*)::bigint as campaign_count,
      coalesce(sum(c.quantity_total), 0)::bigint as total_quantity,
      coalesce(sum(c.tasks_submitted), 0)::bigint as tasks_submitted,
      coalesce(sum(c.approved), 0)::bigint as approved,
      coalesce(sum(c.rejected), 0)::bigint as rejected,
      coalesce(sum(c.awaiting_review), 0)::bigint as awaiting_review,
      coalesce(sum(c.budget_total), 0::numeric) as total_spend
    from campaign_metrics c
    group by c.network_name
  )
  select jsonb_build_object(
    'from', p_from::text,
    'to', p_to::text,
    'granularity', p_granularity,
    'summary', jsonb_build_object(
      'campaign_count', cs.campaign_count,
      'active_campaigns', cs.active_campaigns,
      'completed_campaigns', cs.completed_campaigns,
      'cancelled_campaigns', cs.cancelled_campaigns,
      'removed_campaigns', cs.removed_campaigns,
      'total_quantity', cs.total_quantity,
      'tasks_submitted', cs.tasks_submitted,
      'approved', cs.approved,
      'rejected', cs.rejected,
      'awaiting_review', cs.awaiting_review,
      'total_spend', cs.total_spend::text,
      'fulfillment_rate_percent',
        case when cs.total_quantity = 0 then null::numeric
          else least(100::numeric, round(100.0 * cs.tasks_submitted / cs.total_quantity, 2))
        end,
      'approval_rate_percent',
        case when cs.approved + cs.rejected = 0 then null::numeric
          else round(100.0 * cs.approved / (cs.approved + cs.rejected), 2)
        end
    ),
    'trend', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'bucket_start', bs.bucket_start::text,
          'campaign_count', coalesce(tr.campaign_count, 0::bigint),
          'total_quantity', coalesce(tr.total_quantity, 0::bigint),
          'tasks_submitted', coalesce(tr.tasks_submitted, 0::bigint),
          'approved', coalesce(tr.approved, 0::bigint),
          'rejected', coalesce(tr.rejected, 0::bigint),
          'awaiting_review', coalesce(tr.awaiting_review, 0::bigint),
          'total_spend', coalesce(tr.total_spend, 0::numeric)::text
        )
        order by bs.bucket_start
      )
      from bucket_series bs
      left join trend_rollup tr using (bucket_start)
    ), '[]'::jsonb),
    'network_breakdown', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'network_name', nr.network_name,
          'campaign_count', nr.campaign_count,
          'total_quantity', nr.total_quantity,
          'tasks_submitted', nr.tasks_submitted,
          'approved', nr.approved,
          'rejected', nr.rejected,
          'awaiting_review', nr.awaiting_review,
          'total_spend', nr.total_spend::text,
          'fulfillment_rate_percent',
            case when nr.total_quantity = 0 then null::numeric
              else least(100::numeric, round(100.0 * nr.tasks_submitted / nr.total_quantity, 2))
            end
        )
        order by nr.total_spend desc, nr.network_name
      )
      from network_rollup nr
    ), '[]'::jsonb),
    'recent_campaigns', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', recent.id,
          'campaign_code', recent.campaign_code,
          'campaign_type', recent.campaign_type,
          'status', recent.status,
          'network_name', recent.network_name,
          'service_name', recent.service_name,
          'launched_at', recent.launched_at,
          'quantity_total', recent.quantity_total,
          'tasks_submitted', recent.tasks_submitted,
          'approved', recent.approved,
          'rejected', recent.rejected,
          'awaiting_review', recent.awaiting_review,
          'budget_total', recent.budget_total::text,
          'fulfillment_rate_percent', recent.fulfillment_rate_percent
        )
        order by recent.launched_at desc, recent.id desc
      )
      from (
        select *
        from campaign_metrics
        order by launched_at desc, id desc
        limit 10
      ) recent
    ), '[]'::jsonb)
  )
  into v_result
  from campaign_summary cs;

  return v_result;
end;
$$;

revoke all on function private.get_my_advertiser_analytics_internal(date, date, text)
  from public, anon, authenticated, service_role;
grant execute on function private.get_my_advertiser_analytics_internal(date, date, text)
  to authenticated;

comment on function private.get_my_advertiser_analytics_internal(date, date, text) is
  'Private aggregate-only advertiser analytics. SECURITY DEFINER solely to count task submissions without granting advertisers raw proof-row access; derives the owner from auth.uid(), scopes every campaign to advertiser_id, and returns only aggregate metrics and sanitized campaign summaries.';

create or replace function public.get_my_advertiser_analytics(
  p_from date,
  p_to date,
  p_granularity text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select private.get_my_advertiser_analytics_internal(p_from, p_to, p_granularity);
$$;

revoke all on function public.get_my_advertiser_analytics(date, date, text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_advertiser_analytics(date, date, text)
  to authenticated;

comment on function public.get_my_advertiser_analytics(date, date, text) is
  'Authenticated read-only advertiser analytics RPC. SECURITY INVOKER wrapper; owner identity is derived from auth.uid() in a private aggregate helper, no advertiser/user ID accepted, and no raw task proof rows are exposed.';
