-- service_role (trusted server, bypasses RLS) is least-privilege, and the capacity / status invariants
-- hold for EVERY writer: direct changes through the API roles are refused by privileges, and direct
-- changes by the table owner are refused by triggers / constraints. Valid RPC workflows still work.
-- Single-session tests (see tests/manual/ for the two-session procedures).
begin;
select plan(68);

-- =====================================================================================================
-- A. Catalog-level permission audit (no data needed)
-- =====================================================================================================
select is((select count(*) from information_schema.role_table_grants
            where grantee = 'service_role' and table_schema = 'public'
              and privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')),
  0::bigint, 'service_role has no UPDATE / DELETE / TRUNCATE / REFERENCES / TRIGGER on any table (the old "grant all" is gone)');
select is((select count(*) from information_schema.column_privileges
            where grantee = 'service_role' and table_schema = 'public' and privilege_type = 'UPDATE'),
  0::bigint, 'service_role has no column-level UPDATE either');
select is((select count(*) from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
              and not has_table_privilege('service_role', c.oid, 'SELECT')),
  0::bigint, 'service_role can read every table and view (server jobs, reporting)');
select is((select string_agg(c.relname, ',' order by c.relname) from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
              and has_any_column_privilege('service_role', c.oid, 'INSERT')),
  'exchange_rate_quotes,network_account_verification_attempts,network_account_verification_requests',
  'service_role may INSERT into exactly three tables: quotes, verification requests, verification attempts');
select is((select string_agg(p.proname, ',' order by p.proname) from pg_proc p
            where p.pronamespace = 'public'::regnamespace and has_function_privilege('service_role', p.oid, 'EXECUTE')),
  'complete_automatic_review,escalate_verification_to_manual_review,expire_verification_requests,is_screenshot_duplicate,issue_verification_code,record_network_account_evidence,record_network_account_screenshot,release_expired_reservations,service_process_announcements',
  'service_role can execute exactly the three Phase 02 functions plus the five Phase 06 verification-pipeline functions and the Phase 08 announcement scheduler (no user or admin RPC)');
select is((select count(*) from pg_proc p
            where p.pronamespace = 'private'::regnamespace and has_function_privilege('service_role', p.oid, 'EXECUTE')),
  0::bigint, 'service_role cannot execute any private function (triggers are SECURITY DEFINER, so they still work)');
select is((select count(*) from pg_proc p
            where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'EXECUTE')
              and p.proname in ('release_expired_reservations', 'complete_automatic_review')),
  0::bigint, 'authenticated cannot execute the two service-role-only functions');
