-- Phase 14.4 follow-up — keep role-definition governance exclusive to Super Admin.
-- The Phase 14.4 migration is already applied; this additive replacement hardens
-- the role-permission RPC so admin_security.roles_manage cannot be granted to custom roles.

begin;

create or replace function private.admin_set_role_permission(
  p_role_id uuid,
  p_permission_code text,
  p_enabled boolean,
  p_change_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('admin_security.roles_manage');
  v_role public.admin_roles%rowtype;
  v_permission_id uuid;
  v_reason text := btrim(coalesce(p_change_reason, ''));
  v_exists boolean;
begin
  if not private.is_super_admin() then
    raise exception 'only_super_admin_can_manage_role_permissions' using errcode = 'insufficient_privilege';
  end if;
  if p_role_id is null or p_enabled is null
     or char_length(v_reason) not between 8 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_role_permission_change' using errcode = 'check_violation';
  end if;

  select * into v_role from public.admin_roles where id = p_role_id for update;
  if not found then
    raise exception 'admin_role_not_found' using errcode = 'no_data_found';
  end if;
  if v_role.code = 'super_admin' then
    raise exception 'super_admin_permissions_immutable' using errcode = 'restrict_violation';
  end if;
  if exists (
    select 1 from public.admin_user_roles
     where user_id = v_admin and role_id = p_role_id
  ) then
    raise exception 'cannot_change_permissions_for_assigned_role' using errcode = 'insufficient_privilege';
  end if;

  if lower(btrim(coalesce(p_permission_code, ''))) = 'admin_security.roles_manage' then
    raise exception 'super_admin_only_role_management_permission' using errcode = 'restrict_violation';
  end if;

  select id into v_permission_id
    from public.admin_permissions
   where code = lower(btrim(coalesce(p_permission_code, '')));
  if v_permission_id is null then
    raise exception 'admin_permission_not_found' using errcode = 'no_data_found';
  end if;

  select exists (
    select 1 from public.admin_role_permissions
     where role_id = p_role_id and permission_id = v_permission_id
  ) into v_exists;
  if v_exists = p_enabled then
    return;
  end if;

  perform pg_catalog.set_config('app.al_task_admin_security_reason', v_reason, true);
  if p_enabled then
    insert into public.admin_role_permissions(role_id, permission_id)
    values (p_role_id, v_permission_id);
  else
    delete from public.admin_role_permissions
     where role_id = p_role_id and permission_id = v_permission_id;
  end if;
  perform pg_catalog.set_config('app.al_task_admin_security_reason', '', true);
end;
$function$;

comment on function private.admin_set_role_permission(uuid, text, boolean, text) is
  'SECURITY DEFINER, fixed search_path. Super Admin only; reserved admin_security.roles_manage cannot be granted to custom roles.';

commit;
