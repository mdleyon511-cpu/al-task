-- Phase 11.3: private profile-avatar storage.
-- profiles.avatar_url stores only an owner-scoped object path, never a public URL.
-- Browser upload/read/delete policies are intentionally absent. Trusted server code
-- validates and sanitizes bytes, uploads via the service role, and signs short URLs.

alter table public.profiles
  add constraint profiles_avatar_url_object_path
  check (
    avatar_url is null
    or (
      split_part(avatar_url, '/', 1) = id::text
      and array_length(string_to_array(avatar_url, '/'), 1) = 2
      and split_part(avatar_url, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](png|jpg)$'
    )
  );

do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'Supabase Storage schema not found: profile-avatars bucket was not created.';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('profile-avatars', 'profile-avatars', false, 2097152, array['image/png', 'image/jpeg'])
  on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;
end;
$$;

comment on column public.profiles.avatar_url is
  'Phase 11.3: owner-scoped path in the private profile-avatars Storage bucket; not a public URL.';
