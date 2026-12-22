-- Phase 14.5 — Admin Session Review & Role Activity Audit.
-- Read-only review. No session is revoked and no token is returned.

begin;

insert into public.admin_permissions(code, section, description)
values (
  'admin_security.sessions_view',
  'admin_security',
  'Review active sessions for current Admin accounts (Super Admin only).'
)
on conflict (code) do update
set section = excluded.section,
    description = excluded.description;

insert into public.admin_role_permissions(role_id, permission_id)
select r.id, p.id
from public.admin_roles r
cross join public.admin_permissions p
where r.code = 'super_admin'
  and p.code = 'admin_security.sessions_view'
on conflict (role_id, permission_id) do nothing;

create or replace view public.admin_security_role_audit_view
with (security_invoker = true)
as
select
  a.id,
  a.created_at,
  a.admin_user_id,
  a.admin_role_codes,
  a.action,
  a.target_entity_type,
  a.target_entity_id,
  nullif(a.request_metadata ->> 'changeReason', '') as change_reason,
  jsonb_strip_nulls(jsonb_build_object(
    'user_id', a.before_data ->> 'user_id',
    'role_id', a.before_data ->> 'role_id',
    'permission_id', a.before_data ->> 'permission_id',
    'code', a.before_data ->> 'code',
    'name', a.before_data ->> 'name',
    'is_system', a.before_data ->> 'is_system'
  )) as before_summary,
  jsonb_strip_nulls(jsonb_build_object(
    'user_id', a.after_data ->> 'user_id',
    'role_id', a.after_data ->> 'role_id',
    'permission_id', a.after_data ->> 'permission_id',
    'code', a.after_data ->> 'code',
    'name', a.after_data ->> 'name',
    'is_system', a.after_data ->> 'is_system'
  )) as after_summary
from public.admin_activity_logs a
where a.target_entity_type in ('admin_user_roles', 'admin_roles', 'admin_role_permissions');

comment on view public.admin_security_role_audit_view is
  'Permission/RLS-scoped read view for role membership and role-permission audit history. Exposes concise before/after summaries and change reason, not raw request metadata or full snapshots.';

revoke all on public.admin_security_role_audit_view from public, anon;
grant select on public.admin_security_role_audit_view to authenticated;

create or replace function private.admin_security_session_review(
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := private.require_admin_permission('admin_security.sessions_view');
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := coalesce(p_offset, 0);
  v_result jsonb;
begin
  if not private.is_super_admin() then
    raise exception 'only_super_admin_can_review_admin_sessions'
      using errcode = 'insufficient_privilege';
  end if;
  if v_offset < 0 or v_offset > 100000 then
    raise exception 'invalid_admin_session_review_offset'
      using errcode = 'check_violation';
  end if;

  with admin_sessions as (
    select
      s.id,
      s.user_id,
      p.username,
      role_data.role_codes,
      s.created_at,
      coalesce(s.refreshed_at at time zone 'UTC', s.updated_at) as last_refreshed_at,
      s.not_after,
      s.aal::text as aal,
      case
        when s.ip is null then null
        when family(s.ip) = 4 then host(set_masklen(s.ip, 24)) || '/24'
        else host(set_masklen(s.ip, 64)) || '/64'
      end as ip_prefix,
      left(coalesce(s.user_agent, ''), 160) as user_agent,
      coalesce(auth.jwt() ->> 'session_id', '') = s.id::text as is_current_session,
      case
        when s.not_after is null then 'no_limit'
        when s.not_after <= now() then 'past_limit'
        else 'within_limit'
      end as session_limit_state
    from auth.sessions s
    left join public.profiles p on p.id = s.user_id
    cross join lateral (
      select coalesce(array_agg(r.code order by r.code), array[]::text[]) as role_codes
      from public.admin_user_roles ur
      join public.admin_roles r on r.id = ur.role_id
      where ur.user_id = s.user_id
    ) role_data
    where exists (
      select 1
      from public.admin_user_roles ur
      where ur.user_id = s.user_id
    )
  ),
  page as (
    select *
    from admin_sessions
    order by last_refreshed_at desc nulls last, created_at desc nulls last
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'items',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'username', username,
          'role_codes', role_codes,
          'created_at', created_at,
          'last_refreshed_at', last_refreshed_at,
          'not_after', not_after,
          'aal', aal,
          'ip_prefix', ip_prefix,
          'user_agent', user_agent,
          'is_current_session', is_current_session,
          'session_limit_state', session_limit_state
        )
        order by last_refreshed_at desc nulls last, created_at desc nulls last
      )
      from page
    ), '[]'::jsonb),
    'total_count', (select count(*) from admin_sessions),
    'limit', v_limit,
    'offset', v_offset
  )
  into v_result;

  return v_result;
end;
$function$;

comment on function private.admin_security_session_review(integer, integer) is
  'Super Admin-only read API for current Admin sessions. Returns masked IP prefixes and truncated user agents; never returns access or refresh tokens.';

grant usage on schema private to authenticated;
revoke all on function private.admin_security_session_review(integer, integer) from public, anon, authenticated, service_role;
grant execute on function private.admin_security_session_review(integer, integer) to authenticated;

create or replace function public.admin_security_session_review(
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  return private.admin_security_session_review(p_limit, p_offset);
end;
$function$;

revoke all on function public.admin_security_session_review(integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.admin_security_session_review(integer, integer) to authenticated;

comment on function public.admin_security_session_review(integer, integer) is
  'SECURITY INVOKER wrapper for the Super Admin-only, read-only Admin session review RPC.';

commit;
