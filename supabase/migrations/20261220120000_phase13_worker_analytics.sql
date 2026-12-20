-- Phase 13.2: time-range Worker Analytics API.
-- Uses authenticated identity and existing owner-scoped RLS. This function is
-- read-only, SECURITY INVOKER, and never accepts a user/worker ID from callers.

create or replace function public.get_my_worker_analytics(
  p_from date,
  p_to date,
  p_granularity text
)
returns jsonb
language plpgsql
stable
security invoker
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
  bucket_series as (
    select generated.bucket_start::date as bucket_start
    from generate_series(
      date_trunc(p_granularity, p_from::timestamp without time zone),
      date_trunc(p_granularity, p_to::timestamp without time zone),
      v_step
    ) as generated(bucket_start)
  ),
  submission_summary as (
    select
      count(*)::bigint as submitted,
      count(*) filter (where s.status in ('in_queue', 'pending'))::bigint as awaiting_review
    from public.task_submissions s
    cross join bounds b
    where s.worker_id = v_user_id
      and s.submitted_at >= b.starts_at
      and s.submitted_at < b.ends_at
  ),
  review_summary as (
    select
      count(*) filter (where s.status = 'paid')::bigint as approved,
      count(*) filter (where s.status = 'rejected')::bigint as rejected
    from public.task_submissions s
    cross join bounds b
    where s.worker_id = v_user_id
      and s.reviewed_at is not null
      and s.reviewed_at >= b.starts_at
      and s.reviewed_at < b.ends_at
      and s.status in ('paid', 'rejected')
  ),
  earnings_summary as (
    select
      coalesce(sum(t.available_delta), 0::numeric) as earned_units,
      count(*)::bigint as reward_transactions
    from public.wallet_transactions t
    cross join bounds b
    where t.user_id = v_user_id
      and t.transaction_type = 'worker_reward_credit'
      and t.created_at >= b.starts_at
      and t.created_at < b.ends_at
  ),
  submitted_buckets as (
    select
      date_trunc(p_granularity, s.submitted_at at time zone 'UTC')::date as bucket_start,
      count(*)::bigint as submitted,
      count(*) filter (where s.status in ('in_queue', 'pending'))::bigint as awaiting_review
    from public.task_submissions s
    cross join bounds b
    where s.worker_id = v_user_id
      and s.submitted_at >= b.starts_at
      and s.submitted_at < b.ends_at
    group by 1
  ),
  reviewed_buckets as (
    select
      date_trunc(p_granularity, s.reviewed_at at time zone 'UTC')::date as bucket_start,
      count(*) filter (where s.status = 'paid')::bigint as approved,
      count(*) filter (where s.status = 'rejected')::bigint as rejected
    from public.task_submissions s
    cross join bounds b
    where s.worker_id = v_user_id
      and s.reviewed_at is not null
      and s.reviewed_at >= b.starts_at
      and s.reviewed_at < b.ends_at
      and s.status in ('paid', 'rejected')
    group by 1
  ),
  earned_buckets as (
    select
      date_trunc(p_granularity, t.created_at at time zone 'UTC')::date as bucket_start,
      coalesce(sum(t.available_delta), 0::numeric) as earned_units
    from public.wallet_transactions t
    cross join bounds b
    where t.user_id = v_user_id
      and t.transaction_type = 'worker_reward_credit'
      and t.created_at >= b.starts_at
      and t.created_at < b.ends_at
    group by 1
  )
  select jsonb_build_object(
    'from', p_from::text,
    'to', p_to::text,
    'granularity', p_granularity,
    'summary', jsonb_build_object(
      'submitted', ss.submitted,
      'approved', rs.approved,
      'rejected', rs.rejected,
      'awaiting_review', ss.awaiting_review,
      'approval_rate_percent',
        case
          when rs.approved + rs.rejected = 0 then null::numeric
          else round(100.0 * rs.approved / (rs.approved + rs.rejected), 2)
        end,
      'earned_units', es.earned_units::text,
      'reward_transactions', es.reward_transactions
    ),
    'trend', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'bucket_start', bs.bucket_start::text,
          'submitted', coalesce(sb.submitted, 0::bigint),
          'awaiting_review', coalesce(sb.awaiting_review, 0::bigint),
          'approved', coalesce(rb.approved, 0::bigint),
          'rejected', coalesce(rb.rejected, 0::bigint),
          'earned_units', coalesce(eb.earned_units, 0::numeric)::text
        )
        order by bs.bucket_start
      )
      from bucket_series bs
      left join submitted_buckets sb using (bucket_start)
      left join reviewed_buckets rb using (bucket_start)
      left join earned_buckets eb using (bucket_start)
    ), '[]'::jsonb),
    'earnings_history', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', h.id,
          'created_at', h.created_at,
          'amount', h.available_delta::text,
          'description', h.description
        )
        order by h.created_at desc, h.id desc
      )
      from (
        select t.id, t.created_at, t.available_delta, t.description
        from public.wallet_transactions t
        cross join bounds b
        where t.user_id = v_user_id
          and t.transaction_type = 'worker_reward_credit'
          and t.created_at >= b.starts_at
          and t.created_at < b.ends_at
        order by t.created_at desc, t.id desc
        limit 20
      ) h
    ), '[]'::jsonb)
  )
  into v_result
  from submission_summary ss
  cross join review_summary rs
  cross join earnings_summary es;

  return v_result;
end;
$$;

revoke all on function public.get_my_worker_analytics(date, date, text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_worker_analytics(date, date, text)
  to authenticated;

comment on function public.get_my_worker_analytics(date, date, text) is
  'Read-only authenticated Worker Analytics. SECURITY INVOKER; derives identity from auth.uid(), respects owner RLS, returns date-bounded submission/review/reward trends and the latest 20 credited task rewards. Date ranges are limited to 366 inclusive UTC days.';
