-- Phase 11.5: owner-managed privacy preferences.
-- These are future-facing preferences; this migration does NOT grant public profile reads.
alter table public.user_preferences
  add column profile_visibility text not null default 'private'
    constraint user_preferences_profile_visibility_allowed
    check (profile_visibility in ('private', 'members')),
  add column show_country_city boolean not null default false,
  add column show_occupation boolean not null default false,
  add column show_hobby boolean not null default false,
  add column show_primary_device boolean not null default false;

-- Existing owner-only policies remain in force. Grant only new columns
-- required by the SECURITY INVOKER upsert below.
grant insert (user_id, profile_visibility, show_country_city, show_occupation, show_hobby, show_primary_device)
  on public.user_preferences to authenticated;
grant update (profile_visibility, show_country_city, show_occupation, show_hobby, show_primary_device)
  on public.user_preferences to authenticated;

create or replace function public.save_my_privacy_preferences(
  p_profile_visibility text,
  p_show_country_city boolean,
  p_show_occupation boolean,
  p_show_hobby boolean,
  p_show_primary_device boolean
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
  if p_profile_visibility is null
     or p_profile_visibility not in ('private', 'members')
     or p_show_country_city is null
     or p_show_occupation is null
     or p_show_hobby is null
     or p_show_primary_device is null then
    raise exception 'invalid_privacy_preferences' using errcode = '23514';
  end if;

  insert into public.user_preferences (
    user_id, profile_visibility, show_country_city, show_occupation, show_hobby, show_primary_device
  )
  values (
    v_uid, p_profile_visibility, p_show_country_city, p_show_occupation, p_show_hobby, p_show_primary_device
  )
  on conflict (user_id) do update
    set profile_visibility = excluded.profile_visibility,
        show_country_city = excluded.show_country_city,
        show_occupation = excluded.show_occupation,
        show_hobby = excluded.show_hobby,
        show_primary_device = excluded.show_primary_device;
end;
$function$;

revoke all on function public.save_my_privacy_preferences(text, boolean, boolean, boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.save_my_privacy_preferences(text, boolean, boolean, boolean, boolean)
  to authenticated;

comment on column public.user_preferences.profile_visibility is
  'Phase 11.5: future profile-sharing preference; profiles remain private to owners and permitted admins.';
comment on function public.save_my_privacy_preferences(text, boolean, boolean, boolean, boolean) is
  'Saves authenticated account privacy preferences under owner RLS; does not grant profile visibility.';
