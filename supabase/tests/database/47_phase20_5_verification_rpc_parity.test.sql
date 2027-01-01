-- Phase 20.5: Production verification RPC parity, grants, ownership and append-only evidence.
begin;
select plan(42);

select has_table('public', 'network_account_screenshots', 'the missing screenshot metadata table is restored');
select ok((select relrowsecurity from pg_class where oid = 'public.network_account_screenshots'::regclass), 'screenshot metadata has RLS enabled');
select ok(not has_table_privilege('anon', 'public.network_account_screenshots', 'SELECT'), 'anon cannot read screenshot metadata');
select ok(has_table_privilege('authenticated', 'public.network_account_screenshots', 'SELECT'), 'authenticated can reach owner/admin-filtered screenshot metadata');
select ok(has_table_privilege('service_role', 'public.network_account_screenshots', 'SELECT'), 'trusted service role can read screenshot metadata');
select ok(not has_table_privilege('authenticated', 'public.network_account_screenshots', 'INSERT'), 'authenticated cannot insert screenshot metadata directly');
select ok(not has_table_privilege('authenticated', 'public.network_account_screenshots', 'UPDATE'), 'authenticated cannot update screenshot metadata');
select ok(not has_table_privilege('authenticated', 'public.network_account_screenshots', 'DELETE'), 'authenticated cannot delete screenshot metadata');
select ok(not has_table_privilege('service_role', 'public.network_account_screenshots', 'INSERT'), 'service role cannot bypass the metadata RPC with direct insert');
select ok(not has_table_privilege('service_role', 'public.network_account_screenshots', 'UPDATE'), 'service role cannot update append-only metadata directly');
select ok(not has_table_privilege('service_role', 'public.network_account_screenshots', 'DELETE'), 'service role cannot delete append-only metadata directly');

select ok(exists (select 1 from pg_indexes where schemaname='public' and indexname='navr_code_hash_key' and indexdef ilike '%UNIQUE%'), 'verification code hashes are globally unique');
select ok(exists (select 1 from pg_constraint where conrelid='public.network_account_screenshots'::regclass and conname='nas_sha_key' and contype='u'), 'screenshot content hashes are unique');

select ok((select prosecdef from pg_proc where oid='public.issue_verification_code(uuid,text,timestamptz)'::regprocedure), 'code issuance is a SECURITY DEFINER function');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid='public.issue_verification_code(uuid,text,timestamptz)'::regprocedure), 'code issuance pins an empty search_path');
select ok(has_function_privilege('service_role','public.issue_verification_code(uuid,text,timestamptz)','EXECUTE'), 'service role can issue verification codes');
select ok(not has_function_privilege('anon','public.issue_verification_code(uuid,text,timestamptz)','EXECUTE'), 'anon cannot issue verification codes');
select ok(not has_function_privilege('authenticated','public.issue_verification_code(uuid,text,timestamptz)','EXECUTE'), 'authenticated users cannot issue verification codes');

select ok(has_function_privilege('authenticated','public.get_my_verification_state(uuid)','EXECUTE'), 'authenticated workers can read their own verification state');
select ok(not has_function_privilege('anon','public.get_my_verification_state(uuid)','EXECUTE'), 'anon cannot read verification state');
select ok(pg_get_function_result('public.get_my_verification_state(uuid)'::regprocedure) !~* 'code_hash|review_note|reviewed_by', 'worker state result excludes hashes and reviewer data');
select ok(pg_get_functiondef('public.get_my_verification_state(uuid)'::regprocedure) ilike '%auth.uid()%', 'worker state requires an authenticated identity');
select ok(pg_get_functiondef('public.get_my_verification_state(uuid)'::regprocedure) ilike '%r.user_id = v_uid%', 'worker state is scoped to the caller-owned request');

select ok(has_function_privilege('service_role','public.escalate_verification_to_manual_review(uuid,text)','EXECUTE'), 'service role can move an unsupported account to manual review');
select ok(not has_function_privilege('anon','public.escalate_verification_to_manual_review(uuid,text)','EXECUTE'), 'anon cannot escalate verification');
select ok(has_function_privilege('service_role','public.is_screenshot_duplicate(text)','EXECUTE'), 'service role can check duplicate screenshot hashes');
select ok(not has_function_privilege('authenticated','public.is_screenshot_duplicate(text)','EXECUTE'), 'authenticated cannot query cross-user duplicate evidence');

select ok(has_function_privilege('service_role','public.record_network_account_screenshot(uuid,text,text,text,integer,integer,integer,text,boolean,boolean,integer,text,text,text,integer)','EXECUTE'), 'service role can append screenshot metadata through the trusted RPC');
select ok(not has_function_privilege('anon','public.record_network_account_screenshot(uuid,text,text,text,integer,integer,integer,text,boolean,boolean,integer,text,text,text,integer)','EXECUTE'), 'anon cannot append screenshot metadata');
select ok(not has_function_privilege('authenticated','public.record_network_account_screenshot(uuid,text,text,text,integer,integer,integer,text,boolean,boolean,integer,text,text,text,integer)','EXECUTE'), 'authenticated cannot append screenshot metadata');
select ok(pg_get_functiondef('public.record_network_account_screenshot(uuid,text,text,text,integer,integer,integer,text,boolean,boolean,integer,text,text,text,integer)'::regprocedure) ilike '%invalid_evidence_path%', 'screenshot recording validates the user/request-scoped Storage path');

select ok(has_function_privilege('service_role','public.expire_verification_requests()','EXECUTE'), 'service role can run the bounded verification expiry sweep');
select ok(not has_function_privilege('authenticated','public.expire_verification_requests()','EXECUTE'), 'authenticated users cannot run the expiry sweep');

select ok(has_function_privilege('authenticated','public.admin_list_verification_screenshots(uuid)','EXECUTE'), 'authenticated session can reach the Admin screenshot reader');
select ok(not has_function_privilege('anon','public.admin_list_verification_screenshots(uuid)','EXECUTE'), 'anon cannot reach the Admin screenshot reader');
select ok(pg_get_functiondef('public.admin_list_verification_screenshots(uuid)'::regprocedure) ilike '%private.require_admin_permission%', 'Admin screenshot reader rechecks verification.view in the database');

select is((select count(*) from pg_trigger where tgrelid='public.network_account_screenshots'::regclass and tgname in ('nas_append_only','nas_no_truncate') and not tgisinternal), 2::bigint, 'append-only UPDATE/DELETE and TRUNCATE guards exist');
select ok(exists (select 1 from pg_trigger where tgrelid='public.network_account_screenshots'::regclass and tgname='nas_no_truncate'), 'TRUNCATE is blocked by a statement trigger');
select ok(exists (select 1 from pg_policies where schemaname='public' and tablename='network_account_screenshots' and policyname='nas_select_own' and cmd='SELECT'), 'owner SELECT policy exists');
select ok(exists (select 1 from pg_policies where schemaname='public' and tablename='network_account_screenshots' and policyname='nas_select_admin' and cmd='SELECT'), 'verification.view Admin SELECT policy exists');

select ok(to_regprocedure('public.admin_list_verification_queue(text,text,integer,integer)') is not null, 'the existing Admin verification queue RPC remains present');
select ok(pg_get_functiondef('public.admin_list_verification_queue(text,text,integer,integer)'::regprocedure) ilike '%network_account_screenshots%', 'the restored metadata table satisfies the existing Admin queue dependency');

select * from finish();
rollback;
