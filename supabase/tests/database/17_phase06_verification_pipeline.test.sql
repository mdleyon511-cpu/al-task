-- Phase 06: verification pipeline (codes, attempts, screenshots, escalation, admin decision, privileges).
begin;
select plan(60);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000701', 'v1@example.test'),
  ('00000000-0000-0000-0000-000000000702', 'v2@example.test'),
  ('00000000-0000-0000-0000-000000000703', 'v3@example.test'),
  ('00000000-0000-0000-0000-000000000704', 'v4@example.test'),
  ('00000000-0000-0000-0000-000000000705', 'v5@example.test'),
  ('00000000-0000-0000-0000-000000000706', 'v6@example.test'),
  ('00000000-0000-0000-0000-000000000799', 'vadm@example.test'),
  ('00000000-0000-0000-0000-000000000798', 'vsup@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select '00000000-0000-0000-0000-000000000799', id from public.admin_roles where code = 'moderator';
insert into public.admin_user_roles (user_id, role_id)
  select '00000000-0000-0000-0000-000000000798', id from public.admin_roles where code = 'support_admin';
insert into public.networks (id, name, slug, sort_order, min_public_posts) values
  ('00000000-0000-0000-0000-000000000771', 'V Net', 'p6v-net', 971, 0);
-- six pending accounts on one network (one per user)
insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public)
  select u.id, '00000000-0000-0000-0000-000000000771', 'acct' || right(u.id::text, 1), 'acct' || right(u.id::text, 1), 'pending', true, true
    from public.profiles u where u.id::text like '00000000-0000-0000-0000-00000000070%';

create schema p6t;
grant usage on schema p6t to public;
create function p6t.acc(p text) returns uuid language sql security definer set search_path = '' as $f$ select id from public.user_network_accounts where account_username = p $f$;
create function p6t.h(p text) returns text language sql set search_path = '' as $f$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $f$;
create function p6t.req(p text) returns uuid language sql security definer set search_path = '' as $f$
  select id from public.network_account_verification_requests where user_network_account_id = p6t.acc(p) $f$;
grant execute on all functions in schema p6t to public;

-- ---- 1. issue_verification_code is for the trusted server only ---------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000701","role":"authenticated"}';
select throws_ok($$select public.issue_verification_code(p6t.acc('acct1'), p6t.h('x'), now() + interval '1 hour')$$, '42501', null, '1. a worker cannot issue a verification code (no EXECUTE)');
reset role;
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select lives_ok($$select * from public.issue_verification_code(p6t.acc('acct1'), p6t.h('code-1'), now() + interval '1 hour')$$, '1. the server issues a code');
select is((select count(*) from public.network_account_verification_requests where user_network_account_id = p6t.acc('acct1')), 1::bigint, '1. exactly one request row exists');
select throws_ok($$select * from public.issue_verification_code(p6t.acc('acct2'), p6t.h('code-1'), now() + interval '1 hour')$$, '23505', 'verification_code_reused', '2. the same code hash can never be used for another account');
select throws_ok($$select * from public.issue_verification_code(p6t.acc('acct2'), 'nothex', now() + interval '1 hour')$$, '23514', 'invalid_code_hash', '2. a malformed hash is refused');
select throws_ok($$select * from public.issue_verification_code(p6t.acc('acct2'), p6t.h('code-2'), now() + interval '30 days')$$, '23514', 'invalid_code_expiry', '2. an absurd expiry is refused');
select throws_ok($$select * from public.issue_verification_code(p6t.acc('acct2'), p6t.h('code-2'), now() - interval '1 hour')$$, '23514', 'invalid_code_expiry', '2. a past expiry is refused');

