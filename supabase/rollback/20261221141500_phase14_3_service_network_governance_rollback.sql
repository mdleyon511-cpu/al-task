
-- Phase 14.3 rollback — restores the prior RPC signature and pre-phase permissions.
drop function if exists public.admin_save_network_configuration(uuid,boolean,integer,smallint,text);
drop function if exists public.admin_create_service(text,text,text,text,numeric,numeric,text);
drop function if exists public.admin_save_service_settings(uuid,text,text,boolean,text);
drop function if exists public.admin_update_service_prices(uuid,numeric,numeric,text);
drop function if exists public.admin_save_instruction_template(uuid,text,text,text);

create or replace function public.admin_save_instruction_template(p_service_id uuid,p_title text,p_instructions text)
returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('services.manage');
  v_title text := btrim(coalesce(p_title,''));
  v_text text := btrim(coalesce(p_instructions,''));
  v_current public.service_instruction_templates%rowtype;
  v_id uuid;
begin
  if v_title='' or v_text='' then raise exception 'template_title_and_instructions_required' using errcode='check_violation'; end if;
  perform 1 from public.services where id=p_service_id for no key update;
  if not found then raise exception 'service_not_found' using errcode='no_data_found'; end if;
  select * into v_current from public.service_instruction_templates where service_id=p_service_id and is_active;
  if found and v_current.title=v_title and v_current.instructions=v_text then return v_current.id; end if;
  update public.service_instruction_templates set is_active=false where service_id=p_service_id and is_active;
  insert into public.service_instruction_templates(service_id,title,instructions,is_active,created_by)
    values(p_service_id,v_title,v_text,true,v_admin) returning id into v_id;
  return v_id;
end;
$function$;

create or replace function private.audit_admin_change()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare
  v_row jsonb := to_jsonb(coalesce(new,old));
  v_key text;
begin
  if (select auth.uid()) is null or not private.is_admin() then return coalesce(new,old); end if;
  v_key := coalesce(v_row->>'id',v_row->>'key',v_row->>'campaign_id',(v_row->>'role_id')||':'||(v_row->>'permission_id'));
  perform private.log_admin_activity(lower(tg_op)||'_'||tg_table_name,tg_table_name,v_key,
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new,old);
end;
$function$;

drop policy if exists services_update on public.services;
create policy services_update on public.services for update to authenticated
using ((select private.has_any_admin_permission(array['services.manage','rewards.manage'])))
with check ((select private.has_any_admin_permission(array['services.manage','rewards.manage'])));

revoke all privileges on table public.networks from authenticated;
grant select,insert,update on table public.networks to authenticated;
revoke all privileges on table public.services from authenticated;
grant select,insert,update on table public.services to authenticated;
revoke all privileges on table public.service_instruction_templates from authenticated;

delete from public.admin_role_permissions rp using public.admin_roles r, public.admin_permissions p
where rp.role_id=r.id and rp.permission_id=p.id and r.code='finance_admin'
and p.code in ('services.view','rewards.manage');

grant execute on function public.admin_save_instruction_template(uuid,text,text) to authenticated;
revoke all on function public.admin_save_instruction_template(uuid,text,text) from public,anon;
