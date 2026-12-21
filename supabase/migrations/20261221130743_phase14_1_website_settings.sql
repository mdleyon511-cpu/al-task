-- Phase 14.1: typed public website configuration, atomic writes, and explicit audit metadata.
begin;

-- Signed-out pages can read only rows explicitly marked public. Existing authenticated Admin visibility remains RLS controlled.
drop policy if exists site_settings_anon_public_read on public.site_settings;
create policy site_settings_anon_public_read
  on public.site_settings for select to anon
  using (is_public);
revoke select on public.site_settings from anon;
grant select (key, value, is_public) on public.site_settings to anon;

insert into public.site_settings (key, value, description, is_public)
values
  ('platform.name', to_jsonb('AL Task'::text), 'Public platform name used in site metadata and footer.', true),
  ('platform.logo_reference', to_jsonb('/logos/al-task-logo.png'::text), 'Safe local or HTTPS logo reference.', true),
  ('support.information', jsonb_build_object('email', '', 'website', '', 'message', 'For help with your account or campaigns, contact the AL Task support team.'), 'Public support contact details.', true),
  ('website.configuration', jsonb_build_object('description', 'AL Task is a human-reviewed social media task marketplace for workers and advertisers.', 'default_language', 'en', 'time_zone', 'UTC'), 'Public site metadata and default display configuration.', true),
  ('site.maintenance', jsonb_build_object('enabled', false, 'message', 'We are carrying out scheduled maintenance. Please check back shortly.'), 'Public maintenance status and visitor message.', true),
  ('public_announcement.settings', jsonb_build_object('enabled', false, 'title', 'Platform notice', 'message', '', 'link_label', '', 'link_url', ''), 'Optional public site-wide announcement banner.', true)
on conflict (key) do nothing;

-- The raw JSON editor is no longer a supported write path. All changes go through one validated RPC.
revoke insert, update, delete on public.site_settings from authenticated;

create or replace function private.audit_site_settings_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_key text;
  v_reason text;
begin
  if v_uid is null or not private.is_admin() then
    return coalesce(new, old);
  end if;
  v_key := v_row ->> 'key';
  v_reason := nullif(current_setting('app.website_settings_reason', true), '');
  perform private.log_admin_activity(
    lower(tg_op) || '_site_settings', 'site_settings', v_key,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    jsonb_strip_nulls(jsonb_build_object('reason', v_reason))
  );
  return coalesce(new, old);
end;
$$;

revoke all on function private.audit_site_settings_change() from public, anon, authenticated, service_role;
comment on function private.audit_site_settings_change() is
  'Append-only before/after audit for site settings; includes the current operation reason when supplied.';

drop trigger if exists site_settings_audit on public.site_settings;
create trigger site_settings_audit
  after insert or update or delete on public.site_settings
  for each row execute function private.audit_site_settings_change();