-- ---- 2. attempts are bound to the account: renewing a code never resets them ----------------------------------------------
select lives_ok($$insert into public.network_account_verification_attempts (request_id, screenshot_path, result, failure_reason) values (p6t.req('acct1'), 'u/r/a1.png', 'not_matched', 'code_not_found')$$, '3. attempt 1 (mismatch) recorded');
select is((select attempts_used from public.network_account_verification_requests where id = p6t.req('acct1')), 1::smallint, '3. attempts_used is 1');
select lives_ok($$select * from public.issue_verification_code(p6t.acc('acct1'), p6t.h('code-1b'), now() + interval '1 hour')$$, '3. the worker asks for a new code');
select is((select attempts_used from public.network_account_verification_requests where id = p6t.req('acct1')), 1::smallint, '3. attempts_used is STILL 1 (a new code does not reset the counter)');
select is((select count(*) from public.network_account_verification_requests where user_network_account_id = p6t.acc('acct1')), 1::bigint, '3. still exactly one request row (no second counter)');
select is((select code_hash from public.network_account_verification_requests where id = p6t.req('acct1')), p6t.h('code-1b'), '3. the hash was replaced (old code is dead)');
select lives_ok($$select public.expire_verification_requests()$$, '4. the expiry sweep runs');
reset role;
update public.network_account_verification_requests set created_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where id = p6t.req('acct1');
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select is(public.expire_verification_requests(), 1, '4. one expired code is marked');
select is((select status::text from public.network_account_verification_requests where id = p6t.req('acct1')), 'expired', '4. the request is expired');
select throws_ok($$insert into public.network_account_verification_attempts (request_id, screenshot_path, result) values (p6t.req('acct1'), 'u/r/a2.png', 'not_matched')$$, null, null, '4. an expired code accepts no attempt');
select lives_ok($$select * from public.issue_verification_code(p6t.acc('acct1'), p6t.h('code-1c'), now() + interval '1 hour')$$, '4. the worker renews the expired code');
select is((select status::text || attempts_used::text from public.network_account_verification_requests where id = p6t.req('acct1')), 'pending1', '4. same request reopened, attempts kept');
-- three attempts -> manual review, counter cannot be reset
select lives_ok($$insert into public.network_account_verification_attempts (request_id, screenshot_path, result, failure_reason) values (p6t.req('acct1'), 'u/r/a3.png', 'not_matched', 'x')$$, '5. attempt 2');
select lives_ok($$insert into public.network_account_verification_attempts (request_id, screenshot_path, result, failure_reason) values (p6t.req('acct1'), 'u/r/a4.png', 'not_matched', 'x')$$, '5. attempt 3');
reset role;
select is((select status::text from public.user_network_accounts where id = p6t.acc('acct1')), 'manual_review', '5. after three unsuccessful attempts the ACCOUNT is in manual review');
select is((select status::text from public.network_account_verification_requests where id = p6t.req('acct1')), 'manual_review', '5. ... and so is the REQUEST (same transaction)');
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select throws_ok($$select * from public.issue_verification_code(p6t.acc('acct1'), p6t.h('code-1d'), now() + interval '1 hour')$$, '23514', 'network_account_not_pending', '5. no new code can be issued once the account is in manual review');
select throws_ok($$insert into public.network_account_verification_attempts (request_id, screenshot_path, result) values (p6t.req('acct1'), 'u/r/a5.png', 'not_matched')$$, null, null, '5. a fourth attempt is refused by the database');

-- ---- 3. safe fallback without consuming an attempt ---------------------------------------------------------------------
select lives_ok($$select * from public.issue_verification_code(p6t.acc('acct3'), p6t.h('code-3'), now() + interval '1 hour')$$, '6. code for account 3');
select lives_ok($$select public.escalate_verification_to_manual_review(p6t.req('acct3'), 'unsupported network')$$, '6. the server escalates (unsupported / unclear)');
reset role;
select is((select status::text || '/' || (select attempts_used::text from public.network_account_verification_requests where id = p6t.req('acct3')) from public.user_network_accounts where id = p6t.acc('acct3')), 'manual_review/0', '6. account in manual review, NO attempt consumed');
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select throws_ok($$select public.escalate_verification_to_manual_review(p6t.req('acct3'), 'again')$$, '23514', 'verification_request_not_open', '6. escalating twice is refused');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000703","role":"authenticated"}';
select throws_ok($$select public.escalate_verification_to_manual_review(p6t.req('acct3'), 'x')$$, '42501', null, '6. a worker cannot escalate / skip attempts');
reset role;

-- ---- 4. screenshot evidence: owner-scoped path, duplicate detection, append-only ---------------------------------------
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select lives_ok($$select * from public.issue_verification_code(p6t.acc('acct4'), p6t.h('code-4'), now() + interval '1 hour')$$, '7. code for account 4');
select is(public.is_screenshot_duplicate(repeat('1', 64)), false, '7. a new image hash is not a duplicate');
select lives_ok(format($f$select public.record_network_account_screenshot(%L, %L, %L, 'image/png', 1000, 800, 600, 'ok', true, true, 90, 'manual-only', 'unsupported', 'manual_review', null)$f$,
  p6t.req('acct4'), '00000000-0000-0000-0000-000000000704/' || p6t.req('acct4') || '/s1.png', repeat('1', 64)), '7. the evidence row is recorded');
select is(public.is_screenshot_duplicate(repeat('1', 64)), true, '7. the same image is now a duplicate');
select throws_ok(format($f$select public.record_network_account_screenshot(%L, %L, %L, 'image/png', 1000, 800, 600, 'ok', true, true, 90, 'manual-only', 'unsupported', 'manual_review', null)$f$,
  p6t.req('acct4'), '00000000-0000-0000-0000-000000000704/' || p6t.req('acct4') || '/s2.png', repeat('1', 64)), '23505', 'duplicate_evidence', '7. the same image cannot back a second submission');
select throws_ok(format($f$select public.record_network_account_screenshot(%L, %L, %L, 'image/png', 1000, 800, 600, 'ok', true, true, 90, 'manual-only', 'unsupported', 'manual_review', null)$f$,
  p6t.req('acct4'), '00000000-0000-0000-0000-000000000705/' || p6t.req('acct4') || '/s3.png', repeat('2', 64)), '23514', 'invalid_evidence_path', '7. a path outside the owner-scoped folder is refused');
