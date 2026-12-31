-- AL Task Storage reference audit.
-- Output is source name, source availability, reference count, and missing-object count only.
-- Object paths and owner identifiers are deliberately never returned to CLI logs or reports.
-- Add every new application Storage path column here when introducing new file-backed features.

create temp table al_task_storage_reference_sources (
  source text primary key,
  available boolean not null default false
);
create temp table al_task_storage_references (
  source text not null,
  bucket_id text not null,
  object_path text not null
);

insert into al_task_storage_reference_sources(source) values
  ('public.profiles.avatar_url'),
  ('public.network_account_verification_requests.screenshot_path'),
  ('public.network_account_verification_attempts.screenshot_path'),
  ('public.network_account_evidence.evidence_screenshot_path'),
  ('public.network_account_screenshots.storage_path'),
  ('public.task_submissions.proof_screenshot_path'),
  ('public.deposit_requests.screenshot_path'),
  ('public.support_attachments.bucket/object_path'),
  ('public.account_appeal_evidence.bucket/object_path'),
  ('private.temporary_file_cleanup_queue.bucket_id/object_path');

do $audit$
begin
  if to_regclass('storage.objects') is null then
    raise exception 'Storage reference audit requires storage.objects';
  end if;

  if to_regclass('public.profiles') is not null and exists (
    select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='avatar_url'
  ) then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.profiles.avatar_url';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.profiles.avatar_url', 'profile-avatars', avatar_url
      from public.profiles where nullif(btrim(avatar_url), '') is not null$q$;
  end if;

  if to_regclass('public.network_account_verification_requests') is not null and exists (
    select 1 from information_schema.columns where table_schema='public' and table_name='network_account_verification_requests' and column_name='screenshot_path'
  ) then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.network_account_verification_requests.screenshot_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.network_account_verification_requests.screenshot_path', 'network-evidence', screenshot_path
      from public.network_account_verification_requests where nullif(btrim(screenshot_path), '') is not null$q$;
  end if;

  if to_regclass('public.network_account_verification_attempts') is not null and exists (
    select 1 from information_schema.columns where table_schema='public' and table_name='network_account_verification_attempts' and column_name='screenshot_path'
  ) then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.network_account_verification_attempts.screenshot_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.network_account_verification_attempts.screenshot_path', 'network-evidence', screenshot_path
      from public.network_account_verification_attempts where nullif(btrim(screenshot_path), '') is not null$q$;
  end if;

  if to_regclass('public.network_account_evidence') is not null and exists (
    select 1 from information_schema.columns where table_schema='public' and table_name='network_account_evidence' and column_name='evidence_screenshot_path'
  ) then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.network_account_evidence.evidence_screenshot_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.network_account_evidence.evidence_screenshot_path', 'network-evidence', evidence_screenshot_path
      from public.network_account_evidence where nullif(btrim(evidence_screenshot_path), '') is not null$q$;
  end if;

  if to_regclass('public.network_account_screenshots') is not null and exists (
    select 1 from information_schema.columns where table_schema='public' and table_name='network_account_screenshots' and column_name='storage_path'
  ) then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.network_account_screenshots.storage_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.network_account_screenshots.storage_path', 'network-evidence', storage_path
      from public.network_account_screenshots where nullif(btrim(storage_path), '') is not null$q$;
  end if;

  if to_regclass('public.task_submissions') is not null and exists (
    select 1 from information_schema.columns where table_schema='public' and table_name='task_submissions' and column_name='proof_screenshot_path'
  ) then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.task_submissions.proof_screenshot_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.task_submissions.proof_screenshot_path', 'task-proofs', proof_screenshot_path
      from public.task_submissions where nullif(btrim(proof_screenshot_path), '') is not null$q$;
  end if;

  if to_regclass('public.deposit_requests') is not null and exists (
    select 1 from information_schema.columns where table_schema='public' and table_name='deposit_requests' and column_name='screenshot_path'
  ) then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.deposit_requests.screenshot_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.deposit_requests.screenshot_path', 'deposit-proofs', screenshot_path
      from public.deposit_requests where nullif(btrim(screenshot_path), '') is not null$q$;
  end if;

  if to_regclass('public.support_attachments') is not null
    and exists (select 1 from information_schema.columns where table_schema='public' and table_name='support_attachments' and column_name='bucket')
    and exists (select 1 from information_schema.columns where table_schema='public' and table_name='support_attachments' and column_name='object_path') then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.support_attachments.bucket/object_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.support_attachments.bucket/object_path', bucket, object_path
      from public.support_attachments
      where nullif(btrim(bucket), '') is not null and nullif(btrim(object_path), '') is not null$q$;
  end if;

  if to_regclass('public.account_appeal_evidence') is not null
    and exists (select 1 from information_schema.columns where table_schema='public' and table_name='account_appeal_evidence' and column_name='bucket')
    and exists (select 1 from information_schema.columns where table_schema='public' and table_name='account_appeal_evidence' and column_name='object_path') then
    update pg_temp.al_task_storage_reference_sources set available=true where source='public.account_appeal_evidence.bucket/object_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'public.account_appeal_evidence.bucket/object_path', bucket, object_path
      from public.account_appeal_evidence
      where nullif(btrim(bucket), '') is not null and nullif(btrim(object_path), '') is not null$q$;
  end if;

  if to_regclass('private.temporary_file_cleanup_queue') is not null
    and exists (select 1 from information_schema.columns where table_schema='private' and table_name='temporary_file_cleanup_queue' and column_name='bucket_id')
    and exists (select 1 from information_schema.columns where table_schema='private' and table_name='temporary_file_cleanup_queue' and column_name='object_path')
    and exists (select 1 from information_schema.columns where table_schema='private' and table_name='temporary_file_cleanup_queue' and column_name='status') then
    update pg_temp.al_task_storage_reference_sources set available=true where source='private.temporary_file_cleanup_queue.bucket_id/object_path';
    execute $q$insert into pg_temp.al_task_storage_references
      select 'private.temporary_file_cleanup_queue.bucket_id/object_path', bucket_id, object_path
      from private.temporary_file_cleanup_queue
      where status <> 'deleted' and nullif(btrim(bucket_id), '') is not null and nullif(btrim(object_path), '') is not null$q$;
  end if;
end
$audit$;

select s.source, s.available::text,
       count(r.object_path)::text,
       count(r.object_path) filter (where o.name is null)::text
from al_task_storage_reference_sources s
left join al_task_storage_references r on r.source=s.source
left join storage.objects o on o.bucket_id=r.bucket_id and o.name=r.object_path
group by s.source, s.available
order by s.source;
