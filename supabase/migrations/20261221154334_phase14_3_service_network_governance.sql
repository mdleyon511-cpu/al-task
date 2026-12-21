
-- Phase 14.3 — Service & Network Management Governance.
-- All mutations use reason-bearing, permission-checked RPCs. Campaign snapshots are not rewritten.

create or replace function private.audit_admin_change()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_key text;
  v_reason text := nullif(current_setting('app.al_task_service_change_reason', true), '');
begin
  if (select auth.uid()) is null or not private.is_admin() then return coalesce(new, old); end if;
  v_key := coalesce(v_row ->> 'id', v_row ->> 'key', v_row ->> 'campaign_id',
    (v_row ->> 'role_id') || ':' || (v_row ->> 'permission_id'));
  perform private.log_admin_activity(lower(tg_op) || '_' || tg_table_name, tg_table_name, v_key,
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end,
    jsonb_strip_nulls(jsonb_build_object('changeReason', v_reason)));
  return coalesce(new, old);
end;
$function$;

-- Finance may read the catalogue and change price columns only; it does not get services.manage.
insert into public.admin_role_permissions (role_id, permission_id)
select r.id, p.id from public.admin_roles r
join public.admin_permissions p on p.code in ('services.view','rewards.manage')
where r.code='finance_admin' on conflict do nothing;

-- No direct authenticated table writes. Reads remain governed by existing RLS policies.
revoke all privileges on table public.networks from authenticated;
grant select on table public.networks to authenticated;
revoke all privileges on table public.services from authenticated;
grant select on table public.services to authenticated;
revoke all privileges on table public.service_instruction_templates from authenticated;
grant select on table public.service_instruction_templates to authenticated;

-- rewards.manage alone must never grant broad service UPDATE rights.
drop policy if exists services_update on public.services;
create policy services_update on public.services for update to authenticated
using ((select private.has_admin_permission('services.manage')))
with check ((select private.has_admin_permission('services.manage')));

create or replace function public.admin_save_network_configuration(
  p_network_id uuid, p_is_enabled boolean, p_sort_order integer, p_min_public_posts smallint, p_change_reason text
) returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('networks.manage');
  v_reason text := btrim(coalesce(p_change_reason,''));
  v_current public.networks%rowtype;
begin
  if p_network_id is null or p_is_enabled is null or p_sort_order is null or p_min_public_posts is null
     or p_sort_order not between 0 and 100000 or p_min_public_posts not between 0 and 10 then
    raise exception 'invalid_network_configuration' using errcode='check_violation';
  end if;
  if char_length(v_reason) not between 8 and 500 then
    raise exception 'invalid_change_reason' using errcode='check_violation';
  end if;
  select * into v_current from public.networks where id=p_network_id for update;
  if not found then raise exception 'network_not_found' using errcode='no_data_found'; end if;
  if (v_current.is_enabled, v_current.sort_order, v_current.min_public_posts)
     is not distinct from (p_is_enabled, p_sort_order, p_min_public_posts) then return p_network_id; end if;
  perform pg_catalog.set_config('app.al_task_service_change_reason',v_reason,true);
  update public.networks set is_enabled=p_is_enabled, sort_order=p_sort_order, min_public_posts=p_min_public_posts
  where id=p_network_id;
  perform pg_catalog.set_config('app.al_task_service_change_reason','',true);
  return p_network_id;
end;
$function$;

create or replace function public.admin_create_service(
  p_network_slug text, p_service_name text, p_service_slug text, p_service_category text,
  p_worker_reward_per_1000 numeric, p_platform_commission_per_1000 numeric, p_change_reason text
) returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('services.manage');
  v_network_id uuid; v_service_id uuid;
  v_name text := btrim(coalesce(p_service_name,''));
  v_slug text := lower(btrim(coalesce(p_service_slug,'')));
  v_category text := btrim(coalesce(p_service_category,''));
  v_reason text := btrim(coalesce(p_change_reason,''));
