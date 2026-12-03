-- =============================================================================
-- AL Task Phase 07 - READ-ONLY precheck. Run in the Supabase SQL editor BEFORE applying the Phase 07 migrations.
-- It changes nothing. Expected: every query marked "expect 0 rows" returns no rows.
-- =============================================================================
-- 1. Phase 02 support tables and Phase 06 admin objects must exist (expect 0 rows)
select 'missing_table' as problem, t as name from unnest(array['support_tickets','support_messages','admin_roles','admin_permissions','admin_role_permissions','admin_user_roles','admin_activity_logs']) t
 where to_regclass('public.' || t) is null;
select 'missing_permission' as problem, p as name from unnest(array['support.view','support.reply']) p where not exists (select 1 from public.admin_permissions a where a.code = p);

-- 2. Phase 07 objects must NOT exist yet (expect 0 rows)
select 'already_exists' as problem, t as name from unnest(array['support_internal_notes','support_attachments','support_ticket_events']) t where to_regclass('public.' || t) is not null;
select 'already_exists' as problem, column_name as name from information_schema.columns where table_schema = 'public' and table_name = 'support_tickets' and column_name in ('ticket_number','category','priority','assigned_to','create_key');

-- 3. Existing ticket statuses (informational). Rows with 'answered' become In Progress; everything else keeps its value.
select status::text, count(*) from public.support_tickets group by 1 order by 1;

-- 4. Existing ticket numbers will be assigned from a new sequence starting at 1000 (informational)
select count(*) as existing_tickets from public.support_tickets;

-- 5. Subjects must fit the existing 3..200 character check (expect 0 rows)
select id from public.support_tickets where char_length(btrim(subject)) not between 3 and 200;

-- 6. Storage schema present? (expect 1; if 0 the storage migration only prints a notice and the bucket must be created by other means)
select count(*) as storage_buckets_table from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'storage' and c.relname = 'buckets';

-- 7. No Super Admin is created and no admin assignment changes: informational counts
select (select count(*) from public.admin_user_roles) as admin_role_assignments;
