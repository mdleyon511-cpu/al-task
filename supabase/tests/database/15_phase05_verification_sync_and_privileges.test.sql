-- Phase 05 (audit fix): account status and verification-request status stay in step when an admin acts,
-- the admin read path exists, and column privileges hide admin-only data from workers.
begin;
select plan(40);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000601', 'sw@example.test'),
  ('00000000-0000-0000-0000-000000000602', 'sadm@example.test'),
  ('00000000-0000-0000-0000-000000000603', 'sw2@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select '00000000-0000-0000-0000-000000000602', id from public.admin_roles where code = 'moderator';
insert into public.networks (id, name, slug, sort_order, min_public_posts)
  select ('00000000-0000-0000-0000-0000000006' || lpad(g::text, 2, '0'))::uuid, 'S ' || g, 'p5s-' || g, 960 + g, 0 from generate_series(1, 9) g;

create function pg_temp.evidence(p_acc uuid) returns void language sql as $f$
  insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public,
      public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.id = p_acc;
$f$;
create function pg_temp.acc(p_name text) returns uuid language sql as $f$ select id from public.user_network_accounts where account_username = p_name $f$;
create function pg_temp.req(p_name text) returns uuid language sql as $f$
  insert into public.network_account_verification_requests (user_network_account_id, user_id, code_hash, expires_at)
  select a.id, a.user_id, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), now() + interval '1 day' from public.user_network_accounts a where a.account_username = p_name
  returning id $f$;
create function pg_temp.pair(p_name text) returns text language sql as $f$
  select a.status::text || '/' || r.status::text from public.user_network_accounts a
    join public.network_account_verification_requests r on r.user_network_account_id = a.id where a.account_username = p_name $f$;

grant execute on function pg_temp.acc(text), pg_temp.req(text), pg_temp.pair(text), pg_temp.evidence(uuid) to public;

-- six accounts of one worker on six networks, each with one open verification request
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000601","role":"authenticated"}';
select public.submit_network_account(('00000000-0000-0000-0000-0000000006' || lpad(g::text, 2, '0'))::uuid, 's' || g, null, true, true) from generate_series(1, 6) g;
reset role;
select pg_temp.req('s' || g) from generate_series(1, 6) g;

select is(pg_temp.pair('s1'), 'pending/pending', 'start state: account pending, request pending');

-- ---- 1. pending -> manual_review --------------------------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select lives_ok($$select public.admin_set_network_account_status(pg_temp.acc('s1'), 'manual_review', 'needs a human look')$$, '1. admin moves pending -> manual_review');
reset role;
select is(pg_temp.pair('s1'), 'manual_review/manual_review', '1. account AND request are manual_review');
select is((select reviewed_by is null and reviewed_at is null and review_note is null from public.network_account_verification_requests where user_network_account_id = pg_temp.acc('s1')), true, '1. moving to manual_review is not a decision: no reviewer / time / note yet');
select is((select count(*) from public.network_account_verification_requests where status = 'manual_review' and user_network_account_id = pg_temp.acc('s1')), 1::bigint, '1. the request is findable as manual_review (Phase 15 queue)');
select is((select action || '/' || actor_type || '/' || previous_status::text || '>' || new_status::text from public.network_account_events where user_network_account_id = pg_temp.acc('s1') and new_status = 'manual_review'), 'status_changed/admin/pending>manual_review', '1. history: status_changed by an admin, pending > manual_review');

-- ---- 2. manual_review -> verified (needs evidence) --------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select throws_ok($$select public.admin_set_network_account_status(pg_temp.acc('s1'), 'verified')$$, '23514', 'verification_evidence_required', '2. verification without trusted evidence is refused');
reset role;
select is(pg_temp.pair('s1'), 'manual_review/manual_review', '2. a refused change leaves BOTH rows unchanged (atomic)');
select pg_temp.evidence(pg_temp.acc('s1'));
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select lives_ok($$select public.admin_set_network_account_status(pg_temp.acc('s1'), 'verified', 'checked')$$, '2. admin verifies with evidence');
reset role;
select is(pg_temp.pair('s1'), 'verified/verified', '2. account AND request are verified');
select is((select reviewed_by = '00000000-0000-0000-0000-000000000602'::uuid and reviewed_at is not null and verified_by_method = 'manual' and review_note = 'checked' from public.network_account_verification_requests where user_network_account_id = pg_temp.acc('s1')), true, '2. reviewer, time, method=manual and note recorded on the request');

-- ---- 3. manual_review -> rejected -------------------------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select public.admin_set_network_account_status(pg_temp.acc('s2'), 'manual_review');
select lives_ok($$select public.admin_set_network_account_status(pg_temp.acc('s2'), 'rejected', 'not the owner')$$, '3. admin rejects from manual_review');
reset role;
select is(pg_temp.pair('s2'), 'rejected/rejected', '3. account AND request are rejected');
select is((select reviewed_by = '00000000-0000-0000-0000-000000000602'::uuid and reviewed_at is not null and review_note = 'not the owner' from public.network_account_verification_requests where user_network_account_id = pg_temp.acc('s2')), true, '3. reviewer, time and note recorded');
select is((select count(*) from public.network_account_verification_requests where user_network_account_id = pg_temp.acc('s2') and status in ('pending', 'manual_review')), 0::bigint, '3. no open request is left behind (slot of the request released)');

