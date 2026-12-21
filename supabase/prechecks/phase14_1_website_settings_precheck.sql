-- Phase 14.1 precheck: read-only inspection of existing settings infrastructure.
select
  to_regclass('public.site_settings') is not null as site_settings_exists,
  to_regclass('public.admin_activity_logs') is not null as admin_activity_logs_exists,
  to_regprocedure('private.has_admin_permission(text)') is not null as permission_helper_exists,
  exists (select 1 from public.admin_permissions where code = 'settings.manage') as settings_manage_exists,
  exists (select 1 from public.admin_permissions where code = 'settings.view') as settings_view_exists,
  coalesce((select relrowsecurity from pg_class where oid = 'public.site_settings'::regclass), false) as site_settings_rls_enabled;

select code, count(*) as assigned_roles
from public.admin_roles r
join public.admin_role_permissions rp on rp.role_id = r.id
join public.admin_permissions p on p.id = rp.permission_id
where p.code in ('settings.view', 'settings.manage')
group by code
order by code;

select key, is_public, jsonb_typeof(value) as value_type
from public.site_settings
where key in (
  'platform.name', 'platform.logo_reference', 'support.information',
  'website.configuration', 'site.maintenance', 'public_announcement.settings'
)
order by key;
