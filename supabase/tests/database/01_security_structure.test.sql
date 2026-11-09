-- =============================================================================
-- Structural security checks (no data needed).
-- Run with: npx supabase test db   (requires a local database)
-- =============================================================================
begin;
select plan(32);

-- RLS coverage -----------------------------------------------------------------
select ok(
  (select count(*) = 0
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  'RLS is enabled on every table in schema public');

select ok(
  (select count(*) = 0
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)),
  'every table in schema public has at least one policy');

select ok(
  (select count(*) = 0 from pg_policies
    where schemaname = 'public' and roles <> '{authenticated}'::name[]),
  'every policy targets only the authenticated role (no anon / public policies)');

-- anon gets nothing -------------------------------------------------------------
select is(
  (select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public'),
  0::bigint, 'anon has no table privileges in public');
select is(
  (select count(*) from information_schema.column_privileges where grantee = 'anon' and table_schema = 'public'),
  0::bigint, 'anon has no column privileges in public');
select is(
  (select count(*) from information_schema.routine_privileges
    where grantee in ('anon', 'PUBLIC') and routine_schema in ('public', 'private')),
  0::bigint, 'anon / PUBLIC cannot execute any function in public or private');

-- No direct write path for sensitive tables -----------------------------------
select ok(
  not exists (
    select 1
      from unnest(array['wallets','wallet_transactions','admin_user_roles','admin_activity_logs',
                        'user_roles','deposit_requests','withdrawal_requests','exchange_rate_quotes',
                        'campaigns','campaign_targeting','task_reservations','task_submissions',
                        'task_reviews','user_network_accounts','network_account_verification_requests',
                        'network_account_verification_attempts','user_achievements']) as t(name)
      cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(priv)
     where has_table_privilege('authenticated', 'public.' || t.name, p.priv)),
  'authenticated has no INSERT/UPDATE/DELETE/TRUNCATE on money, role, campaign, task, verification and audit tables');

select ok(not has_column_privilege('authenticated', 'public.profiles', 'account_status', 'UPDATE'),
  'users cannot update profiles.account_status');
select ok(not has_column_privilege('authenticated', 'public.profiles', 'id', 'UPDATE'),
  'users cannot update profiles.id');
select ok(not has_column_privilege('authenticated', 'public.network_account_verification_requests', 'code_hash', 'SELECT'),
  'the verification code hash is not readable through the API');
select ok(not has_column_privilege('authenticated', 'public.support_tickets', 'user_id', 'UPDATE'),
  'users cannot re-assign a support ticket');

-- Function exposure ------------------------------------------------------------
select ok(not has_function_privilege('authenticated',
  'private.apply_wallet_transaction(uuid, public.wallet_transaction_type, numeric, numeric, text, text, uuid, text, uuid, jsonb)',
  'EXECUTE'), 'authenticated cannot execute the private ledger writer');
select ok(not has_function_privilege('authenticated',
  'private.close_campaign(uuid, public.campaign_status, text)', 'EXECUTE'),
  'authenticated cannot execute private.close_campaign');
select ok(not has_function_privilege('authenticated',
  'private.finalize_submission(uuid, public.submission_status, boolean, public.review_type, uuid, text, jsonb)', 'EXECUTE'),
  'authenticated cannot execute private.finalize_submission');
select ok(not has_function_privilege('authenticated', 'private.create_notification(uuid, public.notification_type, text, text, text, uuid)', 'EXECUTE'),
  'authenticated cannot execute private.create_notification');
select ok(not has_function_privilege('authenticated', 'public.complete_automatic_review(uuid, boolean, text, jsonb)', 'EXECUTE'),
  'authenticated cannot execute the service-role-only automatic review function');
select ok(has_function_privilege('service_role', 'public.complete_automatic_review(uuid, boolean, text, jsonb)', 'EXECUTE'),
  'service_role can execute the automatic review function');
select ok(not has_function_privilege('authenticated', 'public.release_expired_reservations()', 'EXECUTE'),
  'authenticated cannot execute release_expired_reservations');

-- SECURITY DEFINER hygiene -----------------------------------------------------
select ok(
  (select count(*) = 0
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c = 'search_path='''''
                                                                                      or c = 'search_path=""')),
  'every SECURITY DEFINER function pins search_path to an empty path');

select ok(
  (select count(*) = 0
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and obj_description(p.oid, 'pg_proc') is null),
  'every SECURITY DEFINER function in public has a documented purpose (COMMENT)');

-- Money is never floating point -----------------------------------------------
select ok(
  (select count(*) = 0 from information_schema.columns
    where table_schema = 'public' and data_type in ('real', 'double precision')),
  'no floating-point column exists in schema public');

select ok(
  (select count(*) = 0 from information_schema.columns
    where table_schema = 'public' and data_type = 'timestamp without time zone'),
  'all timestamps are timestamptz');

-- Append-only tables ----------------------------------------------------------
select ok(
  (select count(*) = 8 from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
      and t.tgname in ('wt_append_only','aal_append_only','trv_append_only','sm_append_only',
                       'erq_append_only','navat_append_only','wt_no_truncate','aal_no_truncate')),
  'ledger, audit, review, message, quote and attempt tables are protected by append-only triggers');

-- Audit-fix structure checks ----------------------------------------------------
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'una_one_live_per_user_network'
                    and indexdef ilike '%(user_id, network_id)%' and indexdef ilike '%unique%'
                    and indexdef ilike '%pending%' and indexdef ilike '%manual_review%' and indexdef ilike '%verified%'),
  'one live network account per (user, network): partial unique index covers pending, manual_review, verified');
select ok(not exists (select 1 from information_schema.columns
                       where table_schema = 'public' and table_name = 'services' and column_name = 'review_mode'),
  'services has no editable review_mode column (review mode follows campaign type)');
select ok((select is_nullable = 'NO' from information_schema.columns
            where table_schema = 'public' and table_name = 'task_submissions' and column_name = 'proof_screenshot_path'),
  'task_submissions.proof_screenshot_path is NOT NULL');
select ok((select is_nullable = 'YES' from information_schema.columns
            where table_schema = 'public' and table_name = 'pro_campaign_details' and column_name = 'network_id'),
  'pro_campaign_details.network_id exists and is optional');
select ok(not has_column_privilege('authenticated', 'public.pro_campaign_details', 'network_id', 'UPDATE'),
  'the Pro campaign network association cannot be changed through the API');
select ok(not has_table_privilege('authenticated', 'public.service_instruction_templates', 'INSERT')
      and not has_table_privilege('authenticated', 'public.service_instruction_templates', 'UPDATE')
      and not has_table_privilege('authenticated', 'public.service_instruction_templates', 'DELETE'),
  'instruction templates are read-only through the API (revisions are written by an RPC)');
select ok(not has_column_privilege('authenticated', 'public.service_instruction_templates', 'created_by', 'SELECT'),
  'template author id is not readable through the API');
select ok(has_function_privilege('authenticated', 'public.admin_save_instruction_template(uuid, text, text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.admin_save_instruction_template(uuid, text, text)', 'EXECUTE'),
  'admin_save_instruction_template is executable by signed-in users only (permission checked inside)');
select ok(not has_function_privilege('authenticated', 'private.campaign_held_slots(uuid)', 'EXECUTE'),
  'authenticated cannot execute private.campaign_held_slots');

select * from finish();
rollback;
