-- Phase 12.1: restore the worker statistics RPC used by /worker/my-tasks.
-- This is a narrow forward-only repair. It does not recreate or alter the existing
-- achievements tables, milestone definitions, award function, or Phase 06 bundles.
--
-- SECURITY INVOKER is intentional: task_submissions RLS remains the data boundary.
-- The caller cannot supply another worker ID; the identity comes only from auth.uid().

create or replace function public.get_my_worker_stats()
returns table (
  total_submitted bigint,
  approved bigint,
  rejected bigint,
  awaiting_review bigint,
  approval_rate_percent numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    count(*)::bigint,
    count(*) filter (where s.status = 'paid')::bigint,
    count(*) filter (where s.status = 'rejected')::bigint,
    count(*) filter (where s.status in ('in_queue', 'pending'))::bigint,
    case
      when count(*) = 0 then null::numeric
      else round(
        100.0 * count(*) filter (where s.status = 'paid') / count(*),
        2
      )
    end
  from public.task_submissions s
  where s.worker_id = (select auth.uid());
$$;

revoke all on function public.get_my_worker_stats() from public, anon, authenticated;
grant execute on function public.get_my_worker_stats() to authenticated;

comment on function public.get_my_worker_stats() is
  'RPC (authenticated, SECURITY INVOKER): returns the caller own task submission counts and approval rate; task_submissions RLS remains enforced.';
