-- One live account per worker per network (pending / manual_review / verified reserve the slot;
-- rejected / unlinked release it). Concurrency is verified at constraint level only: see tests/manual/.
begin;
select plan(27);

-- Test helper (session-local): records QUALIFYING trusted evidence for a user's open account, the
-- way the trusted server / an Admin does through record_network_account_evidence(). Verification
-- now requires it (see tests/database/10_verification_evidence.test.sql).
create function pg_temp.add_evidence(p_user uuid, p_network uuid) returns void language sql as $f$
  insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present,
      profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select a.id, a.user_id, 'automatic', true, true, 99, a.normalized_identifier, false, 0
    from public.user_network_accounts a
   where a.user_id = p_user and a.network_id = p_network and a.status in ('pending', 'manual_review');
$f$;


insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000201', 'a@example.test'), ('00000000-0000-0000-0000-000000000202', 'b@example.test'), ('00000000-0000-0000-0000-000000000203', 'c@example.test');
insert into public.networks (id, name, slug, sort_order) values
  ('00000000-0000-0000-0000-0000000000a1', 'ZZ One', 'zz-one', 901), ('00000000-0000-0000-0000-0000000000a2', 'ZZ Two', 'zz-two', 902);

-- Status model: pending / manual_review / verified RESERVE the slot; rejected / unlinked RELEASE it.
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'alice_one', null, true, true)$$, 'a worker can add one account to one network');
reset role;
select is((select status::text from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000201' and network_id = '00000000-0000-0000-0000-0000000000a1'), 'pending', 'a new account starts pending');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'alice_two', null, true, true)$$, '23505', 'network_slot_already_used', 'the same worker cannot add a second account to that network (pending reserves the slot)');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a2', 'alice_two_net', null, true, true)$$, 'the same worker can add an account to a different network');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'alice_one', null, true, true)$$, '23505', 'network_account_already_linked', 'another worker cannot claim an already-linked external account');
reset role;
update public.user_network_accounts set status = 'manual_review' where user_id = '00000000-0000-0000-0000-000000000201' and network_id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'alice_three', null, true, true)$$, '23505', 'network_slot_already_used', 'a manual_review account still reserves the slot');
reset role;
select pg_temp.add_evidence('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-0000000000a1');
update public.user_network_accounts set status = 'verified', verified_at = now() where user_id = '00000000-0000-0000-0000-000000000201' and network_id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'alice_four', null, true, true)$$, '23505', 'network_slot_already_used', 'a verified account reserves the slot');
reset role;
select throws_ok($$insert into public.user_network_accounts (user_id, network_id, account_username, normalized_identifier, status, declared_profile_photo, declared_profile_public) values ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-0000000000a1', 'x', 'direct_dup', 'pending', true, true)$$, '23505', null, 'a direct insert of a second live account is refused by the database itself');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.unlink_network_account((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000201' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'verified'))$$, 'the worker unlinks the verified account');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000201","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'alice_replacement', null, true, true)$$, 'an unlinked account allows a replacement');
reset role;
select is((select count(*) from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000201' and network_id = '00000000-0000-0000-0000-0000000000a1'), 2::bigint, 'history is kept: the unlinked row and the replacement both exist');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000202","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'alice_one', null, true, true)$$, 'an unlinked external account is released and can be linked by someone else');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'carol_one', null, true, true)$$, 'carol links an account');
reset role;
update public.user_network_accounts set status = 'rejected' where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000203","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'carol_replacement', null, true, true)$$, 'a rejected account allows a replacement');
reset role;
select throws_ok($$update public.user_network_accounts set status = 'verified', verified_at = now() where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'rejected'$$, '23001', null, 'rejected is a final status');
select throws_ok($$update public.user_network_accounts set user_id = '00000000-0000-0000-0000-000000000202' where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'pending'$$, '23001', null, 'account owner can never change');
-- Identity immutability: account_username / account_url / normalized_identifier never change after creation,
-- for ANY writer, so the displayed identity can never drift from the normalized (unique) identity.
-- Target: carol's pending replacement account (username 'carol_replacement', no URL).
select throws_ok($$update public.user_network_accounts set account_username = 'someone_else' where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'pending'$$, '23001', 'Network account owner, network, identifier, username and URL are immutable', 'account_username cannot be changed after creation');
select throws_ok($$update public.user_network_accounts set account_url = 'https://zz.example/someone_else' where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'pending'$$, '23001', 'Network account owner, network, identifier, username and URL are immutable', 'account_url cannot be added later (NULL -> value is a change too)');
select throws_ok($$update public.user_network_accounts set account_username = null, account_url = 'https://zz.example/carol_replacement' where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'pending'$$, '23001', 'Network account owner, network, identifier, username and URL are immutable', 'username cannot be swapped for a URL (value -> NULL is a change too)');
select throws_ok($$update public.user_network_accounts set normalized_identifier = 'someone_else' where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'pending'$$, '23001', 'Network account owner, network, identifier, username and URL are immutable', 'normalized_identifier cannot be changed');
set local role service_role;
select throws_ok($$update public.user_network_accounts set account_username = 'someone_else' where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'pending'$$, '42501', null, 'service_role has no UPDATE privilege on user_network_accounts (the immutability trigger still guards the table owner above)');
reset role;
-- The verification / unlink workflow only touches status and timestamps, which stay writable.
select lives_ok($$update public.user_network_accounts set status = 'manual_review' where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'pending'$$, 'workflow: pending -> manual_review still works');
select pg_temp.add_evidence('00000000-0000-0000-0000-000000000203', '00000000-0000-0000-0000-0000000000a1');
select lives_ok($$update public.user_network_accounts set status = 'verified', verified_at = now() where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'manual_review'$$, 'workflow: manual_review -> verified (verified_at) still works');
select lives_ok($$update public.user_network_accounts set status = 'unlinked', unlinked_at = now() where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'verified'$$, 'workflow: verified -> unlinked (unlinked_at) still works');
select is((select account_username || '|' || normalized_identifier from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000203' and network_id = '00000000-0000-0000-0000-0000000000a1' and status = 'unlinked'), 'carol_replacement|carol_replacement', 'identity is unchanged after the whole lifecycle');
select ok((select i.indisunique and i.indpred is not null from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname = 'una_one_live_per_user_network'),
  'duplicate protection is a partial UNIQUE index, which PostgreSQL enforces across concurrent sessions (constraint check, NOT a multi-session test)');
select ok((select count(*) = 0 from (select user_id, network_id from public.user_network_accounts where status in ('pending','manual_review','verified') group by 1, 2 having count(*) > 1) d),
  'invariant: no worker holds two live accounts on one network');

select * from finish();
rollback;
