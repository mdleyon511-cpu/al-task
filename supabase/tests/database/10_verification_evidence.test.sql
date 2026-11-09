-- Network account verification requirements (photo, public profile, >= networks.min_public_posts
-- public posts, identity match) are EVIDENCE-based: workers declare, only trusted logic or an Admin proves.
-- Single-session tests (see tests/manual/ for what needs two sessions).
begin;
select plan(39);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000301', 'w1@example.test'),
  ('00000000-0000-0000-0000-000000000302', 'w2@example.test'),
  ('00000000-0000-0000-0000-000000000303', 'w3@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000304', 'mod@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select 'aaaaaaaa-0000-0000-0000-000000000304', id from public.admin_roles where code = 'moderator';
-- b1 = default rule (3 posts); b2 = network-specific exception (0 posts, like Discord/Telegram/MAX/Spotify in the seed)
insert into public.networks (id, name, slug, sort_order, min_public_posts) values
  ('00000000-0000-0000-0000-0000000000b1', 'ZZ Posts', 'zz-posts', 911, 3),
  ('00000000-0000-0000-0000-0000000000b2', 'ZZ NoPosts', 'zz-noposts', 912, 0);

-- ---- seed rule ----------------------------------------------------------------------------------------------
select is((select string_agg(slug, ',' order by slug) from public.networks where min_public_posts = 0 and sort_order <= 20),
  'discord,max,spotify,telegram', 'seed: exactly Discord, Telegram, MAX and Spotify are exempt from the 3-post rule');
select is((select count(*) from public.networks where sort_order <= 20 and min_public_posts = 3), 16::bigint,
  'seed: the other 16 networks require 3 public posts');

-- ---- workers link accounts (declaration only) -------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000301","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000b1', 'worker_one', null, true, true)$$, 'worker 1 links an account (pending)');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000302","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000b1', 'worker_two', null, true, true)$$, 'worker 2 links an account (pending)');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000303","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000b2', 'worker_three', null, true, true)$$, 'worker 3 links an account on the no-posts network');
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000304","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000b1', 'mod_own', null, true, true)$$, 'the moderator links an account of their own');
reset role;

-- ---- workers have no way to supply evidence -------------------------------------------------------------------------
select ok(not has_table_privilege('authenticated', 'public.network_account_evidence', 'INSERT')
      and not has_table_privilege('authenticated', 'public.network_account_evidence', 'UPDATE')
      and not has_table_privilege('authenticated', 'public.network_account_evidence', 'DELETE'),
  'authenticated has no INSERT / UPDATE / DELETE on network_account_evidence');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000301","role":"authenticated"}';
select throws_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'), true, true, 50, 'worker_one')$$,
  '42501', null, 'a worker cannot record evidence for their own account (a worker-supplied post count is never accepted)');
select throws_ok($$insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts)
  select id, user_id, 'manual', true, true, 50, 'worker_one', true, 0 from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'$$,
  '42501', null, 'a worker cannot insert evidence rows directly');
reset role;

-- anon-like / non-service callers without admin rights
set local role service_role;
set local "request.jwt.claims" to '{"role":"authenticated"}';
select throws_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'), true, true, 50, 'worker_one')$$,
  '42501', 'not_authorised', 'a caller with no user and without the service_role claim is refused');
reset role;

-- ---- trusted server records evidence ------------------------------------------------------------------------------------
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select lives_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'), true, true, 2, 'https://zz.example/worker_one', 'ev/w1-a.png')$$,
  'the trusted server records evidence: only 2 public posts');
select lives_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000302'), true, true, 5, 'someone_else')$$,
  'evidence about a DIFFERENT identity is stored (as non-matching)');
select lives_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000302'), false, true, 5, 'worker_two')$$,
  'evidence with no profile photo is stored (as non-qualifying)');
select lives_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000302'), true, false, 5, 'worker_two')$$,
  'evidence with a private profile is stored (as non-qualifying)');
select throws_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'), true, true, -1, 'worker_one')$$,
  '23514', 'invalid_evidence', 'a negative post count is refused');
reset role;

select is((select count(*) from public.network_account_evidence where meets_requirements), 0::bigint,
  'none of the four incomplete observations qualifies (2 posts / wrong identity / no photo / private profile)');
select is((select identity_matches::text || '|' || required_public_posts::text from public.network_account_evidence where evidence_screenshot_path = 'ev/w1-a.png'),
  'true|3', 'identity match is derived (URL normalised to the username) and the required post count is copied from the network');
select is((select identity_matches::text from public.network_account_evidence where observed_identifier = 'someone_else'), 'false',
  'a different observed identity does not match the submitted account');
