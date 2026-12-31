-- Phase 05 account-history dashboard compatibility contract.
begin;
select plan(14);

select ok(to_regclass('public.network_account_events') is not null, 'account history table exists');
select ok((select relrowsecurity from pg_class where oid='public.network_account_events'::regclass), 'account history RLS is enabled');
select ok(exists (select 1 from pg_policies where schemaname='public' and tablename='network_account_events' and policyname='nae2_select_own' and cmd='SELECT'), 'worker history policy is owner-scoped');
select ok(exists (select 1 from pg_policies where schemaname='public' and tablename='network_account_events' and policyname='nae2_select_admin' and cmd='SELECT'), 'admin history policy is permission-scoped');
select ok(has_column_privilege('authenticated','public.network_account_events','action','SELECT'), 'workers can read their own event action');
select ok(has_column_privilege('authenticated','public.network_account_events','created_at','SELECT'), 'workers can read event timestamps');
select ok(not has_column_privilege('authenticated','public.network_account_events','actor_id','SELECT'), 'workers cannot read internal actor identity');
select ok(to_regprocedure('private.record_network_account_event()') is not null, 'history trigger function exists');
select ok((select prosecdef from pg_proc where oid='private.record_network_account_event()'::regprocedure), 'history trigger function is SECURITY DEFINER');
select ok((select coalesce(proconfig,'{}'::text[]) @> array['search_path=""']::text[] from pg_proc where oid='private.record_network_account_event()'::regprocedure), 'history trigger function pins an empty search_path');
select ok(not has_function_privilege('authenticated','private.record_network_account_event()','EXECUTE'), 'authenticated users cannot invoke the trigger helper directly');
select ok(exists (select 1 from pg_trigger where tgrelid='public.network_account_events'::regclass and tgname='nae2_append_only' and not tgisinternal), 'account history rejects update/delete mutations');
select ok(exists (select 1 from pg_trigger where tgrelid='public.network_account_events'::regclass and tgname='nae2_no_truncate' and not tgisinternal), 'account history rejects truncate mutations');
select is((select count(*)::integer from pg_trigger where tgrelid='public.user_network_accounts'::regclass and tgname in ('una_record_event_ins','una_record_event_upd') and not tgisinternal), 2, 'both insert and status-change history triggers are installed');

select * from finish();
rollback;
