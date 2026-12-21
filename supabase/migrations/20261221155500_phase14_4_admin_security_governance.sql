-- Phase 14.4 — Admin Security & Permission Governance.
-- Admin membership and permission mutations are reason-bearing, database-authorized RPCs only.
-- This migration does not create or assign any Admin or Super Admin account.

begin;

-- Preserve the existing Phase 14.3 reason-aware audit trigger while adding the
-- security-management reason context used by this phase.
create or replace function private.audit_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_key text;
  v_reason text := coalesce(
    nullif(current_setting('app.al_task_admin_security_reason', true), ''),
    nullif(current_setting('app.al_task_service_change_reason', true), '')
  );
begin
  if (select auth.uid()) is null or not private.is_admin() then
    return coalesce(new, old);
  end if;

  v_key := coalesce(
    v_row ->> 'id',
    v_row ->> 'key',
    v_row ->> 'campaign_id',
    case when tg_table_name = 'admin_user_roles'
      then coalesce(v_row ->> 'user_id', '') || ':' || coalesce(v_row ->> 'role_id', '')
      else null
    end,
    (v_row ->> 'role_id') || ':' || (v_row ->> 'permission_id')
  );

  perform private.log_admin_activity(
    lower(tg_op) || '_' || tg_table_name,
    tg_table_name,
    v_key,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    jsonb_strip_nulls(jsonb_build_object('changeReason', v_reason))
  );
  return coalesce(new, old);
end;
$function$;

-- A dedicated UI permission separates Super Admin-only role-map governance
-- from ordinary Admin membership assignment/revocation. No user membership is added.
insert into public.admin_permissions(code, section, description)
values ('admin_security.roles_manage', 'admin_security', 'Create/delete custom roles and edit role permissions (Super Admin only)')
on conflict (code) do update
set section = excluded.section, description = excluded.description;

insert into public.admin_role_permissions(role_id, permission_id)
select r.id, p.id
from public.admin_roles r
cross join public.admin_permissions p
where r.code = 'super_admin' and p.code = 'admin_security.roles_manage'
on conflict (role_id, permission_id) do nothing;

-- Stop all direct API-role writes to role and permission catalogues.
-- Reads remain available to Admin users under the existing RLS policies.
revoke all privileges on table public.admin_user_roles from public, anon, authenticated;
grant select on table public.admin_user_roles to authenticated;

revoke all privileges on table public.admin_role_permissions from public, anon, authenticated;
grant select on table public.admin_role_permissions to authenticated;

revoke all privileges on table public.admin_roles from public, anon, authenticated;
grant select on table public.admin_roles to authenticated;

revoke all privileges on table public.admin_permissions from public, anon, authenticated;
grant select on table public.admin_permissions to authenticated;

drop policy if exists admin_role_permissions_insert on public.admin_role_permissions;
drop policy if exists admin_role_permissions_delete on public.admin_role_permissions;
drop policy if exists admin_roles_insert on public.admin_roles;
drop policy if exists admin_roles_update on public.admin_roles;
drop policy if exists admin_roles_delete on public.admin_roles;

-- Role membership had no row trigger: add an immutable audit record for both
-- assignment and revocation. BEFORE DELETE means self-removal cannot hide the
-- actor from the is_admin() check before the audit entry is written.
drop trigger if exists admin_user_roles_audit on public.admin_user_roles;
create trigger admin_user_roles_audit
before insert or delete on public.admin_user_roles
for each row execute function private.audit_admin_change();

-- Rebuild the role-assignment RPCs with mandatory internal reason, no self-assignment,
-- and a role-row lock that serializes Super Admin assignment/revocation.
drop function if exists public.admin_assign_role(uuid, text);
drop function if exists public.admin_revoke_role(uuid, text);

