-- Dashboard read compatibility for Staging's intentionally partial schema.
-- This migration restores only public configuration and owner-scoped notification reads.
-- It does not create task, wallet, payment, payout, or task-reward infrastructure.

begin;

create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null,
  description text,
  is_public boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dashboard_site_settings_key_format check (key ~ '^[a-z0-9_.]+$')
);

create index if not exists dashboard_site_settings_updated_by_idx
  on public.site_settings (updated_by)
  where updated_by is not null;

alter table public.site_settings enable row level security;

do $policies$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'site_settings'
      and policyname = 'dashboard_site_settings_anon_public_read'
  ) then
    create policy dashboard_site_settings_anon_public_read
      on public.site_settings for select to anon
      using (is_public);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'site_settings'
      and policyname = 'dashboard_site_settings_authenticated_public_read'
  ) then
    create policy dashboard_site_settings_authenticated_public_read
      on public.site_settings for select to authenticated
      using (is_public or (select private.has_admin_permission('settings.view')));
  end if;
end
$policies$;

grant select (key, value, is_public) on public.site_settings to anon;
grant select on public.site_settings to authenticated;

insert into public.site_settings (key, value, description, is_public)
values
  ('platform.name', to_jsonb('AL Task'::text), 'Public platform name used in site metadata and footer.', true),
  ('platform.logo_reference', to_jsonb('/logos/al-task-logo.png'::text), 'Safe local or HTTPS logo reference.', true),
  ('support.information', jsonb_build_object('email', '', 'website', '', 'message', 'For help with your account or campaigns, contact the AL Task support team.'), 'Public support contact details.', true),
  ('website.configuration', jsonb_build_object('description', 'AL Task is a human-reviewed social media task marketplace for workers and advertisers.', 'default_language', 'en', 'time_zone', 'UTC'), 'Public site metadata and default display configuration.', true),
  ('site.maintenance', jsonb_build_object('enabled', false, 'message', 'We are carrying out scheduled maintenance. Please check back shortly.'), 'Public maintenance status and visitor message.', true),
  ('public_announcement.settings', jsonb_build_object('enabled', false, 'title', 'Platform notice', 'message', '', 'link_label', '', 'link_url', ''), 'Optional public site-wide announcement banner.', true)
on conflict (key) do nothing;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  notification_type public.notification_type not null,
  title text not null,
  message text not null,
  related_entity_type text,
  related_entity_id uuid,
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint dashboard_notifications_text_not_blank check (btrim(title) <> '' and btrim(message) <> ''),
  constraint dashboard_notifications_read_consistent check (is_read = (read_at is not null))
);

create index if not exists dashboard_notifications_user_unread_idx
  on public.notifications (user_id, created_at desc)
  where not is_read;

create index if not exists dashboard_notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;

do $policies$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'notifications'
      and policyname = 'dashboard_notifications_select_own'
  ) then
    create policy dashboard_notifications_select_own
      on public.notifications for select to authenticated
      using (user_id = (select auth.uid()));
  end if;
end
$policies$;

grant select on public.notifications to authenticated;

create or replace function public.my_notification_unread_count()
returns integer
language sql
stable
security invoker
set search_path = ''
as $function$
  select count(*)::integer
    from public.notifications n
   where n.user_id = (select auth.uid())
     and not n.is_read;
$function$;

revoke all on function public.my_notification_unread_count() from public, anon, authenticated, service_role;
grant execute on function public.my_notification_unread_count() to authenticated;

comment on function public.my_notification_unread_count() is
  'Read-only SECURITY INVOKER dashboard unread count; identity comes only from auth.uid() and notifications RLS remains enforced.';

commit;
