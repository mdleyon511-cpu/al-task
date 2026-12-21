-- Phase 14.4 rollback.
-- Restores the pre-14.4 direct-write policies and the Phase 14.3 audit trigger.
-- Appended audit records are intentionally retained.

begin;

-- Remove only the Phase 14.4 capability and its Super Admin mapping.
delete from public.admin_role_permissions rp
using public.admin_roles r, public.admin_permissions p
where rp.role_id = r.id and rp.permission_id = p.id
  and r.code = 'super_admin' and p.code = 'admin_security.roles_manage';
delete from public.admin_permissions where code = 'admin_security.roles_manage';

drop trigger if exists admin_user_roles_audit on public.admin_user_roles;

drop function if exists public.admin_assign_role(uuid, text, text);
drop function if exists public.admin_revoke_role(uuid, text, text);
drop function if exists public.admin_create_custom_role(text, text, text, text);
drop function if exists public.admin_delete_custom_role(uuid, text);
drop function if exists public.admin_set_role_permission(uuid, text, boolean, text);

drop function if exists private.admin_assign_role(uuid, text, text);
drop function if exists private.admin_revoke_role(uuid, text, text);
drop function if exists private.admin_create_custom_role(text, text, text, text);
drop function if exists private.admin_delete_custom_role(uuid, text);
drop function if exists private.admin_set_role_permission(uuid, text, boolean, text);

create or replace function private.audit_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_key text;
  v_reason text := nullif(current_setting('app.al_task_service_change_reason', true), '');
begin
  if (select auth.uid()) is null or not private.is_admin() then
    return coalesce(new, old);
  end if;
  v_key := coalesce(
    v_row ->> 'id',
    v_row ->> 'key',
    v_row ->> 'campaign_id',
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

-- Restore the Phase 02 / Phase 03 reason-less assignment RPC signatures.
create function public.admin_assign_role(p_user_id uuid, p_role_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('admin_security.manage');
  v_role public.admin_roles%rowtype;
begin
  select * into v_role from public.admin_roles r where r.code = p_role_code;
  if not found then
    raise exception 'admin_role_not_found' using errcode = 'no_data_found';
  end if;
  if v_role.code = 'super_admin' and not private.is_super_admin() then
    raise exception 'only_super_admin_can_manage_super_admin' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'no_data_found';
  end if;
  insert into public.admin_user_roles (user_id, role_id, assigned_by)
  values (p_user_id, v_role.id, v_admin)
  on conflict (user_id, role_id) do nothing;
  perform private.log_admin_activity('assign_admin_role', 'admin_user_roles', p_user_id::text, null,
    jsonb_build_object('role', v_role.code));
end;
$function$;

create function public.admin_revoke_role(p_user_id uuid, p_role_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('admin_security.manage');
  v_role public.admin_roles%rowtype;
begin
  select * into v_role from public.admin_roles r where r.code = p_role_code;
  if not found then
    raise exception 'admin_role_not_found' using errcode = 'no_data_found';
  end if;
  if v_role.code = 'super_admin' then
    if not private.is_super_admin() then
      raise exception 'only_super_admin_can_manage_super_admin' using errcode = '42501';
    end if;
    perform 1 from public.admin_user_roles aur where aur.role_id = v_role.id for update;
    if (select count(*) from public.admin_user_roles aur where aur.role_id = v_role.id) <= 1 then
      raise exception 'cannot_remove_last_super_admin' using errcode = 'check_violation';
    end if;
  end if;
  delete from public.admin_user_roles aur where aur.user_id = p_user_id and aur.role_id = v_role.id;
  perform private.log_admin_activity('revoke_admin_role', 'admin_user_roles', p_user_id::text,
    jsonb_build_object('role', v_role.code), null);
end;
$function$;

-- Restore the exact pre-Phase 14.4 write surface (still protected by the original RLS policies).
grant insert (role_id, permission_id) on table public.admin_role_permissions to authenticated;
grant delete on table public.admin_role_permissions to authenticated;
grant insert (code, name, description) on table public.admin_roles to authenticated;
grant update (name, description) on table public.admin_roles to authenticated;
grant delete on table public.admin_roles to authenticated;

create policy admin_role_permissions_insert on public.admin_role_permissions
for insert to authenticated
with check ((select private.is_super_admin()));

create policy admin_role_permissions_delete on public.admin_role_permissions
for delete to authenticated
using ((select private.is_super_admin()));

create policy admin_roles_insert on public.admin_roles
for insert to authenticated
with check ((select private.has_admin_permission('admin_security.manage')));

create policy admin_roles_update on public.admin_roles
for update to authenticated
using ((select private.has_admin_permission('admin_security.manage')))
with check ((select private.has_admin_permission('admin_security.manage')));

create policy admin_roles_delete on public.admin_roles
for delete to authenticated
using ((select private.has_admin_permission('admin_security.manage')));

revoke all on function public.admin_assign_role(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_revoke_role(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_assign_role(uuid, text) to authenticated;
grant execute on function public.admin_revoke_role(uuid, text) to authenticated;

commit;
