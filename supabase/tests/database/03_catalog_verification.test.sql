-- Network catalogue visibility, derived service counts, verification rules.
begin;
select plan(21);

select is((select count(*) from public.networks), 20::bigint, 'seed: 20 networks present (requires seed.sql)');
select is((select string_agg(name, '|' order by sort_order) from public.networks),
  'Instagram|YouTube|Threads|X (Twitter)|LinkedIn|GitHub|TikTok|Telegram|Reddit|SoundCloud|Discord|Quora|Spotify|Facebook|Snapchat|Pinterest|Likee|VK|Bluesky|MAX',
  'seed: networks are in the approved order');
select is((select count(*) from public.services), 0::bigint, 'seed: no services or prices are invented');
select is((select count(*) from public.payment_methods where deposit_address is not null), 0::bigint, 'no payment address is seeded');

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'mod@example.test');
insert into public.admin_user_roles (user_id, role_id)
  select 'aaaaaaaa-0000-0000-0000-000000000004', id from public.admin_roles where code = 'moderator';

insert into public.networks (id, name, slug, sort_order, is_enabled) values
  ('00000000-0000-0000-0000-0000000000a1', 'ZZ On',  'zz-on',  901, true),
  ('00000000-0000-0000-0000-0000000000a2', 'ZZ Off', 'zz-off', 902, false);
insert into public.services (id, network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'S on',  's-on',  'cat', 10, 7, 3),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1', 'S off', 's-off', 'cat', 10, 7, 3),
  ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000a2', 'S net off', 's-net-off', 'cat', 10, 7, 3);
update public.services set is_enabled = false where id = '00000000-0000-0000-0000-0000000000b2';
insert into public.service_instruction_templates (service_id, title, instructions, is_active) values
  ('00000000-0000-0000-0000-0000000000b1', 'T', 'Do the thing', true);

select throws_ok($$insert into public.services (network_id, service_name, service_slug, service_category, advertiser_price_per_1000, worker_reward_per_1000, platform_commission_per_1000)
  values ('00000000-0000-0000-0000-0000000000a1','bad','bad','c', 10, 7, 2)$$, '23514', null,
  'price must split exactly into worker reward + commission');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is((select count(*) from public.networks where slug like 'zz-%'), 1::bigint, 'users see only enabled networks');
select is((select count(*) from public.services), 1::bigint, 'users see only enabled services of enabled networks');
select is((select count(*) from public.service_instruction_templates), 1::bigint, 'users see active templates of visible services');
select is((select active_service_count from public.network_catalog where slug = 'zz-on'), 1::bigint, 'service count is derived from enabled services');
select throws_ok($$insert into public.networks (name, slug) values ('Evil','evil')$$, '42501', null, 'users cannot create networks');
select lives_ok($$update public.services set advertiser_price_per_1000 = 1, worker_reward_per_1000 = 1, platform_commission_per_1000 = 0$$, 'a user price update is a silent RLS no-op');
reset role;
select is((select advertiser_price_per_1000 from public.services where id = '00000000-0000-0000-0000-0000000000b1'), 10::numeric(12,4), 'service price unchanged by user');

-- Verification --------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', null, 'https://zz.example/@Cool_User/', true, true)$$,
  'alice links a network account by URL');
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', null, 'https://zz.example/@Cool_User/', false, true)$$,
  '23514', null, 'account conditions must be confirmed');
reset role;
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select throws_ok($$select public.submit_network_account('00000000-0000-0000-0000-0000000000a1', 'cool_user', null, true, true)$$,
  '23505', null, 'bob cannot link the same account (URL vs username normalised)');
select is((select count(*) from public.user_network_accounts), 0::bigint, 'bob cannot see alice''s linked account');
reset role;

-- three automatic attempts, then manual review
insert into public.network_account_verification_requests (id, user_network_account_id, user_id, code_hash, expires_at)
  select '00000000-0000-0000-0000-0000000000c1', id, user_id, repeat('a', 64), now() + interval '1 day' from public.user_network_accounts limit 1;
insert into public.network_account_verification_attempts (request_id, user_id, attempt_number, screenshot_path, result)
  select '00000000-0000-0000-0000-0000000000c1', '11111111-1111-1111-1111-111111111111', 1, 'p/' || g, 'not_matched' from generate_series(1,3) g;
select is((select status::text from public.network_account_verification_requests where id = '00000000-0000-0000-0000-0000000000c1'),
  'manual_review', 'after 3 failed automatic attempts the request goes to manual review');
select throws_ok($$insert into public.network_account_verification_attempts (request_id, user_id, attempt_number, screenshot_path, result)
  values ('00000000-0000-0000-0000-0000000000c1','11111111-1111-1111-1111-111111111111',1,'p/4','matched')$$, '23514', null,
  'a 4th automatic attempt is refused');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"aaaaaaaa-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select public.admin_review_verification('00000000-0000-0000-0000-0000000000c1', true, 'no evidence')$$, '23514', 'verification_evidence_required',
  'approval is refused while no qualifying evidence exists');
select lives_ok($$select public.record_network_account_evidence((select user_network_account_id from public.network_account_verification_requests where id = '00000000-0000-0000-0000-0000000000c1'), true, true, 3, 'cool_user', 'ev/c1.png')$$,
  'the moderator records qualifying evidence (photo, public, 3 posts, matching identity)');
select lives_ok($$select public.admin_review_verification('00000000-0000-0000-0000-0000000000c1', true, 'looks fine')$$, 'moderator completes manual review');
reset role;

select * from finish();
rollback;
