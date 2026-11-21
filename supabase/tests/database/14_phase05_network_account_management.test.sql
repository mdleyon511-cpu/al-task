-- Phase 05: history, ownership, status matrix, input checks, admin path, RLS roles.
begin;
select plan(57);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000501', 'w1@example.test'),   -- worker 1
  ('00000000-0000-0000-0000-000000000502', 'w2@example.test'),   -- worker 2
  ('00000000-0000-0000-0000-000000000503', 'adm@example.test'),  -- admin (moderator)
  ('00000000-0000-0000-0000-000000000504', 'adv@example.test');  -- advertiser-only
delete from public.user_roles where user_id = '00000000-0000-0000-0000-000000000504' and role = 'worker';
insert into public.admin_user_roles (user_id, role_id)
  select '00000000-0000-0000-0000-000000000503', id from public.admin_roles where code = 'moderator';
insert into public.networks (id, name, slug, sort_order, min_public_posts) values
  ('00000000-0000-0000-0000-0000000005a1', 'P5 One', 'p5-one', 951, 0), ('00000000-0000-0000-0000-0000000005a2', 'P5 Two', 'p5-two', 952, 0);

-- ---- helpers (session-local) ---------------------------------------------------------------------------------------
create function pg_temp.evidence(p_acc uuid) returns void language sql as $f$
  insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public,
      public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0 from public.user_network_accounts a where a.id = p_acc;
$f$;

-- ---- 1. submit creates history ----------------------------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000501","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', 'w1_one', 'https://example.com/w1_one', true, true)$$, 'worker links an account with a username and an https URL');
reset role;
select is((select count(*) from public.network_account_events e join public.user_network_accounts a on a.id = e.user_network_account_id where a.user_id = '00000000-0000-0000-0000-000000000501'), 1::bigint, 'one history row was written by the trigger');
select is((select action || '/' || actor_type || '/' || new_status::text from public.network_account_events where user_id = '00000000-0000-0000-0000-000000000501'), 'submitted/worker/pending', 'history says: submitted by the worker, pending');
select is((select actor_id from public.network_account_events where user_id = '00000000-0000-0000-0000-000000000501'), '00000000-0000-0000-0000-000000000501'::uuid, 'the actor is recorded (admin-side column)');

-- ---- 2. ownership / IDOR / RLS ---------------------------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000502","role":"authenticated"}';
select is((select count(*) from public.user_network_accounts), 0::bigint, 'another worker sees none of worker 1''s accounts');
select is((select count(*) from public.network_account_events), 0::bigint, 'another worker sees none of worker 1''s history');
select throws_ok($$select public.unlink_network_account((select id from public.user_network_accounts limit 1))$$, 'P0002', 'network_account_not_found', 'unlinking a non-visible id fails as not found');
reset role;
select is((select count(*) from public.user_network_accounts where status = 'pending' and user_id = '00000000-0000-0000-0000-000000000501'), 1::bigint, 'worker 1''s account is untouched');
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000502","role":"authenticated"}';
select throws_ok(format($$select public.unlink_network_account(%L)$$, (select id from public.user_network_accounts where false union all select 'dddddddd-0000-0000-0000-000000000001'::uuid)), 'P0002', 'network_account_not_found', 'a made-up id also fails as not found');
reset role;
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000501","role":"authenticated"}';
select throws_ok($$update public.user_network_accounts set status = 'verified', verified_at = now()$$, '42501', null, 'a worker cannot update an account (no UPDATE privilege)');
select throws_ok($$delete from public.user_network_accounts$$, '42501', null, 'a worker cannot delete an account');
select throws_ok($$insert into public.network_account_events (user_network_account_id, user_id, network_id, action, new_status, actor_type) values (gen_random_uuid(), '00000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-0000000005a1', 'submitted', 'pending', 'worker')$$, '42501', null, 'a worker cannot forge a history row');
select throws_ok($$select actor_id from public.network_account_events$$, '42501', null, 'a worker cannot read the actor_id column');
select lives_ok($$select id, action, previous_status, new_status, created_at from public.network_account_events$$, 'a worker can read the safe history columns');
select throws_ok($$select review_note from public.network_account_verification_requests$$, '42501', null, 'a worker cannot read admin review notes');
select throws_ok($$select reviewed_by from public.network_account_verification_requests$$, '42501', null, 'a worker cannot read the reviewing admin');
select throws_ok($$select code_hash from public.network_account_verification_requests$$, '42501', null, 'a worker cannot read the code hash');
select throws_ok($$select public.admin_set_network_account_status((select id from public.user_network_accounts limit 1), 'verified')$$, '42501', null, 'a worker cannot call the admin status function');
reset role;
-- anon
set local role anon;
select throws_ok($$select * from public.user_network_accounts$$, '42501', null, 'anon cannot read accounts');
select throws_ok($$select * from public.network_account_events$$, '42501', null, 'anon cannot read history');
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a2', 'anon_x', null, true, true)$$, '42501', null, 'anon cannot submit');
reset role;
-- advertiser-only user (no worker role) and admin
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000504","role":"authenticated"}';
select is((select count(*) from public.user_network_accounts), 0::bigint, 'an advertiser sees no foreign accounts');
reset role;
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000503","role":"authenticated"}';
select is((select count(*) from public.user_network_accounts), 1::bigint, 'an admin with verification.view can read accounts');
select is((select count(*) from public.network_account_events), 1::bigint, 'an admin can read the history');
reset role;