create or replace function private.write_website_configuration(
  p_platform_name text, p_logo_reference text, p_support_email text, p_support_website text,
  p_support_message text, p_site_description text, p_default_language text, p_time_zone text,
  p_maintenance_enabled boolean, p_maintenance_message text, p_confirm_maintenance boolean,
  p_public_announcement_enabled boolean, p_public_announcement_title text, p_public_announcement_message text,
  p_public_announcement_link_label text, p_public_announcement_link_url text,
  p_confirm_public_announcement boolean, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_platform_name text := nullif(btrim(coalesce(p_platform_name, '')), '');
  v_logo_reference text := nullif(btrim(coalesce(p_logo_reference, '')), '');
  v_support_email text := nullif(btrim(coalesce(p_support_email, '')), '');
  v_support_website text := nullif(btrim(coalesce(p_support_website, '')), '');
  v_support_message text := btrim(coalesce(p_support_message, ''));
  v_site_description text := nullif(btrim(coalesce(p_site_description, '')), '');
  v_default_language text := btrim(coalesce(p_default_language, ''));
  v_time_zone text := btrim(coalesce(p_time_zone, ''));
  v_maintenance_message text := btrim(coalesce(p_maintenance_message, ''));
  v_announcement_title text := btrim(coalesce(p_public_announcement_title, ''));
  v_announcement_message text := btrim(coalesce(p_public_announcement_message, ''));
  v_announcement_link_label text := btrim(coalesce(p_public_announcement_link_label, ''));
  v_announcement_link_url text := nullif(btrim(coalesce(p_public_announcement_link_url, '')), '');
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not private.has_admin_permission('settings.manage') then
    raise exception 'missing_admin_permission:settings.manage' using errcode = '42501';
  end if;

  if v_platform_name is null or char_length(v_platform_name) not between 2 and 80 or v_platform_name ~ '[[:cntrl:]]'
     or p_maintenance_enabled is null or p_confirm_maintenance is null
     or p_public_announcement_enabled is null or p_confirm_public_announcement is null
     or v_default_language not in ('en', 'bn')
     or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_time_zone)
     or v_site_description is null or char_length(v_site_description) not between 20 and 240
     or char_length(v_support_message) > 180
     or char_length(v_reason) not between 10 and 500 then
    raise exception 'invalid_website_configuration' using errcode = '23514';
  end if;

  if v_logo_reference is not null and not (
    (v_logo_reference like '/%' and left(v_logo_reference, 2) <> '//'
      and v_logo_reference !~ '(^|/)\.\.?(/|$)' and v_logo_reference !~ '[[:cntrl:][:space:]]')
    or v_logo_reference ~* '^https://[a-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]]*)?$'
  ) then raise exception 'invalid_website_configuration' using errcode = '23514'; end if;

  if v_support_email is not null and (
    char_length(v_support_email) > 254 or v_support_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ) then raise exception 'invalid_website_configuration' using errcode = '23514'; end if;

  if v_support_website is not null and not (
    (v_support_website like '/%' and left(v_support_website, 2) <> '//'
      and v_support_website !~ '(^|/)\.\.?(/|$)' and v_support_website !~ '[[:cntrl:][:space:]]')
    or v_support_website ~* '^https://[a-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]]*)?$'
  ) then raise exception 'invalid_website_configuration' using errcode = '23514'; end if;

  if p_maintenance_enabled and (p_confirm_maintenance is not true or char_length(v_maintenance_message) not between 10 and 300) then
    raise exception 'maintenance_confirmation_required' using errcode = '23514';
  end if;

  if p_public_announcement_enabled and (
    p_confirm_public_announcement is not true
    or char_length(v_announcement_title) not between 3 and 100
    or char_length(v_announcement_message) not between 10 and 280
  ) then raise exception 'announcement_confirmation_required' using errcode = '23514'; end if;

  if (v_announcement_link_label = '' and v_announcement_link_url is not null)
     or (v_announcement_link_label <> '' and v_announcement_link_url is null)
     or (v_announcement_link_label <> '' and char_length(v_announcement_link_label) not between 2 and 40) then
    raise exception 'invalid_website_configuration' using errcode = '23514';
  end if;

  if v_announcement_link_url is not null and not (
    (v_announcement_link_url like '/%' and left(v_announcement_link_url, 2) <> '//'
      and v_announcement_link_url !~ '(^|/)\.\.?(/|$)' and v_announcement_link_url !~ '[[:cntrl:][:space:]]')
    or v_announcement_link_url ~* '^https://[a-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]]*)?$'
  ) then raise exception 'invalid_website_configuration' using errcode = '23514'; end if;

  perform set_config('app.website_settings_reason', v_reason, true);

  insert into public.site_settings as existing_setting (key, value, description, is_public, updated_by)
  values
    ('platform.name', to_jsonb(v_platform_name), 'Public platform name used in site metadata and footer.', true, v_uid),
    ('platform.logo_reference', to_jsonb(coalesce(v_logo_reference, '')), 'Safe local or HTTPS logo reference.', true, v_uid),
    ('support.information', jsonb_build_object('email', coalesce(v_support_email, ''), 'website', coalesce(v_support_website, ''), 'message', v_support_message), 'Public support contact details.', true, v_uid),
    ('website.configuration', jsonb_build_object('description', v_site_description, 'default_language', v_default_language, 'time_zone', v_time_zone), 'Public site metadata and default display configuration.', true, v_uid),
    ('site.maintenance', jsonb_build_object('enabled', p_maintenance_enabled, 'message', v_maintenance_message), 'Public maintenance status and visitor message.', true, v_uid),
    ('public_announcement.settings', jsonb_build_object('enabled', p_public_announcement_enabled, 'title', v_announcement_title, 'message', v_announcement_message, 'link_label', v_announcement_link_label, 'link_url', coalesce(v_announcement_link_url, '')), 'Optional public site-wide announcement banner.', true, v_uid)
  on conflict (key) do update
    set value = excluded.value, description = excluded.description, is_public = true, updated_by = excluded.updated_by
    where existing_setting.value is distinct from excluded.value
       or existing_setting.description is distinct from excluded.description
       or existing_setting.is_public is distinct from true;
end;
$$;

create or replace function public.admin_save_website_configuration(
  p_platform_name text, p_logo_reference text, p_support_email text, p_support_website text,
  p_support_message text, p_site_description text, p_default_language text, p_time_zone text,
  p_maintenance_enabled boolean, p_maintenance_message text, p_confirm_maintenance boolean,
  p_public_announcement_enabled boolean, p_public_announcement_title text, p_public_announcement_message text,
  p_public_announcement_link_label text, p_public_announcement_link_url text,
  p_confirm_public_announcement boolean, p_reason text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform private.write_website_configuration(
    p_platform_name, p_logo_reference, p_support_email, p_support_website,
    p_support_message, p_site_description, p_default_language, p_time_zone,
    p_maintenance_enabled, p_maintenance_message, p_confirm_maintenance,
    p_public_announcement_enabled, p_public_announcement_title,
    p_public_announcement_message, p_public_announcement_link_label,
    p_public_announcement_link_url, p_confirm_public_announcement, p_reason
  );
end;
$$;

revoke all on function private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)
  from public, anon, authenticated, service_role;
grant execute on function private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text) to authenticated;
comment on function private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text) is
  'Atomic, validated website settings writer. Derives actor from auth.uid(), re-checks settings.manage, and records before/after changes.';

revoke all on function public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text) to authenticated;
comment on function public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text) is
  'SECURITY INVOKER settings endpoint. The private writer validates settings.manage and performs atomic writes.';

commit;