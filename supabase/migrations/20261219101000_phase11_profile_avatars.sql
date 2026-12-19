-- Phase 11.3: private profile-avatar storage.
-- The avatar_url column stores only an owner-scoped object path, never a public URL.
-- Browser upload/read/delete policies are intentionally absent; trusted server code
-- validates bytes, uploads via the service role, and issues short-lived signed URLs.

alter table public.profiles
  add constraint profiles_avatar_url_object_path
  check (
    avatar_url is null
    or avatar_url ~* ('^' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](png|jpg)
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
end
$$;

comment on column public.profiles.avatar_url is
  'Phase 11.3: owner-scoped path in the private profile-avatars Storage bucket; not a public URL.';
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
end
$$;

comment on column public.profiles.avatar_url is
  'Phase 11.3: owner-scoped path in the private profile-avatars Storage bucket; not a public URL.';