select ok(not exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
                        and case when c.relkind = 'S' then has_sequence_privilege('service_role', c.oid, 'USAGE') end),
  'service_role holds no sequence privileges');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.prosecdef
              and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c in ('search_path=""', 'search_path=''''') )),
  0::bigint, 'every SECURITY DEFINER function pins an empty search_path (incl. the new guard triggers)');
select ok((select bool_and(p.prosecdef) from pg_proc p
            where p.pronamespace = 'private'::regnamespace
              and p.proname in ('guard_campaign_immutability', 'guard_reservation_update', 'enforce_reservation_capacity',
                                'guard_submission_reservation', 'check_submission_count_consistent',
                                'check_closed_campaign_reservations', 'guard_network_account_update',
                                'network_account_evidence_before_insert')),
  'capacity / lifecycle / evidence trigger functions are SECURITY DEFINER, so they run with the same rights whoever writes');

-- =====================================================================================================
-- Fixture
-- =====================================================================================================
insert into auth.users (id, email)
  select ('00000000-0000-0000-0000-0000000004' || lpad(g::text, 2, '0'))::uuid, 'w' || g || '@example.test' from generate_series(1, 4) g;
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'adv@example.test'), ('aaaaaaaa-0000-0000-0000-000000000005', 'plain-admin@example.test');
insert into public.networks (id, name, slug, sort_order) values ('00000000-0000-0000-0000-0000000000a1', 'ZZ One', 'zz-one', 901);
insert into public.services (id, network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Auto', 'auto', 'c', 10, 7, 3);
insert into public.service_instruction_templates (service_id, title, instructions) values ('00000000-0000-0000-0000-0000000000b1', 'T1', 'Original instructions');
insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
  select id, '00000000-0000-0000-0000-0000000000a1', 'u', 'user' || id::text, 'pending', true, true from public.profiles where id::text like '00000000-0000-0000-0000-0000000004%';
insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.status = 'pending';
update public.user_network_accounts set status = 'verified', verified_at = now() where status = 'pending';
select private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111', 'deposit_credit', 100, 0, 'fund-adv', null, null, null, null, '{}');
create function pg_temp.mk_campaign(p_id uuid, p_qty integer) returns uuid language plpgsql as $f$
declare
  v_budget numeric(20,8) := p_qty * 20::numeric / 1000;
  v_tx uuid;
begin
  v_tx := private.apply_wallet_transaction('11111111-1111-1111-1111-111111111111', 'campaign_charge', -v_budget, 0, 'tc:' || p_id::text, 'campaign', p_id, 'test charge', null);
  insert into public.campaigns (id, advertiser_id, service_id, campaign_type, review_mode, target_url, quantity_total,
    budget_total, advertiser_price_snapshot, worker_reward_snapshot, platform_commission_snapshot, instructions_snapshot, charge_transaction_id)
  values (p_id, '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000b1', 'regular', 'automatic',
    'https://t.example/' || p_id::text, p_qty, v_budget, 20, 14, 6, 'test instructions', v_tx);
  return p_id;
end $f$;
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-0000000000a1', 2);   -- CA: qty 2
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-0000000000a2', 3);   -- CB: qty 3
select pg_temp.mk_campaign('cccccccc-0000-0000-0000-0000000000a3', 1);   -- CC: qty 1

-- =====================================================================================================
-- B. Direct writes as service_role are refused (privileges), for every sensitive record family
-- =====================================================================================================
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select throws_ok($$update public.campaigns set submitted_count = 1 where id = 'cccccccc-0000-0000-0000-0000000000a1'$$, '42501', null, 'service_role cannot raise campaigns.submitted_count');
select throws_ok($$update public.campaigns set status = 'completed' where id = 'cccccccc-0000-0000-0000-0000000000a1'$$, '42501', null, 'service_role cannot change a campaign status');
select throws_ok($$delete from public.campaigns$$, '42501', null, 'service_role cannot delete campaigns');
select throws_ok($$insert into public.task_reservations (campaign_id, worker_id) values ('cccccccc-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000401')$$, '42501', null, 'service_role cannot insert reservations');
select throws_ok($$update public.task_reservations set status = 'cancelled'$$, '42501', null, 'service_role cannot change reservations directly');
select throws_ok($$insert into public.task_submissions (campaign_id, worker_id, reservation_id, proof_screenshot_path, status, reward_amount) select campaign_id, worker_id, id, 'x.png', 'in_queue', 0 from public.task_reservations$$, '42501', null, 'service_role cannot insert submissions');
select throws_ok($$update public.task_submissions set status = 'paid'$$, '42501', null, 'service_role cannot change a submission status');
select throws_ok($$insert into public.task_reviews (submission_id, review_type, decision) values (gen_random_uuid(), 'automatic', 'approved')$$, '42501', null, 'service_role cannot write review history directly');
select throws_ok($$update public.wallets set available_balance = 1000$$, '42501', null, 'service_role cannot edit wallet balances');
select throws_ok($$insert into public.wallet_transactions (wallet_id, user_id, transaction_type) values (gen_random_uuid(), gen_random_uuid(), 'deposit_credit')$$, '42501', null, 'service_role cannot write ledger rows directly');
select throws_ok($$update public.deposit_requests set status = 'approved'$$, '42501', null, 'service_role cannot approve deposits directly');
select throws_ok($$update public.withdrawal_requests set status = 'completed'$$, '42501', null, 'service_role cannot complete withdrawals directly');
select throws_ok($$update public.user_network_accounts set status = 'verified', verified_at = now()$$, '42501', null, 'service_role cannot set an account to verified directly');
select throws_ok($$update public.network_account_verification_requests set status = 'verified'$$, '42501', null, 'service_role cannot set a verification request to verified directly');
select throws_ok($$insert into public.network_account_evidence (user_network_account_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts) select id, 'automatic', true, true, 9, 'x', true, 0 from public.user_network_accounts$$, '42501', null, 'service_role cannot insert evidence directly (only through record_network_account_evidence)');
select throws_ok($$insert into public.admin_user_roles (user_id, role_id) select 'aaaaaaaa-0000-0000-0000-000000000005', id from public.admin_roles limit 1$$, '42501', null, 'service_role cannot assign admin roles directly');
select throws_ok($$update public.admin_role_permissions set permission_id = permission_id$$, '42501', null, 'service_role cannot edit role permissions directly');
select throws_ok($$update public.profiles set account_status = 'suspended'$$, '42501', null, 'service_role cannot change account_status directly');
select throws_ok($$delete from public.wallet_transactions$$, '42501', null, 'service_role cannot delete ledger rows');
select throws_ok($$truncate public.admin_activity_logs$$, '42501', null, 'service_role cannot TRUNCATE the audit log');
reset role;

-- =====================================================================================================
-- C. The same invariants hold for the TABLE OWNER (triggers / constraints, not only privileges)
-- =====================================================================================================
select throws_ok($$update public.campaigns set submitted_count = 1 where id = 'cccccccc-0000-0000-0000-0000000000a1'$$, '23001', 'submitted_count_must_match_submissions',
  'submitted_count cannot be raised without a real submission behind it');
select throws_ok($$update public.campaigns set status = 'completed' where id = 'cccccccc-0000-0000-0000-0000000000a1'$$, '23001', 'campaign_not_full',
  'a campaign cannot be completed before every slot is used');

-- C1. over-capacity increment: two active reservations hold CA (qty 2); a submission + count++ while both still hold = 3 > 2
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000401","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-0000000000a1')$$, 'w401 reserves CA (1 of 2 held)');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000402","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-0000000000a1')$$, 'w402 reserves CA (2 of 2 held)');
reset role;
select throws_ok($$do $t$ begin
  insert into public.task_submissions (campaign_id, worker_id, reservation_id, proof_screenshot_path, status, reward_amount)
    select campaign_id, worker_id, id, 'inv/b.png', 'in_queue', 0.014 from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000401' and status = 'active';
  update public.campaigns set submitted_count = 1 where id = 'cccccccc-0000-0000-0000-0000000000a1';
end $t$ $$, '23001', 'campaign_capacity_exceeded',
  'submitted + held can never exceed quantity: raising the count while the reservation still holds its slot is refused');
select throws_ok($$do $t$ begin
  insert into public.task_submissions (campaign_id, worker_id, reservation_id, proof_screenshot_path, status, reward_amount)
    select campaign_id, worker_id, id, 'inv/c.png', 'in_queue', 0.014 from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000401' and status = 'active';
  set constraints all immediate;
end $t$ $$, '23514', 'submitted_count_mismatch',
  'a submission whose slot was never counted is refused at commit time (deferred consistency check)');
select throws_ok($$do $t$ begin
  update public.campaigns set status = 'cancelled', cancelled_at = now() where id = 'cccccccc-0000-0000-0000-0000000000a1';
  set constraints all immediate;
end $t$ $$, '23514', 'closed_campaign_has_active_reservations',
  'a campaign cannot be closed while it still has active reservations (checked at commit)');
select throws_ok($$update public.task_reservations set status = 'completed', released_at = now(), release_reason = 'x' where worker_id = '00000000-0000-0000-0000-000000000402' and status = 'active'$$,
  '23001', 'reservation_completed_requires_submission', 'a reservation cannot be marked completed without a submission');
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-0000000000a1'), 2, 'none of the refused changes altered the held capacity (still 2 of 2)');
select is((select submitted_count from public.campaigns where id = 'cccccccc-0000-0000-0000-0000000000a1'), 0, 'none of the refused changes altered submitted_count');

-- =====================================================================================================
-- D. Intended RPC workflows still work and satisfy every deferred check
-- =====================================================================================================
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000401","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000401' and status = 'active'), 'shots/w401.png', null)$$, 'w401 submits through submit_task');
reset role;
set constraints all immediate;
set constraints all deferred;
select is((select submitted_count from public.campaigns where id = 'cccccccc-0000-0000-0000-0000000000a1'), 1, 'the RPC consumed exactly one slot (deferred consistency checks passed)');
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-0000000000a1'), 1, 'only the other worker still holds a slot: submitted 1 + held 1 = 2 = quantity');
select is((select status::text from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000401'), 'completed', 'w401''s reservation is completed by the RPC');
select throws_ok($$insert into public.task_submissions (campaign_id, worker_id, reservation_id, proof_screenshot_path, status, reward_amount)
  select campaign_id, worker_id, id, 'inv/a.png', 'in_queue', 0.014 from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000401'$$,
  '23514', 'reservation_not_active', 'a submission can only be created for an ACTIVE reservation: the already-completed one is refused (any writer)');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000402","role":"authenticated"}';
select lives_ok($$select public.submit_task((select id from public.task_reservations where worker_id = '00000000-0000-0000-0000-000000000402' and status = 'active'), 'shots/w402.png', 'note')$$, 'w402 submits the last slot');
reset role;
set constraints all immediate;
set constraints all deferred;
select is((select status::text || '|' || submitted_count::text from public.campaigns where id = 'cccccccc-0000-0000-0000-0000000000a1'), 'completed|2', 'the campaign completes exactly when the last slot is used');
select is(private.campaign_held_slots('cccccccc-0000-0000-0000-0000000000a1'), 0, 'a completed campaign holds nothing');
select is((select count(*) from public.task_reservations where campaign_id = 'cccccccc-0000-0000-0000-0000000000a1' and status = 'active'), 0::bigint, 'no reservation is left In Progress on a completed campaign');
select throws_ok($$update public.campaigns set status = 'active', completed_at = null where id = 'cccccccc-0000-0000-0000-0000000000a1'$$, '23001', 'Campaign status completed is final', 'a completed campaign cannot be reopened');

-- cancel / remove paths clear reservations and pass the deferred check
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000403","role":"authenticated"}';
select lives_ok($$select public.reserve_task('cccccccc-0000-0000-0000-0000000000a2')$$, 'w403 reserves CB');
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.cancel_campaign('cccccccc-0000-0000-0000-0000000000a2')$$, 'the advertiser cancels CB');
reset role;
set constraints all immediate;
set constraints all deferred;
select is((select count(*) from public.task_reservations where campaign_id = 'cccccccc-0000-0000-0000-0000000000a2' and status = 'active'), 0::bigint, 'cancelling a campaign cancels its active reservations (deferred check passes)');
select is((select status::text from public.task_reservations where campaign_id = 'cccccccc-0000-0000-0000-0000000000a2'), 'cancelled', 'the reservation is cancelled, not left active');

-- trusted server operations still work
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select lives_ok($$select public.release_expired_reservations()$$, 'service_role runs the expiry sweeper');
select lives_ok($$select public.complete_automatic_review((select id from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000401'), true)$$, 'service_role completes an automatic review (the trigger chain runs with definer rights)');
reset role;
select is((select status::text from public.task_submissions where worker_id = '00000000-0000-0000-0000-000000000401'), 'paid', 'the reviewed submission is Paid');
select is((select available_balance from public.wallets where user_id = '00000000-0000-0000-0000-000000000401'), 0.014::numeric(20,8), 'the reward went through the ledger writer');

-- =====================================================================================================
-- E. Admin-only operations refuse a worker; a plain admin without the permission is refused too
-- =====================================================================================================
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000404","role":"authenticated"}';
select throws_ok($$select public.admin_review_verification(gen_random_uuid(), true, null)$$, '42501', null, 'worker: admin_review_verification refused');
select throws_ok($$select public.admin_cancel_campaign('cccccccc-0000-0000-0000-0000000000a3', 'x')$$, '42501', null, 'worker: admin_cancel_campaign refused');
select throws_ok($$select public.admin_review_submission(gen_random_uuid(), true, null)$$, '42501', null, 'worker: admin_review_submission refused');
select throws_ok($$select public.admin_review_deposit(gen_random_uuid(), true, null)$$, '42501', null, 'worker: admin_review_deposit refused');
select throws_ok($$select public.admin_adjust_wallet('00000000-0000-0000-0000-000000000404', 5, 'free money', 'k-1')$$, '42501', null, 'worker: admin_adjust_wallet refused');
select throws_ok($$select public.admin_assign_role('00000000-0000-0000-0000-000000000404', 'super_admin')$$, '42501', null, 'worker: admin_assign_role refused (no self-promotion)');
select throws_ok($$select public.admin_save_instruction_template('00000000-0000-0000-0000-0000000000b1', 'x', 'y')$$, '42501', null, 'worker: admin_save_instruction_template refused');
select throws_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000404'), true, true, 50, 'u')$$, '42501', null, 'worker: record_network_account_evidence refused');
reset role;
insert into public.admin_roles (id, code, name) values ('99999999-0000-0000-0000-000000000001', 'empty_role', 'Empty role');
insert into public.admin_user_roles (user_id, role_id) values ('aaaaaaaa-0000-0000-0000-000000000005', '99999999-0000-0000-0000-000000000001');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$select public.admin_adjust_wallet('00000000-0000-0000-0000-000000000404', 5, 'free money', 'k-2')$$, '42501', null, 'an admin role without wallets.adjust is refused');
select throws_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000404'), true, true, 50, 'u')$$, '42501', null, 'an admin role without verification.review cannot record evidence');
reset role;

select * from finish();
rollback;
