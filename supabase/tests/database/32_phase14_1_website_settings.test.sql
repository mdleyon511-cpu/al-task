-- Phase 14.1 database contract: public reads, settings.manage writes, typed RPC, and append-only audit.
begin;
select plan(38);

select ok(to_regclass('public.site_settings') is not null, 'existing site_settings table is reused');
select ok((select relrowsecurity from pg_class where oid='public.site_settings'::regclass), 'site settings RLS remains enabled');
select ok(not has_table_privilege('anon', 'public.site_settings', 'SELECT'), 'anonymous visitors have no table-wide SELECT grant');
select ok(has_column_privilege('anon', 'public.site_settings', 'key', 'SELECT'), 'anonymous visitors can read public setting keys');
select ok(has_column_privilege('anon', 'public.site_settings', 'value', 'SELECT'), 'anonymous visitors can read public setting values');
select ok(has_column_privilege('anon', 'public.site_settings', 'is_public', 'SELECT'), 'anonymous visitors can filter by public visibility');
select ok(not has_column_privilege('anon', 'public.site_settings', 'updated_by', 'SELECT'), 'anonymous visitors cannot read Admin actor ids');
select ok(not has_column_privilege('anon', 'public.site_settings', 'created_at', 'SELECT'), 'anonymous visitors cannot read internal timestamps');
select ok(not has_table_privilege('anon', 'public.site_settings', 'UPDATE'), 'anonymous visitors cannot update settings');
select ok(not has_table_privilege('authenticated', 'public.site_settings', 'INSERT'), 'authenticated users cannot insert settings directly');
select ok(not has_table_privilege('authenticated', 'public.site_settings', 'UPDATE'), 'authenticated users cannot update settings directly');
select ok(not has_table_privilege('authenticated', 'public.site_settings', 'DELETE'), 'authenticated users cannot delete settings directly');
select ok(exists (
  select 1 from pg_policies
  where schemaname='public' and tablename='site_settings'
    and policyname='site_settings_anon_public_read' and cmd='SELECT'
), 'anonymous SELECT policy is explicitly limited to public rows');

select is((select count(*)::integer from public.site_settings where key = any(array[
  'platform.name', 'platform.logo_reference', 'support.information',
  'website.configuration', 'site.maintenance', 'public_announcement.settings'
])), 6, 'all six website settings have defaults');
select is((select count(*)::integer from public.site_settings where key = any(array[
  'platform.name', 'platform.logo_reference', 'support.information',
  'website.configuration', 'site.maintenance', 'public_announcement.settings'
]) and is_public), 6, 'the six public configuration rows are marked public');

select ok(to_regprocedure('public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)') is not null, 'public settings RPC exists');
select ok(to_regprocedure('private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)') is not null, 'private settings writer exists');
select ok(not (select prosecdef from pg_proc where oid='public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)'::regprocedure), 'public settings RPC is SECURITY INVOKER');
select ok((select prosecdef from pg_proc where oid='private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)'::regprocedure), 'private writer is SECURITY DEFINER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[] from pg_proc where oid='public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)'::regprocedure), 'public RPC pins an empty search_path');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[] from pg_proc where oid='private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)'::regprocedure), 'private writer pins an empty search_path');
select ok(has_function_privilege('authenticated', 'public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)', 'EXECUTE'), 'authenticated users can call guarded public RPC');
select ok(not has_function_privilege('anon', 'public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)', 'EXECUTE'), 'anonymous users cannot call settings RPC');
select ok(not has_function_privilege('service_role', 'public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)', 'EXECUTE'), 'service role has no direct settings RPC grant');
select ok(has_function_privilege('authenticated', 'private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)', 'EXECUTE'), 'authenticated users can reach the permission-checked private writer');
select ok(not has_function_privilege('anon', 'private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)', 'EXECUTE'), 'anonymous users cannot execute the private writer');
select ok(not has_function_privilege('service_role', 'private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)', 'EXECUTE'), 'service role cannot execute the private writer directly');
select ok(has_schema_privilege('authenticated', 'private', 'USAGE'), 'authenticated role has private schema usage for the guarded call');
select ok((select prosrc ilike '%auth.uid()%' from pg_proc where oid='private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)'::regprocedure), 'private writer derives actor from auth.uid()');
select ok((select prosrc ilike '%settings.manage%' from pg_proc where oid='private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)'::regprocedure), 'private writer checks settings.manage inside the database');

select ok(to_regprocedure('private.audit_site_settings_change()') is not null, 'settings audit trigger function exists');
select ok((select prosecdef from pg_proc where oid='private.audit_site_settings_change()'::regprocedure), 'settings audit trigger function is SECURITY DEFINER');
select ok(exists (
  select 1 from pg_trigger
  where tgrelid='public.site_settings'::regclass and tgname='site_settings_audit'
    and not tgisinternal and tgfoid='private.audit_site_settings_change()'::regprocedure
), 'site settings trigger uses before/after audit function');
select ok(not has_function_privilege('anon', 'private.audit_site_settings_change()', 'EXECUTE'), 'anonymous users cannot execute audit helper');
select ok(not has_function_privilege('authenticated', 'private.audit_site_settings_change()', 'EXECUTE'), 'authenticated users cannot execute audit helper directly');

select ok(exists (select 1 from public.admin_permissions where code='settings.manage'), 'settings.manage permission already exists');
select ok(exists (
  select 1 from public.admin_role_permissions rp
  join public.admin_roles r on r.id=rp.role_id
  join public.admin_permissions p on p.id=rp.permission_id
  where r.code='super_admin' and p.code='settings.manage'
), 'Super Admin already has settings.manage');
select is((select count(*)::integer from public.admin_role_permissions rp
  join public.admin_roles r on r.id=rp.role_id
  join public.admin_permissions p on p.id=rp.permission_id
  where p.code='settings.manage' and r.code <> 'super_admin'), 0,
  'no other Admin role receives settings.manage in this phase');

select * from finish();
rollback;