select is((select status::text from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'), 'pending',
  'recording evidence alone does not verify the account');

-- ---- verification is impossible without qualifying evidence (every writer) ------------------------------------------------
select throws_ok($$update public.user_network_accounts set status = 'verified', verified_at = now() where user_id = '00000000-0000-0000-0000-000000000301'$$,
  '23514', 'verification_evidence_required', 'the table owner cannot mark an account verified without qualifying evidence');
set local role service_role;
select throws_ok($$update public.user_network_accounts set status = 'verified', verified_at = now() where user_id = '00000000-0000-0000-0000-000000000301'$$,
  '42501', null, 'service_role has no direct UPDATE on user_network_accounts');
insert into public.network_account_verification_requests (user_network_account_id, user_id, code_hash, expires_at)
  select id, user_id, repeat('b', 64), now() + interval '1 day' from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301';
select throws_ok($$insert into public.network_account_verification_attempts (request_id, screenshot_path, result) values ((select id from public.network_account_verification_requests where user_id = '00000000-0000-0000-0000-000000000301'), 'p/w1-1.png', 'matched')$$,
  '23514', 'verification_evidence_required', 'a bio-code match alone cannot verify an account (the trigger needs qualifying evidence)');
reset role;

-- insufficient evidence + a third observation that qualifies
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select lives_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'), true, true, 3, 'worker_one')$$,
  'the server records new evidence with exactly 3 public posts');
reset role;
select is((select count(*) from public.network_account_evidence where meets_requirements and user_id = '00000000-0000-0000-0000-000000000301'), 1::bigint,
  'photo + public profile + 3 posts + matching identity qualifies (boundary: exactly the minimum)');
set local role service_role;
select lives_ok($$insert into public.network_account_verification_attempts (request_id, screenshot_path, result) values ((select id from public.network_account_verification_requests where user_id = '00000000-0000-0000-0000-000000000301'), 'p/w1-2.png', 'matched')$$,
  'with qualifying evidence a matched bio-code attempt verifies the account');
reset role;
select is((select status::text from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'), 'verified', 'the account is verified');
select is((select verified_by_method::text from public.network_account_verification_requests where id = (select id from public.network_account_verification_requests where user_id = '00000000-0000-0000-0000-000000000301')), 'automatic', 'the request records the automatic method');

-- ---- network-specific exception ---------------------------------------------------------------------------------------------
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select lives_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000303'), true, true, 0, 'worker_three')$$,
  'evidence with 0 posts is recorded on the exempt network');
reset role;
select is((select meets_requirements::text || '|' || required_public_posts::text from public.network_account_evidence where user_id = '00000000-0000-0000-0000-000000000303'), 'true|0',
  'on a network with min_public_posts = 0 the post count is not required (photo, public profile and identity still are)');

-- ---- derived fields cannot be forged ---------------------------------------------------------------------------------------------
select lives_ok($$insert into public.network_account_evidence (user_network_account_id, user_id, source, profile_photo_present, profile_is_public, public_post_count, observed_identifier, identity_matches, required_public_posts, recorded_by)
  select id, '00000000-0000-0000-0000-000000000302', 'manual', true, true, 1, 'forged_name', true, 0, 'aaaaaaaa-0000-0000-0000-000000000304' from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000302'$$,
  'a direct insert (table owner) that claims identity_matches = true and 0 required posts ...');
select is((select identity_matches::text || '|' || required_public_posts::text || '|' || user_id::text || '|' || meets_requirements::text from public.network_account_evidence where observed_identifier = 'forged_name'),
  'false|3|00000000-0000-0000-0000-000000000302|false', '... is overwritten by the trigger: identity false, required posts 3, owner from the account, not qualifying');

-- ---- evidence only while the account awaits verification; append-only ---------------------------------------------------------------
set local role service_role;
set local "request.jwt.claims" to '{"role":"service_role"}';
select throws_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = '00000000-0000-0000-0000-000000000301'), true, true, 9, 'worker_one')$$,
  '23514', 'network_account_not_awaiting_verification', 'no evidence can be added to an already verified account');
reset role;
select throws_ok($$update public.network_account_evidence set public_post_count = 99$$, null, null, 'evidence rows are append-only (UPDATE refused)');
select throws_ok($$delete from public.network_account_evidence$$, null, null, 'evidence rows are append-only (DELETE refused)');

-- changing the network rule later does not rewrite history
update public.networks set min_public_posts = 5 where id = '00000000-0000-0000-0000-0000000000b1';
select is((select required_public_posts from public.network_account_evidence where evidence_screenshot_path = 'ev/w1-a.png'), 3::smallint,
  'raising networks.min_public_posts later does not change stored evidence (each row snapshots the rule it was judged by)');
select throws_ok($$update public.networks set min_public_posts = 11 where id = '00000000-0000-0000-0000-0000000000b1'$$, '23514', null, 'min_public_posts is limited to 0..10');

-- ---- an Admin cannot judge their own account; RLS isolation ---------------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000304","role":"authenticated"}';
select throws_ok($$select public.record_network_account_evidence((select id from public.user_network_accounts where user_id = 'aaaaaaaa-0000-0000-0000-000000000304'), true, true, 9, 'mod_own')$$,
  '42501', 'cannot_review_own_request', 'an admin cannot record evidence for their own account');
select ok((select count(*) from public.network_account_evidence) >= 4, 'a moderator (verification.view) can read evidence');
set local "request.jwt.claims" to '{"sub":"00000000-0000-0000-0000-000000000302","role":"authenticated"}';
select is((select count(distinct user_id) from public.network_account_evidence), 1::bigint, 'a worker sees only their own evidence rows');
reset role;

select * from finish();
rollback;
