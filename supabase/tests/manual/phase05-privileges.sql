-- Phase 05 privilege check on a REAL PostgreSQL database. No pgTAP, no shim: plain SQL that raises an exception on failure.
-- Read-only (catalog functions + SELECTs inside a transaction that is rolled back).
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/manual/phase05-privileges.sql
-- Run it on a LOCAL or STAGING database after applying the Phase 05 migration. Exit code 0 = all checks passed.
begin;
create temp table _p05_checks (n int, ok bool, what text);
grant all on _p05_checks to public;
do $$
declare
  r record;
  n int := 0;
begin
  for r in
    select * from (values
      ('table select, authenticated, verification requests', has_table_privilege('authenticated', 'public.network_account_verification_requests', 'select'), false),
      ('column review_note, authenticated',   has_column_privilege('authenticated', 'public.network_account_verification_requests', 'review_note', 'select'), false),
      ('column reviewed_by, authenticated',   has_column_privilege('authenticated', 'public.network_account_verification_requests', 'reviewed_by', 'select'), false),
      ('column code_hash, authenticated',     has_column_privilege('authenticated', 'public.network_account_verification_requests', 'code_hash', 'select'), false),
      ('column status, authenticated (safe column kept)', has_column_privilege('authenticated', 'public.network_account_verification_requests', 'status', 'select'), true),
      ('column reviewed_at, authenticated (safe column kept)', has_column_privilege('authenticated', 'public.network_account_verification_requests', 'reviewed_at', 'select'), true),
      ('table select, authenticated, events', has_table_privilege('authenticated', 'public.network_account_events', 'select'), false),
      ('column actor_id, authenticated',      has_column_privilege('authenticated', 'public.network_account_events', 'actor_id', 'select'), false),
      ('column new_status, authenticated (safe column kept)', has_column_privilege('authenticated', 'public.network_account_events', 'new_status', 'select'), true),
      ('events insert, authenticated',        has_table_privilege('authenticated', 'public.network_account_events', 'insert'), false),
      ('events update, authenticated',        has_table_privilege('authenticated', 'public.network_account_events', 'update'), false),
      ('events delete, authenticated',        has_table_privilege('authenticated', 'public.network_account_events', 'delete'), false),
      ('events select, anon',                 has_table_privilege('anon', 'public.network_account_events', 'select'), false),
      ('events column select, anon',          has_column_privilege('anon', 'public.network_account_events', 'id', 'select'), false),
      ('verification requests select, anon',  has_table_privilege('anon', 'public.network_account_verification_requests', 'select'), false),
      ('accounts update, authenticated',      has_table_privilege('authenticated', 'public.user_network_accounts', 'update'), false),
      ('admin status rpc, anon',              has_function_privilege('anon', 'public.admin_set_network_account_status(uuid, public.network_account_status, text)', 'execute'), false),
      ('admin list verifications rpc, anon',  has_function_privilege('anon', 'public.admin_list_network_account_verifications(uuid)', 'execute'), false),
      ('admin list events rpc, anon',         has_function_privilege('anon', 'public.admin_list_network_account_events(uuid)', 'execute'), false),
      ('admin list verifications rpc, authenticated (authorised inside)', has_function_privilege('authenticated', 'public.admin_list_network_account_verifications(uuid)', 'execute'), true),
      ('admin list events rpc, authenticated (authorised inside)', has_function_privilege('authenticated', 'public.admin_list_network_account_events(uuid)', 'execute'), true)
    ) as t(what, got, want)
  loop
    n := n + 1;
    insert into _p05_checks values (n, r.got = r.want, r.what || ': got ' || r.got || ', want ' || r.want);
  end loop;
end $$;

-- Behavioural proof with the real role (no JWT needed: the privilege check happens before any row is read).
set local role authenticated;
do $$
begin
  begin perform review_note from public.network_account_verification_requests limit 1; insert into _p05_checks values (100, false, 'select review_note was ALLOWED');
  exception when insufficient_privilege then insert into _p05_checks values (100, true, 'select review_note denied (42501)'); end;
  begin perform actor_id from public.network_account_events limit 1; insert into _p05_checks values (101, false, 'select actor_id was ALLOWED');
  exception when insufficient_privilege then insert into _p05_checks values (101, true, 'select actor_id denied (42501)'); end;
  begin perform status from public.network_account_verification_requests limit 1; insert into _p05_checks values (102, true, 'select status allowed');
  exception when insufficient_privilege then insert into _p05_checks values (102, false, 'select status was DENIED (safe column lost)'); end;
end $$;
reset role;

select n, case when ok then 'PASS' else 'FAIL' end as result, what from _p05_checks order by n;
do $$
begin
  if exists (select 1 from _p05_checks where not ok) then raise exception 'PHASE05 PRIVILEGE CHECK FAILED: % check(s)', (select count(*) from _p05_checks where not ok); end if;
end $$;
rollback;