-- ---- 3. one slot per network (every status) + replacement --------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000501","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', 'w1_other', null, true, true)$$, '23505', 'network_slot_already_used', 'pending blocks a second account');
reset role;
-- admin moves it to manual_review
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000503","role":"authenticated"}';
select lives_ok($$select public.admin_set_network_account_status((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000501'), 'manual_review')$$, 'admin moves pending -> manual_review');
reset role;
select is((select action || '/' || actor_type from public.network_account_events where new_status = 'manual_review'), 'status_changed/admin', 'history records the admin actor type');
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000501","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', 'w1_other', null, true, true)$$, '23505', 'network_slot_already_used', 'manual_review blocks a second account');
reset role;
-- verified needs evidence even for an admin
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000503","role":"authenticated"}';
select throws_ok($$select public.admin_set_network_account_status((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000501'), 'verified')$$, '23514', 'verification_evidence_required', 'admin cannot verify without trusted evidence');
reset role;
select pg_temp.evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000501'));
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000503","role":"authenticated"}';
select lives_ok($$select public.admin_set_network_account_status((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000501'), 'verified')$$, 'admin verifies once evidence exists');
reset role;
select is((select count(*) from public.admin_activity_logs where action = 'set_network_account_status'), 2::bigint, 'each admin status change is in the admin log');
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000501","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', 'w1_other', null, true, true)$$, '23505', 'network_slot_already_used', 'verified blocks a second account');
select is((select count(*) from public.admin_activity_logs), 0::bigint, 'a worker sees no rows of the admin audit log (RLS)');
select lives_ok($$select public.unlink_network_account((select id from public.user_network_accounts where status = 'verified'))$$, 'worker unlinks the verified account');
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', 'w1_new', null, true, true)$$, 'unlinked releases the slot (replacement accepted)');
reset role;
select is((select actor_type || '/' || action from public.network_account_events where new_status = 'unlinked'), 'worker/unlinked', 'unlink recorded as a worker action');
select is((select count(*) from public.network_account_events where replaces_account_id is not null), 1::bigint, 'the replacement submission records which account it replaces');
select is((select count(*) from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000501' and network_id = '00000000-0000-0000-0000-0000000005a1'), 2::bigint, 'history kept: both rows exist');

-- admin: reject needs reason, not own account, not unlink
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000503","role":"authenticated"}';
select throws_ok($$select public.admin_set_network_account_status((select id from public.user_network_accounts where status = 'pending'), 'rejected')$$, '23514', 'rejection_reason_required', 'rejecting needs a reason');
select throws_ok($$select public.admin_set_network_account_status((select id from public.user_network_accounts where status = 'pending'), 'unlinked')$$, '23514', 'admin_cannot_unlink', 'admin cannot unlink for the worker');
select lives_ok($$select public.admin_set_network_account_status((select id from public.user_network_accounts where status = 'pending'), 'rejected', 'internal: fake profile')$$, 'admin rejects with a reason');
reset role;
select is((select count(*) from public.network_account_events where action = 'rejected'), 1::bigint, 'rejection recorded');
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000501","role":"authenticated"}';
select throws_ok($$select public.unlink_network_account((select id from public.user_network_accounts where status = 'rejected'))$$, '23514', 'network_account_not_active', 'a rejected account is already released (clear error)');
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', 'w1_third', null, true, true)$$, 'rejected releases the slot');
reset role;

-- ---- 4. status transition matrix (guard trigger; every writer) -----------------------------------------------------
create function pg_temp.try_move(p_from text, p_to text) returns text language plpgsql as $f$
declare v_acc uuid; v_res text; v_net uuid := gen_random_uuid();
begin
  insert into public.networks (id, name, slug, sort_order, min_public_posts) values (v_net, 'P5 ' || p_from || p_to, 'p5-' || replace(p_from || '-' || p_to, '_', '-'), 960, 0);
  insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, declared_profile_photo, declared_profile_public)
    values ('00000000-0000-0000-0000-000000000502', v_net, 'm_' || p_from || p_to, 'm_' || p_from || p_to, true, true) returning id into v_acc;
  if p_from <> 'pending' then
    if p_from = 'verified' then perform pg_temp.evidence(v_acc); end if;
    update public.user_network_accounts set status = p_from::public.network_account_status,
      verified_at = case when p_from = 'verified' then now() end, unlinked_at = case when p_from = 'unlinked' then now() end where id = v_acc;
  end if;
  if p_to = 'verified' and p_from in ('pending', 'manual_review') then perform pg_temp.evidence(v_acc); end if;
  begin
    update public.user_network_accounts set status = p_to::public.network_account_status,
      verified_at = case when p_to = 'verified' then now() end, unlinked_at = case when p_to = 'unlinked' then now() end where id = v_acc;
    v_res := 'ok';
  exception when others then v_res := 'denied';
  end;
  return v_res;
exception when others then return 'setup-error:' || sqlerrm;
end $f$;
-- Evidence rows are append-only, so each probe uses its own account inside a savepoint-less batch; the
-- results are compared with the allowed-transition table of docs/phase-05-plan.md.
select is(pg_temp.try_move('pending', 'manual_review'), 'ok', 'pending -> manual_review allowed');
select is(pg_temp.try_move('pending', 'verified'), 'ok', 'pending -> verified allowed (with evidence)');
select is(pg_temp.try_move('manual_review', 'verified'), 'ok', 'manual_review -> verified allowed (with evidence)');
select is(pg_temp.try_move('manual_review', 'pending'), 'denied', 'manual_review -> pending denied (forward-only flow)');
select is(pg_temp.try_move('manual_review', 'rejected'), 'ok', 'manual_review -> rejected allowed');
select is(pg_temp.try_move('verified', 'pending'), 'denied', 'verified -> pending denied');
select is(pg_temp.try_move('verified', 'manual_review'), 'denied', 'verified -> manual_review denied');
select is(pg_temp.try_move('verified', 'rejected'), 'denied', 'verified -> rejected denied');
select is(pg_temp.try_move('rejected', 'verified'), 'denied', 'rejected -> verified denied');
select is(pg_temp.try_move('unlinked', 'pending'), 'denied', 'unlinked -> pending denied');

-- ---- 5. input checks ---------------------------------------------------------------------------------------------------
set local role authenticated; set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000502","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', 'ok_user', 'javascript:alert(1)', true, true)$$, '23514', null, 'a javascript: URL is refused by the database');
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', 'ok_user', 'ftp://example.com/x', true, true)$$, '23514', null, 'a non-http URL is refused by the database');
select throws_ok(format($$select public.submit_network_account('00000000-0000-0000-0000-0000000005a1', %L, null, true, true)$$, repeat('a', 101)), '23514', null, 'a username over 100 characters is refused by the database');
reset role;

select * from finish();
rollback;