create function private.admin_assign_role(
  p_user_id uuid,
  p_role_code text,
  p_change_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('admin_security.manage');
  v_role public.admin_roles%rowtype;
  v_status public.account_status;
  v_reason text := btrim(coalesce(p_change_reason, ''));
begin
  if char_length(v_reason) not between 8 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_change_reason' using errcode = 'check_violation';
  end if;
  if p_user_id is null then
    raise exception 'user_not_found' using errcode = 'no_data_found';
  end if;
  if p_user_id = v_admin then
    raise exception 'cannot_assign_admin_role_to_self' using errcode = 'insufficient_privilege';
  end if;

  select * into v_role
    from public.admin_roles
   where code = lower(btrim(coalesce(p_role_code, '')))
   for update;
  if not found then
    raise exception 'admin_role_not_found' using errcode = 'no_data_found';
  end if;

  if v_role.code = 'super_admin' and not private.is_super_admin() then
    raise exception 'only_super_admin_can_manage_super_admin' using errcode = 'insufficient_privilege';
  end if;

  select p.account_status into v_status
    from public.profiles p
   where p.id = p_user_id;
  if not found then
    raise exception 'user_not_found' using errcode = 'no_data_found';
  end if;
  if v_status <> 'active' then
    raise exception 'admin_target_account_not_active' using errcode = 'restrict_violation';
  end if;

  perform pg_catalog.set_config('app.al_task_admin_security_reason', v_reason, true);
  insert into public.admin_user_roles (user_id, role_id, assigned_by)
  values (p_user_id, v_role.id, v_admin);
  perform pg_catalog.set_config('app.al_task_admin_security_reason', '', true);
end;
$function$;

create function private.admin_revoke_role(
  p_user_id uuid,
  p_role_code text,
  p_change_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('admin_security.manage');
  v_role public.admin_roles%rowtype;
  v_members integer;
  v_reason text := btrim(coalesce(p_change_reason, ''));
begin
  if char_length(v_reason) not between 8 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_change_reason' using errcode = 'check_violation';
  end if;
  if p_user_id is null then
    raise exception 'user_not_found' using errcode = 'no_data_found';
  end if;

  select * into v_role
    from public.admin_roles
   where code = lower(btrim(coalesce(p_role_code, '')))
   for update;
  if not found then
    raise exception 'admin_role_not_found' using errcode = 'no_data_found';
  end if;

  if v_role.code = 'super_admin' then
    if not private.is_super_admin() then
      raise exception 'only_super_admin_can_manage_super_admin' using errcode = 'insufficient_privilege';
    end if;
    -- The role-row lock serializes every Super Admin assignment/revocation.
    select count(*) into v_members
      from public.admin_user_roles
     where role_id = v_role.id;
    if v_members <= 1 then
      raise exception 'cannot_remove_last_super_admin' using errcode = 'restrict_violation';
    end if;
    if p_user_id = v_admin then
      raise exception 'cannot_revoke_own_super_admin_role' using errcode = 'insufficient_privilege';
    end if;
  end if;

  if not exists (
    select 1 from public.admin_user_roles
     where user_id = p_user_id and role_id = v_role.id
  ) then
    raise exception 'admin_role_assignment_not_found' using errcode = 'no_data_found';
  end if;

  perform pg_catalog.set_config('app.al_task_admin_security_reason', v_reason, true);
  delete from public.admin_user_roles
   where user_id = p_user_id and role_id = v_role.id;
  perform pg_catalog.set_config('app.al_task_admin_security_reason', '', true);
end;
$function$;

-- Custom roles can be created/deleted only by a current Super Admin.
-- New roles are always non-system and start with zero permissions and zero members.
create function private.admin_create_custom_role(
  p_code text,
  p_name text,
  p_description text,
  p_change_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('admin_security.roles_manage');
  v_id uuid;
  v_code text := lower(btrim(coalesce(p_code, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_description text := btrim(coalesce(p_description, ''));
  v_reason text := btrim(coalesce(p_change_reason, ''));
begin
  if not private.is_super_admin() then
    raise exception 'only_super_admin_can_manage_custom_roles' using errcode = 'insufficient_privilege';
  end if;
  if char_length(v_reason) not between 8 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_change_reason' using errcode = 'check_violation';
  end if;
  if v_code !~ '^[a-z][a-z0-9_]{2,40}$'
     or v_code in ('super_admin', 'finance_admin', 'support_admin', 'moderator')
     or char_length(v_name) not between 3 and 80
     or char_length(v_description) not between 8 and 500
     or v_name ~ '[[:cntrl:]]' or v_description ~ '[[:cntrl:]]' then
    raise exception 'invalid_custom_admin_role' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.admin_roles where code = v_code) then
    raise exception 'admin_role_already_exists' using errcode = 'unique_violation';
  end if;

  perform pg_catalog.set_config('app.al_task_admin_security_reason', v_reason, true);
  insert into public.admin_roles(code, name, description, is_system)
  values (v_code, v_name, v_description, false)
  returning id into v_id;
  perform pg_catalog.set_config('app.al_task_admin_security_reason', '', true);
  return v_id;
end;
$function$;

create function private.admin_delete_custom_role(
  p_role_id uuid,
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
  v_reason text := btrim(coalesce(p_change_reason, ''));
begin
  if not private.is_super_admin() then
    raise exception 'only_super_admin_can_manage_custom_roles' using errcode = 'insufficient_privilege';
  end if;
  if p_role_id is null or char_length(v_reason) not between 8 and 500 or v_reason ~ '[[:cntrl:]]' then
    raise exception 'invalid_custom_admin_role_or_reason' using errcode = 'check_violation';
  end if;

  select * into v_role from public.admin_roles where id = p_role_id for update;
  if not found then
    raise exception 'admin_role_not_found' using errcode = 'no_data_found';
  end if;
  if v_role.is_system then
    raise exception 'system_admin_role_immutable' using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from public.admin_user_roles where role_id = p_role_id) then
    raise exception 'admin_role_has_members' using errcode = 'restrict_violation';
  end if;

  perform pg_catalog.set_config('app.al_task_admin_security_reason', v_reason, true);
  delete from public.admin_roles where id = p_role_id;
  perform pg_catalog.set_config('app.al_task_admin_security_reason', '', true);
end;
$function$;

-- Permission maps are protected independently from role assignment. An actor
-- cannot edit a role they currently hold, and the implicit-all Super Admin role
-- is permanently immutable.
create function private.admin_set_role_permission(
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

-- Privileged implementations stay in the non-exposed private schema.
-- The public API consists only of SECURITY INVOKER wrappers.
grant usage on schema private to authenticated;

revoke all on function private.admin_assign_role(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function private.admin_revoke_role(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function private.admin_create_custom_role(text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function private.admin_delete_custom_role(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.admin_set_role_permission(uuid, text, boolean, text) from public, anon, authenticated, service_role;

grant execute on function private.admin_assign_role(uuid, text, text) to authenticated;
grant execute on function private.admin_revoke_role(uuid, text, text) to authenticated;
grant execute on function private.admin_create_custom_role(text, text, text, text) to authenticated;
grant execute on function private.admin_delete_custom_role(uuid, text) to authenticated;
grant execute on function private.admin_set_role_permission(uuid, text, boolean, text) to authenticated;

create function public.admin_assign_role(p_user_id uuid, p_role_code text, p_change_reason text)
returns void language plpgsql security invoker set search_path = ''
as $function$
begin
  perform private.admin_assign_role(p_user_id, p_role_code, p_change_reason);
end;
$function$;

create function public.admin_revoke_role(p_user_id uuid, p_role_code text, p_change_reason text)
returns void language plpgsql security invoker set search_path = ''
as $function$
begin
  perform private.admin_revoke_role(p_user_id, p_role_code, p_change_reason);
end;
$function$;

create function public.admin_create_custom_role(p_code text, p_name text, p_description text, p_change_reason text)
returns uuid language plpgsql security invoker set search_path = ''
as $function$
begin
  return private.admin_create_custom_role(p_code, p_name, p_description, p_change_reason);
end;
$function$;

create function public.admin_delete_custom_role(p_role_id uuid, p_change_reason text)
returns void language plpgsql security invoker set search_path = ''
as $function$
begin
  perform private.admin_delete_custom_role(p_role_id, p_change_reason);
end;
$function$;

create function public.admin_set_role_permission(p_role_id uuid, p_permission_code text, p_enabled boolean, p_change_reason text)
returns void language plpgsql security invoker set search_path = ''
as $function$
begin
  perform private.admin_set_role_permission(p_role_id, p_permission_code, p_enabled, p_change_reason);
end;
$function$;

revoke all on function public.admin_assign_role(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_revoke_role(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_create_custom_role(text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_delete_custom_role(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_set_role_permission(uuid, text, boolean, text) from public, anon, authenticated, service_role;

grant execute on function public.admin_assign_role(uuid, text, text) to authenticated;
grant execute on function public.admin_revoke_role(uuid, text, text) to authenticated;
grant execute on function public.admin_create_custom_role(text, text, text, text) to authenticated;
grant execute on function public.admin_delete_custom_role(uuid, text) to authenticated;
grant execute on function public.admin_set_role_permission(uuid, text, boolean, text) to authenticated;

comment on function public.admin_assign_role(uuid, text, text) is
  'SECURITY INVOKER RPC wrapper. The private implementation assigns a non-self Admin membership with a mandatory reason; Super Admin assignment is restricted to a current Super Admin.';
comment on function public.admin_revoke_role(uuid, text, text) is
  'SECURITY INVOKER RPC wrapper. The private implementation revokes an Admin membership with a mandatory reason; only a Super Admin may revoke a Super Admin and the final Super Admin is protected under a role-row lock.';
comment on function public.admin_create_custom_role(text, text, text, text) is
  'SECURITY INVOKER RPC wrapper. The private implementation creates a non-system custom role with no members or permissions; Super Admin only.';
comment on function public.admin_delete_custom_role(uuid, text) is
  'SECURITY INVOKER RPC wrapper. The private implementation deletes only an unassigned non-system role with a mandatory reason; Super Admin only.';
comment on function public.admin_set_role_permission(uuid, text, boolean, text) is
  'SECURITY INVOKER RPC wrapper. The private implementation changes one permission on a role not held by the caller; Super Admin permissions are immutable.';

commit;
