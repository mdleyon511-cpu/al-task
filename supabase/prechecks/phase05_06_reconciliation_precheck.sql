-- AL Task Phase 05/06 Production reconciliation precheck.
-- READ ONLY. Run in the Supabase SQL editor only for inventory; it applies no migrations.
-- It deliberately returns object names, booleans, aggregate counts and bucket settings only.
-- It never returns user IDs, account names, identifiers, hashes of user data, file paths or row contents.
--
-- IMPORTANT:
-- * Missing migration-ledger entries do not prove that every object from a migration is absent.
-- * Some objects may already exist with different definitions or privileges.
-- * Do not replay the original migrations as a batch based only on this report.
-- * Phase 06 canonical identifier migration changes existing normalized_identifier values;
--   its own collision preflight must be reviewed separately before any application.

-- 1. Exact Phase 05/06 migration-ledger status.
with expected(version, name) as (
  values
    ('20261117120000', 'phase05_network_account_management'),
    ('20261124120000', 'phase06_tasks_campaigns_admin'),
    ('20261124120100', 'phase06_canonical_identifier'),
    ('20261124120200', 'phase06_storage')
)
select e.version, e.name,
       exists (
         select 1 from supabase_migrations.schema_migrations m
         where m.version = e.version
       ) as recorded_in_ledger
from expected e
order by e.version;

-- 2. Phase 02 baseline prerequisites and relevant Phase 05/06 tables.
with expected(schema_name, object_name, group_name) as (
  values
    ('public','profiles','Phase 02 prerequisite'),
    ('public','networks','Phase 02 prerequisite'),
    ('public','admin_permissions','Phase 02 prerequisite'),
    ('public','admin_role_permissions','Phase 02 prerequisite'),
    ('public','user_network_accounts','Phase 02 prerequisite'),
    ('public','network_account_verification_requests','Phase 02 prerequisite'),
    ('public','network_account_verification_attempts','Phase 02 prerequisite'),
    ('public','network_account_evidence','Phase 02 prerequisite'),
    ('public','campaigns','Phase 02 prerequisite'),
    ('public','task_reservations','Phase 02 prerequisite'),
    ('public','task_submissions','Phase 02 prerequisite'),
    ('public','task_issue_reports','Phase 02 prerequisite'),
    ('public','pro_campaign_details','Phase 02 prerequisite'),
    ('public','network_account_events','Phase 05 target'),
    ('public','network_account_screenshots','Phase 06 target'),
    ('public','campaign_events','Phase 06 target'),
    ('public','pro_campaign_requests','Phase 06 object already found in hosted inventory'),
    ('private','rate_limits','Phase 06 legacy rate-limit table'),
    ('private','identifier_backfill_log','Phase 06 identifier backfill table'),
    ('private','rate_limit_buckets','Phase 17.3 shared rate-limit table')
)
select e.group_name, e.schema_name, e.object_name,
       to_regclass(format('%I.%I', e.schema_name, e.object_name)) is not null as exists_now
from expected e
order by e.group_name, e.schema_name, e.object_name;

-- 3. Phase 05/06 function inventory. Presence by name only; compare exact signatures and definitions
--    against reviewed migration sources before considering any repair.
with expected(schema_name, function_name, phase) as (
  values
    ('private','record_network_account_event','Phase 05'),
    ('public','unlink_network_account','Phase 05'),
    ('public','admin_set_network_account_status','Phase 05'),
    ('public','admin_list_network_account_verifications','Phase 05'),
    ('public','admin_list_network_account_events','Phase 05'),
    ('private','pct_decode','Phase 06'),
    ('private','record_campaign_event','Phase 06'),
    ('private','worker_stats','Phase 06'),
    ('public','consume_rate_limit','Phase 06 legacy; do not restore blindly'),
    ('public','issue_verification_code','Phase 06 / later parity'),
    ('public','escalate_verification_to_manual_review','Phase 06 / later parity'),
    ('public','is_screenshot_duplicate','Phase 06 / later parity'),
    ('public','record_network_account_screenshot','Phase 06 / later parity'),
    ('public','expire_verification_requests','Phase 06 / later parity'),
    ('public','get_my_verification_state','Phase 06 / later parity'),
    ('public','admin_list_verification_screenshots','Phase 06 / later parity'),
    ('public','admin_get_campaign','Phase 06'),
    ('public','admin_get_worker_stats','Phase 06')
)
select e.phase, e.schema_name, e.function_name,
       exists (
         select 1 from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = e.schema_name and p.proname = e.function_name
       ) as exists_now
from expected e
order by e.phase, e.schema_name, e.function_name;

-- 4. The old Phase 06 screenshot/campaign triggers and current Phase 05 history triggers.
select n.nspname as schema_name, c.relname as table_name, t.tgname as trigger_name,
       t.tgenabled as enabled_state
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal
  and (
    (n.nspname = 'public' and c.relname in ('user_network_accounts','campaigns','network_account_events','network_account_screenshots','campaign_events'))
  )
order by n.nspname, c.relname, t.tgname;

-- 5. Phase 06 private Storage bucket configuration. Never returns object names or file paths.
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('network-evidence','task-proofs','deposit-proofs')
order by id;

-- 6. Aggregate-only data hazards. Counts only; no raw hashes, identifiers or user IDs.
select 'duplicate_verification_code_hash_groups' as check_name, count(*)::bigint as issue_count
from (
  select code_hash
  from public.network_account_verification_requests
  group by code_hash
  having count(*) > 1
) duplicate_groups
union all
select 'live_identifier_rows_with_percent_escapes', count(*)::bigint
from public.user_network_accounts
where status in ('pending','manual_review','verified')
  and normalized_identifier ~ '%[0-9a-fA-F]{2}'
order by check_name;

-- 7. Current column privacy for review-only fields. Expected false for both.
select
  has_column_privilege('authenticated', 'public.network_account_verification_requests', 'review_note', 'select')
    as authenticated_can_read_review_note,
  has_column_privilege('authenticated', 'public.network_account_verification_requests', 'reviewed_by', 'select')
    as authenticated_can_read_reviewed_by;

-- 8. Function-definition fingerprints for changed Phase 05/06 helpers; hashes only, not source or data.
select n.nspname as schema_name, p.proname as function_name,
       md5(pg_get_functiondef(p.oid)) as definition_md5
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (
  ('private','guard_network_account_update'),
  ('private','normalize_network_identifier'),
  ('public','unlink_network_account')
)
order by n.nspname, p.proname;