begin
  if char_length(v_reason) not between 8 and 500 then
    raise exception 'invalid_change_reason' using errcode='check_violation';
  end if;
  if char_length(v_name) not between 3 and 120 or v_name ~ '[[:cntrl:]]'
     or char_length(v_category) not between 2 and 60 or v_category ~ '[[:cntrl:]]'
     or v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug)>80 then
    raise exception 'invalid_service_details' using errcode='check_violation';
  end if;
  if p_worker_reward_per_1000 is null or p_platform_commission_per_1000 is null
     or p_worker_reward_per_1000<=0 or p_platform_commission_per_1000<0
     or p_worker_reward_per_1000<>trunc(p_worker_reward_per_1000,4)
     or p_platform_commission_per_1000<>trunc(p_platform_commission_per_1000,4)
     or p_worker_reward_per_1000+p_platform_commission_per_1000>99999999.9999 then
    raise exception 'invalid_service_prices' using errcode='check_violation';
  end if;
  select id into v_network_id from public.networks
  where slug=lower(btrim(coalesce(p_network_slug,''))) and is_enabled for share;
  if v_network_id is null then raise exception 'service_network_unavailable' using errcode='restrict_violation'; end if;

  perform pg_catalog.set_config('app.al_task_service_change_reason',v_reason,true);
  insert into public.services(network_id,service_name,service_slug,service_category,
    advertiser_price_per_1000,worker_reward_per_1000,platform_commission_per_1000,is_enabled)
  values(v_network_id,v_name,v_slug,v_category,
    p_worker_reward_per_1000+p_platform_commission_per_1000,p_worker_reward_per_1000,p_platform_commission_per_1000,false)
  on conflict (network_id,service_slug) do nothing
  returning id into v_service_id;
  perform pg_catalog.set_config('app.al_task_service_change_reason','',true);
  if v_service_id is null then
    raise exception 'service_slug_already_exists' using errcode='unique_violation';
  end if;
  return v_service_id;
end;
$function$;

create or replace function public.admin_save_service_settings(
  p_service_id uuid, p_service_name text, p_service_category text, p_is_enabled boolean, p_change_reason text
) returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('services.manage');
  v_service public.services%rowtype;
  v_name text := btrim(coalesce(p_service_name,''));
  v_category text := btrim(coalesce(p_service_category,''));
  v_reason text := btrim(coalesce(p_change_reason,''));
  v_network_enabled boolean;
begin
  if p_service_id is null or p_is_enabled is null or char_length(v_reason) not between 8 and 500
     or char_length(v_name) not between 3 and 120 or v_name ~ '[[:cntrl:]]'
     or char_length(v_category) not between 2 and 60 or v_category ~ '[[:cntrl:]]' then
    raise exception 'invalid_service_settings' using errcode='check_violation';
  end if;
  select * into v_service from public.services where id=p_service_id for update;
  if not found then raise exception 'service_not_found' using errcode='no_data_found'; end if;
  select is_enabled into v_network_enabled from public.networks where id=v_service.network_id;
  if p_is_enabled and not coalesce(v_network_enabled,false) then
    raise exception 'service_network_is_disabled' using errcode='restrict_violation';
  end if;
  if p_is_enabled and not exists(select 1 from public.service_instruction_templates
    where service_id=p_service_id and is_active) then
    raise exception 'service_active_instruction_required' using errcode='restrict_violation';
  end if;
  if (v_service.service_name,v_service.service_category,v_service.is_enabled)
     is not distinct from (v_name,v_category,p_is_enabled) then return p_service_id; end if;
  perform pg_catalog.set_config('app.al_task_service_change_reason',v_reason,true);
  update public.services set service_name=v_name, service_category=v_category, is_enabled=p_is_enabled
  where id=p_service_id;
  perform pg_catalog.set_config('app.al_task_service_change_reason','',true);
  return p_service_id;
end;
$function$;

create or replace function public.admin_update_service_prices(
  p_service_id uuid, p_worker_reward_per_1000 numeric, p_platform_commission_per_1000 numeric, p_change_reason text
) returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_admin uuid := (select auth.uid());
  v_service public.services%rowtype;
  v_reason text := btrim(coalesce(p_change_reason,''));
