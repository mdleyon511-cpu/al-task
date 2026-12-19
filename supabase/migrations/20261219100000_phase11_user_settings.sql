-- Phase 11.2: account-level user settings and preferences.
-- All rows are owner-scoped. The save RPC is SECURITY INVOKER so RLS and
-- column privileges remain in force; it updates the profile language and
-- preference row atomically in one transaction.

create table public.user_preferences (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  time_zone text not null default 'UTC',
  default_panel text not null default 'worker',
  reduced_motion boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint user_preferences_time_zone_allowed check (
    time_zone in (
      'UTC', 'Asia/Dhaka', 'Asia/Kolkata', 'Asia/Kathmandu',
      'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin',
      'America/New_York', 'America/Chicago', 'America/Los_Angeles',
      'Australia/Sydney'
    )
  ),
  constraint user_preferences_default_panel_allowed check (default_panel in ('worker', 'advertiser'))
);

create trigger user_preferences_set_updated_at
  before update on public.user_preferences
  for each row execute function private.set_updated_at();

alter table public.user_preferences enable row level security;

grant select on public.user_preferences to authenticated;
grant insert (user_id, time_zone, default_panel, reduced_motion)
  on public.user_preferences to authenticated;
grant update (time_zone, default_panel, reduced_motion)
  on public.user_preferences to authenticated;

create policy user_preferences_select_own on public.user_preferences
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy user_preferences_insert_own on public.user_preferences
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy user_preferences_update_own on public.user_preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Existing accounts receive safe defaults. New profiles are provisioned below.
insert into public.user_preferences (user_id)
select p.id from public.profiles p
on conflict (user_id) do nothing;

create or replace function private.handle_new_profile_preferences()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.user_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$function$;

create trigger profiles_create_user_preferences
  after insert on public.profiles
  for each row execute function private.handle_new_profile_preferences();

create or replace function public.save_my_settings(
  p_preferred_language text,
  p_time_zone text,
  p_default_panel text,
  p_reduced_motion boolean
)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_preferred_language is null or p_preferred_language not in ('en', 'bn')
     or p_time_zone is null or p_time_zone not in (
       'UTC', 'Asia/Dhaka', 'Asia/Kolkata', 'Asia/Kathmandu',
       'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin',
       'America/New_York', 'America/Chicago', 'America/Los_Angeles',
       'Australia/Sydney'
     )
     or p_default_panel is null or p_default_panel not in ('worker', 'advertiser')
     or p_reduced_motion is null then
    raise exception 'invalid_settings' using errcode = '23514';
  end if;

  update public.profiles
     set preferred_language = p_preferred_language
   where id = v_uid;
  if not found then
    raise exception 'profile_not_found' using errcode = '23503';
  end if;

  insert into public.user_preferences (user_id, time_zone, default_panel, reduced_motion)
  values (v_uid, p_time_zone, p_default_panel, p_reduced_motion)
  on conflict (user_id) do update
    set time_zone = excluded.time_zone,
        default_panel = excluded.default_panel,
        reduced_motion = excluded.reduced_motion;
end;
$function$;

revoke all on function public.save_my_settings(text, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.save_my_settings(text, text, text, boolean)
  to authenticated;

comment on table public.user_preferences is
  'Private, owner-managed display and accessibility preferences for each AL Task account.';
comment on function public.save_my_settings(text, text, text, boolean) is
  'Atomically saves the authenticated user preferences and preferred profile language; SECURITY INVOKER preserves RLS and column grants.';
