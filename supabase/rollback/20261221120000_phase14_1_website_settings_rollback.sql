-- Phase 14.1 rollback. Run only after owner review.
-- Configuration values are intentionally retained; rollback never deletes owner-entered settings.
begin;

drop trigger if exists site_settings_audit on public.site_settings;
create trigger site_settings_audit
  after insert or update or delete on public.site_settings
  for each row execute function private.audit_admin_change();

drop function if exists public.admin_save_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text);
drop function if exists private.write_website_configuration(text,text,text,text,text,text,text,text,boolean,text,boolean,boolean,text,text,text,text,boolean,text);
drop function if exists private.audit_site_settings_change();

drop policy if exists site_settings_anon_public_read on public.site_settings;
revoke select (key, value, is_public) on public.site_settings from anon;
revoke select on public.site_settings from anon;
grant insert, update, delete on public.site_settings to authenticated;

commit;