begin
  if v_admin is null or not (private.has_admin_permission('services.manage') or private.has_admin_permission('rewards.manage')) then
    raise exception 'not_authorised' using errcode='42501';
  end if;
  if p_service_id is null or char_length(v_reason) not between 8 and 500
     or p_worker_reward_per_1000 is null or p_platform_commission_per_1000 is null
     or p_worker_reward_per_1000<=0 or p_platform_commission_per_1000<0
     or p_worker_reward_per_1000<>trunc(p_worker_reward_per_1000,4)
     or p_platform_commission_per_1000<>trunc(p_platform_commission_per_1000,4)
     or p_worker_reward_per_1000+p_platform_commission_per_1000>99999999.9999 then
    raise exception 'invalid_service_prices_or_reason' using errcode='check_violation';
  end if;
  select * into v_service from public.services where id=p_service_id for update;
  if not found then raise exception 'service_not_found' using errcode='no_data_found'; end if;
  if v_service.worker_reward_per_1000=p_worker_reward_per_1000
     and v_service.platform_commission_per_1000=p_platform_commission_per_1000
     and v_service.advertiser_price_per_1000=p_worker_reward_per_1000+p_platform_commission_per_1000 then
    return p_service_id;
  end if;
  perform pg_catalog.set_config('app.al_task_service_change_reason',v_reason,true);
  update public.services set worker_reward_per_1000=p_worker_reward_per_1000,
    platform_commission_per_1000=p_platform_commission_per_1000,
    advertiser_price_per_1000=p_worker_reward_per_1000+p_platform_commission_per_1000
  where id=p_service_id;
  perform pg_catalog.set_config('app.al_task_service_change_reason','',true);
  return p_service_id;
end;
$function$;

drop function if exists public.admin_save_instruction_template(uuid,text,text);
create or replace function public.admin_save_instruction_template(
  p_service_id uuid, p_title text, p_instructions text, p_change_reason text
) returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_admin uuid := private.require_admin_permission('services.manage');
  v_title text := btrim(coalesce(p_title,''));
  v_text text := btrim(coalesce(p_instructions,''));
  v_reason text := btrim(coalesce(p_change_reason,''));
  v_current public.service_instruction_templates%rowtype;
  v_id uuid;
begin
  if char_length(v_reason) not between 8 and 500
     or char_length(v_title) not between 3 and 120 or v_title ~ '[[:cntrl:]]'
     or char_length(v_text) not between 10 and 4000 then
    raise exception 'invalid_template_content_or_reason' using errcode='check_violation';
  end if;
  perform 1 from public.services where id=p_service_id for no key update;
  if not found then raise exception 'service_not_found' using errcode='no_data_found'; end if;
  select * into v_current from public.service_instruction_templates
   where service_id=p_service_id and is_active for update;
  if found and v_current.title=v_title and v_current.instructions=v_text then return v_current.id; end if;
  perform pg_catalog.set_config('app.al_task_service_change_reason',v_reason,true);
  update public.service_instruction_templates set is_active=false
    where service_id=p_service_id and is_active;
  insert into public.service_instruction_templates(service_id,title,instructions,is_active,created_by)
    values(p_service_id,v_title,v_text,true,v_admin) returning id into v_id;
  perform pg_catalog.set_config('app.al_task_service_change_reason','',true);
  return v_id;
end;
$function$;

revoke all on function public.admin_save_network_configuration(uuid,boolean,integer,smallint,text) from public, anon;
revoke all on function public.admin_create_service(text,text,text,text,numeric,numeric,text) from public, anon;
revoke all on function public.admin_save_service_settings(uuid,text,text,boolean,text) from public, anon;
revoke all on function public.admin_update_service_prices(uuid,numeric,numeric,text) from public, anon;
revoke all on function public.admin_save_instruction_template(uuid,text,text,text) from public, anon;
grant execute on function public.admin_save_network_configuration(uuid,boolean,integer,smallint,text) to authenticated;
grant execute on function public.admin_create_service(text,text,text,text,numeric,numeric,text) to authenticated;
grant execute on function public.admin_save_service_settings(uuid,text,text,boolean,text) to authenticated;
grant execute on function public.admin_update_service_prices(uuid,numeric,numeric,text) to authenticated;
grant execute on function public.admin_save_instruction_template(uuid,text,text,text) to authenticated;
comment on function public.admin_update_service_prices(uuid,numeric,numeric,text) is
'Price-only mutation; services.manage or rewards.manage may call it. It cannot mutate service metadata or instructions.';
