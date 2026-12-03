-- =============================================================================
-- AL Task - Phase 07 - private Storage bucket for support attachments (part 3 of 3)
-- Separate file so it can be applied or skipped independently (needs the Supabase Storage schema).
-- Uploads are performed ONLY by the trusted server (service role); there is deliberately NO insert,
-- update or delete policy for browsers. Reads: the ticket owner (first path segment = own user id) and
-- admins holding support.view. Downloads always go through the permission-checked server route.
-- Idempotent: the bucket uses ON CONFLICT, policies are dropped and recreated. Phase 06 buckets are untouched.
-- =============================================================================
do $$
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise notice 'Supabase Storage schema not found: the support-attachments bucket and policies were NOT created.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
    ('support-attachments', 'support-attachments', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                                  allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists al_support_read_own on storage.objects;
  drop policy if exists al_support_read_admin on storage.objects;
  create policy al_support_read_own on storage.objects for select to authenticated
    using (bucket_id = 'support-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy al_support_read_admin on storage.objects for select to authenticated
    using (bucket_id = 'support-attachments' and (select private.has_admin_permission('support.view')));
end $$;