select throws_ok($$update public.network_account_screenshots set decision = 'verified'$$, '42501', null, '7. service_role cannot UPDATE evidence rows');
reset role;
select throws_ok($$delete from public.network_account_screenshots$$, '23001', null, '7. evidence rows are append-only (DELETE refused even for the owner of the table)');
select throws_ok($$update public.network_account_screenshots set decision = 'verified'$$, '23001', null, '7. evidence rows are append-only (UPDATE refused)');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000704","role":"authenticated"}';
select is((select count(*) from public.network_account_screenshots), 1::bigint, '8. the owner sees their own evidence row');
select throws_ok($$insert into public.network_account_screenshots (request_id, user_network_account_id, user_id, storage_path, content_sha256, mime_type, size_bytes, width, height, ocr_status, adapter, adapter_outcome, decision) values (gen_random_uuid(), gen_random_uuid(), '00000000-0000-0000-0000-000000000704', 'x', repeat('3', 64), 'image/png', 1, 300, 300, 'ok', 'a', 'verified', 'verified')$$, '42501', null, '8. a worker cannot insert evidence rows');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000705","role":"authenticated"}';
select is((select count(*) from public.network_account_screenshots), 0::bigint, '8. another worker sees none of it');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000799","role":"authenticated"}';
select is((select count(*) from public.network_account_screenshots), 1::bigint, '8. a reviewer with verification.view sees it');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000798","role":"authenticated"}';
select is((select count(*) from public.network_account_screenshots), 0::bigint, '8. an admin WITHOUT verification.view does not (support_admin)');
reset role;

-- ---- 5. worker verification state: counts only, no hash ------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000701","role":"authenticated"}';
select is((select attempts_remaining from public.get_my_verification_state(p6t.acc('acct1'))), 0, '9. attempts_remaining is 0 after three failures');
select is((select count(*) from public.get_my_verification_state(p6t.acc('acct2'))), 0::bigint, '9. another worker''s account returns nothing');
reset role;

-- ---- 6. admin decisions ------------------------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000701","role":"authenticated"}';
select throws_ok($$select public.admin_decide_verification(p6t.acc('acct1'), 'approve', 'x', true, true, 5, 'acct1')$$, '42501', null, '10. a worker cannot decide a verification');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000798","role":"authenticated"}';
select throws_ok($$select public.admin_decide_verification(p6t.acc('acct1'), 'approve', 'x', true, true, 5, 'acct1')$$, '42501', null, '10. an admin without verification.review cannot decide');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000799","role":"authenticated"}';
select throws_ok($$select public.admin_decide_verification(p6t.acc('acct1'), 'maybe', 'x', true, true, 5, 'acct1')$$, '23514', 'invalid_decision', '10. an unknown decision is refused');
select throws_ok($$select public.admin_decide_verification(p6t.acc('acct1'), 'reject', '', null, null, null, null)$$, '23514', 'rejection_reason_required', '10. rejection needs a reason');
select lives_ok($$select public.admin_decide_verification(p6t.acc('acct1'), 'approve', 'Code visible in bio', true, true, 5, 'acct1')$$, '10. the admin approves a manual-review account');
reset role;
select is((select status::text from public.user_network_accounts where id = p6t.acc('acct1')), 'verified', '10. the account is verified');
select is((select status::text || '/' || verified_by_method::text from public.network_account_verification_requests where id = p6t.req('acct1')), 'verified/manual', '10. request verified by the manual method (same transaction)');
select is((select count(*) from public.admin_activity_logs where action = 'set_network_account_status' and target_entity_id = p6t.acc('acct1')::text), 1::bigint, '10. the decision is in the audit log');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000799","role":"authenticated"}';
select lives_ok($$select public.admin_decide_verification(p6t.acc('acct3'), 'reject', 'Code not in the bio', null, null, null, null)$$, '11. the admin rejects with a reason');
select lives_ok($$select public.admin_decide_verification(p6t.acc('acct2'), 'keep', 'Looking into it', null, null, null, null)$$, '12. keep: a pending account moves to manual review');
reset role;
select is((select status::text from public.user_network_accounts where id = p6t.acc('acct3')), 'rejected', '11. rejected (the network slot is released)');
select is((select status::text from public.user_network_accounts where id = p6t.acc('acct2')), 'manual_review', '12. kept in manual review');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000799","role":"authenticated"}';
select lives_ok($$select public.admin_decide_verification(p6t.acc('acct2'), 'keep', 'Still checking', null, null, null, null)$$, '12. keep on an account already in manual review is only logged');
select is((select count(*) from public.admin_list_verification_queue('manual_review', null, 25, 0)), 1::bigint, '13. the queue lists exactly the account kept in manual review (verified and rejected ones are gone)');
reset role;
select * from finish();
rollback;
