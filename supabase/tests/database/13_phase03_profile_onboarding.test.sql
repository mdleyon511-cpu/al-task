-- Phase 03 (additive): database rules the profile onboarding screens rely on.
-- Scratch-PostgreSQL / pgTAP test; it changes no Phase 02 object.
begin;
select plan(24);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test');

-- signup trigger (frontend must NOT create these rows) -------------------------
select is((select count(*) from public.profiles where id = '11111111-1111-1111-1111-111111111111'), 1::bigint, 'signup trigger creates exactly one profile');
select is((select username from public.profiles where id = '11111111-1111-1111-1111-111111111111'), null, 'new profile starts with NULL username (onboarding fills it)');
select is((select preferred_language from public.profiles where id = '11111111-1111-1111-1111-111111111111'), 'en', 'new profile defaults preferred_language to en');
select is((select count(*) from public.user_roles where user_id = '11111111-1111-1111-1111-111111111111'), 2::bigint, 'worker and advertiser roles exist from signup');
select is((select count(*) from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'), 1::bigint, 'one wallet exists from signup');
select is((select count(*) from public.admin_user_roles where user_id = '11111111-1111-1111-1111-111111111111'), 0::bigint, 'signup grants no admin membership');
select ok(pg_get_functiondef('private.handle_new_user()'::regprocedure) !~* 'raw_user_meta_data|raw_app_meta_data',
  'signup trigger does not read user-controlled metadata');

-- owner flow ------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select lives_ok($$update public.profiles set username='Alice_01', country='Bangladesh', country_code='BD', city='Dhaka', gender='female',
  postcode='1207', primary_device='Laptop', hobby='Reading', date_of_birth='1995-04-02', occupation='Designer', preferred_language='bn'
  where id = '11111111-1111-1111-1111-111111111111'$$, 'owner can save every onboarding field');
select is((select count(*) from public.profiles where id = '11111111-1111-1111-1111-111111111111' and username = 'Alice_01' and country_code='BD'), 1::bigint, 'saved values are readable back');
select lives_ok($$update public.profiles set hobby = null, city = null where id = '11111111-1111-1111-1111-111111111111'$$, 'nullable fields can be cleared');
select is((select count(*) from public.profiles), 1::bigint, 'owner reads only their own profile');

-- forbidden columns and rows --------------------------------------------------
select throws_ok($$update public.profiles set account_status = 'suspended' where id = '11111111-1111-1111-1111-111111111111'$$, '42501', null, 'cannot change account_status');
select throws_ok($$update public.profiles set id = gen_random_uuid() where id = '11111111-1111-1111-1111-111111111111'$$, '42501', null, 'cannot change profile id');
select lives_ok($$update public.profiles set city = 'Hacked' where id = '22222222-2222-2222-2222-222222222222'$$, 'updating another user''s profile is a silent no-op under RLS');
select throws_ok($$insert into public.user_roles (user_id, role) values ('11111111-1111-1111-1111-111111111111', 'worker')$$, '42501', null, 'cannot write application roles');
select throws_ok($$insert into public.admin_user_roles (user_id, role_id) select '11111111-1111-1111-1111-111111111111', id from public.admin_roles where code='super_admin'$$, '42501', null, 'cannot grant self admin membership');
select throws_ok($$update public.wallets set available_balance = 5 where user_id = '11111111-1111-1111-1111-111111111111'$$, '42501', null, 'cannot change wallet balances');

-- constraints the form validation mirrors -------------------------------------
select throws_ok($$update public.profiles set username = 'ab' where id = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'username shorter than 3 rejected');
select throws_ok($$update public.profiles set country_code = 'bd' where id = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'lowercase country code rejected');
select throws_ok($$update public.profiles set date_of_birth = current_date + 1 where id = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'future date of birth rejected');
select throws_ok($$update public.profiles set preferred_language = 'EN!' where id = '11111111-1111-1111-1111-111111111111'$$, '23514', null, 'malformed language rejected');

-- case-insensitive unique username (Bob tries Alice's name) -------------------
set local "request.jwt.claims" to '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select throws_ok($$update public.profiles set username = 'ALICE_01' where id = '22222222-2222-2222-2222-222222222222'$$, '23505', null, 'usernames are unique case-insensitively');
reset role;
select is((select username from public.profiles where id='22222222-2222-2222-2222-222222222222'), null, 'failed update left Bob''s username unchanged');
select is((select city from public.profiles where id='22222222-2222-2222-2222-222222222222'), null, 'Alice''s attempt left Bob''s city unchanged');

select * from finish();
rollback;
