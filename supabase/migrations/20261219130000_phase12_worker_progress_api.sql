-- Phase 12.2: authenticated worker progress read API.
-- Every source table is read under the caller's privileges and existing RLS.
-- No caller-supplied user ID, service role, writes, or achievement unlock decisions.

create or replace function public.get_my_worker_progress()
returns table (
  total_submitted bigint,
  approved_tasks bigint,
  rejected_tasks bigint,
  awaiting_review bigint,
  approval_rate_percent numeric,
  lifetime_earnings text,
  task_milestones jsonb,
  earnings_milestones jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  return query
  with task_totals as (
    select
      count(*)::bigint as total_submitted,
      count(*) filter (where s.status = 'paid')::bigint as approved_tasks,
      count(*) filter (where s.status = 'rejected')::bigint as rejected_tasks,
      count(*) filter (where s.status in ('in_queue', 'pending'))::bigint as awaiting_review
    from public.task_submissions s
    where s.worker_id = v_user_id
  ),
  earnings as (
    select coalesce(
      (select w.total_earned from public.wallets w where w.user_id = v_user_id),
      0::numeric
    )::numeric as total_earned
  ),
  milestone_progress as (
    select
      d.id,
      d.code,
      d.achievement_type::text as achievement_type,
      d.threshold,
      d.name,
      d.description,
      d.sort_order,
      case
        when d.achievement_type = 'tasks_completed' then t.approved_tasks::numeric
        when d.achievement_type = 'earnings' then e.total_earned
        else 0::numeric
      end as current_value
    from public.achievement_definitions d
    cross join task_totals t
    cross join earnings e
    where d.is_active
  )
  select
    t.total_submitted,
    t.approved_tasks,
    t.rejected_tasks,
    t.awaiting_review,
    case
      when t.total_submitted = 0 then null::numeric
      else round(100.0 * t.approved_tasks / t.total_submitted, 2)
    end as approval_rate_percent,
    e.total_earned::text as lifetime_earnings,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'code', p.code,
          'type', p.achievement_type,
          'name', p.name,
          'description', p.description,
          'sort_order', p.sort_order,
          'current_value', p.current_value::text,
          'threshold', p.threshold::text,
          'remaining', greatest(p.threshold - p.current_value, 0::numeric)::text,
          'progress_percent',
            case
              when p.threshold <= 0 then 0::numeric
              else least(100::numeric, round(100.0 * p.current_value / p.threshold, 2))
            end
        )
        order by p.sort_order, p.code
      )
      from milestone_progress p
      where p.achievement_type = 'tasks_completed'
    ), '[]'::jsonb) as task_milestones,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'code', p.code,
          'type', p.achievement_type,
          'name', p.name,
          'description', p.description,
          'sort_order', p.sort_order,
          'current_value', p.current_value::text,
          'threshold', p.threshold::text,
          'remaining', greatest(p.threshold - p.current_value, 0::numeric)::text,
          'progress_percent',
            case
              when p.threshold <= 0 then 0::numeric
              else least(100::numeric, round(100.0 * p.current_value / p.threshold, 2))
            end
        )
        order by p.sort_order, p.code
      )
      from milestone_progress p
      where p.achievement_type = 'earnings'
    ), '[]'::jsonb) as earnings_milestones
  from task_totals t
  cross join earnings e;
end;
$$;

revoke all on function public.get_my_worker_progress() from public, anon, authenticated, service_role;
grant execute on function public.get_my_worker_progress() to authenticated;

comment on function public.get_my_worker_progress() is
  'RPC (authenticated, SECURITY INVOKER): returns the caller own submission metrics, worker-reward lifetime earnings and progress against active achievement definitions. Existing RLS remains enforced; it does not award or unlock achievements.';