-- ---- 4. pending -> verified ---------------------------------------------------------------------------------------------
select pg_temp.evidence(pg_temp.acc('s3'));
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select lives_ok($$select public.admin_set_network_account_status(pg_temp.acc('s3'), 'verified')$$, '4. admin verifies straight from pending (evidence present)');
reset role;
select is(pg_temp.pair('s3'), 'verified/verified', '4. account AND request are verified');

-- ---- 5. pending -> rejected -------------------------------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select lives_ok($$select public.admin_set_network_account_status(pg_temp.acc('s4'), 'rejected', 'fake profile')$$, '5. admin rejects straight from pending');
reset role;
select is(pg_temp.pair('s4'), 'rejected/rejected', '5. account AND request are rejected');

-- ---- 6. worker unlinks a manual-review account ----------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select public.admin_set_network_account_status(pg_temp.acc('s5'), 'manual_review');
reset role;
select is(pg_temp.pair('s5'), 'manual_review/manual_review', '6. precondition: s5 is in manual review');
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000601","role":"authenticated"}';
select lives_ok($$select public.unlink_network_account(pg_temp.acc('s5'))$$, '6. the worker unlinks the manual-review account');
reset role;
select is(pg_temp.pair('s5'), 'unlinked/cancelled', '6. account unlinked AND request cancelled');
select is((select count(*) from public.network_account_verification_requests where user_network_account_id = pg_temp.acc('s5') and status in ('pending', 'manual_review')), 0::bigint, '6. no open request remains');

-- ---- 7. the Phase 02 manual review function works on a request the admin moved to manual_review ---------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select public.admin_set_network_account_status(pg_temp.acc('s6'), 'manual_review');
reset role;
select pg_temp.evidence(pg_temp.acc('s6'));
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select lives_ok($$select public.admin_review_verification((select id from public.network_account_verification_requests where user_network_account_id = pg_temp.acc('s6')), true, 'ok')$$, '7. Phase 02 admin_review_verification accepts the request (it is really in manual_review)');
reset role;
select is(pg_temp.pair('s6'), 'verified/verified', '7. result: verified/verified');

-- ---- 8. admin read path -------------------------------------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000602","role":"authenticated"}';
select is((select review_note from public.admin_list_network_account_verifications(pg_temp.acc('s2'))), 'not the owner', '8. admin RPC returns review_note');
select is((select reviewed_by from public.admin_list_network_account_verifications(pg_temp.acc('s2'))), '00000000-0000-0000-0000-000000000602'::uuid, '8. admin RPC returns the reviewer');
select is((select count(*) > 0 from public.admin_list_network_account_events(pg_temp.acc('s2')) where actor_id = '00000000-0000-0000-0000-000000000602'), true, '8. admin RPC returns actor_id in the history');
reset role;
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000601","role":"authenticated"}';
select throws_ok($$select * from public.admin_list_network_account_verifications()$$, '42501', null, '8. a worker cannot call the admin verification list');
select throws_ok($$select * from public.admin_list_network_account_events(gen_random_uuid())$$, '42501', null, '8. a worker cannot call the admin history list');
reset role;
set local role anon;
select throws_ok($$select * from public.admin_list_network_account_verifications()$$, '42501', null, '8. anon cannot call the admin verification list');
reset role;

-- ---- 9. real privileges (catalog functions, not behaviour) ------------------------------------------------------
select is(has_table_privilege('authenticated', 'public.network_account_verification_requests', 'select'), false, '9. authenticated has no TABLE-level select on verification requests');
select is(has_column_privilege('authenticated', 'public.network_account_verification_requests', 'review_note', 'select'), false, '9. authenticated cannot select review_note');
select is(has_column_privilege('authenticated', 'public.network_account_verification_requests', 'reviewed_by', 'select'), false, '9. authenticated cannot select reviewed_by');
select is(has_column_privilege('authenticated', 'public.network_account_verification_requests', 'code_hash', 'select'), false, '9. authenticated cannot select code_hash');
select is(has_column_privilege('authenticated', 'public.network_account_verification_requests', 'status', 'select'), true, '9. authenticated keeps the safe column status');
select is(has_column_privilege('authenticated', 'public.network_account_events', 'actor_id', 'select'), false, '9. authenticated cannot select actor_id');
select is(has_table_privilege('authenticated', 'public.network_account_events', 'select'), false, '9. authenticated has no TABLE-level select on events');
select is(has_column_privilege('authenticated', 'public.network_account_events', 'new_status', 'select'), true, '9. authenticated keeps the safe history columns');
select is(has_table_privilege('anon', 'public.network_account_events', 'select') or has_table_privilege('anon', 'public.network_account_verification_requests', 'select'), false, '9. anon has no select on either table');

select * from finish();
rollback;
