-- Phase 12.3: expose each worker's earned/revoked achievement history.
-- Keep SECURITY INVOKER and rely on the existing owner-scoped user_achievements RLS.
-- An inactive definition is visible only when the caller owns a history row for it.

drop policy if exists ad_select on public.achievement_definitions;

create policy ad_select on public.achievement_definitions
  for select to authenticated
  using (
    is_active
    or exists (
      select 1
      from public.user_achievements ua
      where ua.user_id = (select auth.uid())
        and ua.achievement_id = achievement_definitions.id
    )
    or (select private.has_any_admin_permission(array['rewards.view', 'rewards.manage']))
  );

comment on policy ad_select on public.achievement_definitions is
  'Workers see active definitions plus inactive definitions referenced by their own achievement history; rewards admins retain permission-scoped access.';

create or replace function public.get_my_achievement_history()
returns table (
  user_achievement_id uuid,
  achievement_id uuid,
  code text,
  achievement_type text,
  threshold numeric,
  name text,
  description text,
  sort_order integer,
  status public.achievement_status,
  earned_at timestamptz,
  revoked_at timestamptz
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
  select
    ua.id,
    d.id,
    d.code,
    d.achievement_type::text,
    d.threshold,
    d.name,
    d.description,
    d.sort_order,
    ua.status,
    ua.earned_at,
    ua.revoked_at
  from public.user_achievements ua
  join public.achievement_definitions d on d.id = ua.achievement_id
  where ua.user_id = v_user_id
  order by ua.earned_at desc, d.sort_order, d.code;
end;
$$;

revoke all on function public.get_my_achievement_history() from public, anon, authenticated, service_role;
grant execute on function public.get_my_achievement_history() to authenticated;

comment on function public.get_my_achievement_history() is
  'Read-only authenticated worker history RPC (SECURITY INVOKER). Returns only the caller own earned/revoked achievement rows and their definition metadata under existing RLS.';
