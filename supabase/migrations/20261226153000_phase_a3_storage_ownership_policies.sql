
-- Phase A.3.4 — private Storage ownership and permission-scoped read policies.
-- Scope: network-evidence, task-proofs, support-attachments only.
-- deposit-proofs and every payment/deposit/withdrawal object remain excluded.
-- Uploads/deletes continue through the trusted server (service_role); browsers
-- receive SELECT policies only. Supabase-managed Storage grants/functions and
-- schema defaults are intentionally not modified.

begin;

do $preflight$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'A3.4 preflight: Supabase Storage schema is unavailable';
  end if;

  if not (select c.relrowsecurity from pg_class c where c.oid='storage.buckets'::regclass)
     or not (select c.relrowsecurity from pg_class c where c.oid='storage.objects'::regclass) then
    raise exception 'A3.4 preflight: Storage buckets/objects must already have RLS enabled';
  end if;

  if to_regprocedure('private.has_admin_permission(text)') is null
     or not has_function_privilege('authenticated','private.has_admin_permission(text)','EXECUTE') then
    raise exception 'A3.4 preflight: active-account permission helper is unavailable';
  end if;

  if exists (
    select 1
    from storage.buckets
    where id = any(array['network-evidence','task-proofs','support-attachments'])
      and public is true
  ) then
    raise exception 'A3.4 preflight: a target evidence bucket is already public; stop for manual review';
  end if;
end;
$preflight$;

-- Three private, image-only buckets. The finance-related deposit-proofs bucket
-- is deliberately not created or modified in this phase.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('network-evidence','network-evidence',false,5242880,array['image/png','image/jpeg','image/webp']),
  ('task-proofs','task-proofs',false,5242880,array['image/png','image/jpeg','image/webp']),
  ('support-attachments','support-attachments',false,5242880,array['image/png','image/jpeg','image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Replace only the known legacy read-policy names for these same three buckets.
-- Each bucket now has one SELECT policy with an explicit owner OR permissioned
-- Admin predicate, avoiding duplicate permissive-policy overhead.
drop policy if exists al_evidence_read_own on storage.objects;
drop policy if exists al_evidence_read_admin on storage.objects;
drop policy if exists al_proofs_read_own on storage.objects;
drop policy if exists al_proofs_read_admin on storage.objects;
drop policy if exists al_support_read_own on storage.objects;
drop policy if exists al_support_read_admin on storage.objects;

drop policy if exists a34_network_evidence_read on storage.objects;
drop policy if exists a34_task_proofs_read on storage.objects;
drop policy if exists a34_support_attachments_read on storage.objects;

create policy a34_network_evidence_read
on storage.objects
for select to authenticated
using (
  bucket_id = 'network-evidence'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select private.has_admin_permission('verification.view'))
  )
);

create policy a34_task_proofs_read
on storage.objects
for select to authenticated
using (
  bucket_id = 'task-proofs'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select private.has_admin_permission('task_reviews.view'))
  )
);

create policy a34_support_attachments_read
on storage.objects
for select to authenticated
using (
  bucket_id = 'support-attachments'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select private.has_admin_permission('support.view'))
  )
);

-- Fail closed if bucket configuration or the read-only policy matrix drifts.
do $verify$
declare
  v_bucket_count integer;
  v_policy_count integer;
begin
  select count(*) into v_bucket_count
  from storage.buckets
  where id = any(array['network-evidence','task-proofs','support-attachments'])
    and public is false
    and file_size_limit = 5242880
    and allowed_mime_types = array['image/png','image/jpeg','image/webp'];

  if v_bucket_count <> 3 then
    raise exception 'A3.4 verification: expected exactly 3 private 5MB image-only buckets, found %',v_bucket_count;
  end if;

  select count(*) into v_policy_count
  from pg_policies
  where schemaname='storage'
    and tablename='objects'
    and policyname = any(array[
      'a34_network_evidence_read',
      'a34_task_proofs_read',
      'a34_support_attachments_read'
    ])
    and cmd='SELECT'
    and roles = array['authenticated']::name[];

  if v_policy_count <> 3 then
    raise exception 'A3.4 verification: expected 3 authenticated SELECT policies, found %',v_policy_count;
  end if;

  if (
    select count(*) from pg_policies
    where schemaname='storage' and tablename='objects'
      and (
        coalesce(qual,'') ilike any(array['%network-evidence%','%task-proofs%','%support-attachments%'])
        or coalesce(with_check,'') ilike any(array['%network-evidence%','%task-proofs%','%support-attachments%'])
      )
  ) <> 3 then
    raise exception 'A3.4 verification: an unexpected or duplicate policy targets a protected evidence bucket';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname='storage'
      and tablename='objects'
      and policyname = any(array[
        'a34_network_evidence_read',
        'a34_task_proofs_read',
        'a34_support_attachments_read'
      ])
      and cmd <> 'SELECT'
  ) then
    raise exception 'A3.4 verification: a target Storage write policy was created';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname='storage'
      and tablename='objects'
      and roles && array['anon']::name[]
      and (
        coalesce(qual,'') ilike any(array['%network-evidence%','%task-proofs%','%support-attachments%'])
        or coalesce(with_check,'') ilike any(array['%network-evidence%','%task-proofs%','%support-attachments%'])
      )
  ) then
    raise exception 'A3.4 verification: an anonymous Storage read policy exists for a private evidence bucket';
  end if;

  if not has_function_privilege('authenticated','private.has_admin_permission(text)','EXECUTE') then
    raise exception 'A3.4 verification: Storage Admin policy lost the active-account permission helper';
  end if;

  -- This migration must not create a deposit bucket or alter the existing one.
  -- Any future finance Storage policy is a separately reviewed, finance-excluded task.
end;
$verify$;

commit;
