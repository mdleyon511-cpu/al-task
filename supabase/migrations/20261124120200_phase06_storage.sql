-- =============================================================================
-- AL Task - Phase 06 - private Storage buckets and read policies
-- Split from the main Phase 06 migration so it can be applied or skipped independently
-- (it needs the Supabase Storage schema). Idempotent: buckets use ON CONFLICT, policies are dropped and recreated.
-- =============================================================================
-- -----------------------------------------------------------------------------
-- Private storage (Supabase Storage). Uploads are performed ONLY by the trusted server (service
--    role bypasses RLS), so there is deliberately NO insert/update/delete policy for browsers.
--    Reading: the owner (first path segment = own user id) and permissioned reviewers.
--    Reviewers always receive short-lived signed URLs; no bucket is public.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise notice 'Supabase Storage schema not found: buckets and policies were NOT created.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
    ('network-evidence', 'network-evidence', false, 5242880, array['image/png', 'image/jpeg', 'image/webp']),
    ('task-proofs',      'task-proofs',      false, 5242880, array['image/png', 'image/jpeg', 'image/webp']),
    ('deposit-proofs',   'deposit-proofs',   false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                                  allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists al_evidence_read_own on storage.objects;
  drop policy if exists al_evidence_read_admin on storage.objects;
  drop policy if exists al_proofs_read_own on storage.objects;
  drop policy if exists al_proofs_read_admin on storage.objects;
  drop policy if exists al_deposit_read_own on storage.objects;
  drop policy if exists al_deposit_read_admin on storage.objects;

  create policy al_evidence_read_own on storage.objects for select to authenticated
    using (bucket_id = 'network-evidence' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy al_evidence_read_admin on storage.objects for select to authenticated
    using (bucket_id = 'network-evidence' and (select private.has_admin_permission('verification.view')));
  create policy al_proofs_read_own on storage.objects for select to authenticated
    using (bucket_id = 'task-proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy al_proofs_read_admin on storage.objects for select to authenticated
    using (bucket_id = 'task-proofs' and (select private.has_admin_permission('task_reviews.view')));
  create policy al_deposit_read_own on storage.objects for select to authenticated
    using (bucket_id = 'deposit-proofs' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy al_deposit_read_admin on storage.objects for select to authenticated
    using (bucket_id = 'deposit-proofs' and (select private.has_admin_permission('deposits.view')));
end $$;

