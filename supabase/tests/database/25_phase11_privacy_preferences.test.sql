-- Phase 11.5: privacy preference defaults, owner boundaries and SECURITY INVOKER save RPC.
begin;
select plan(21);

insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'privacy-alice@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'privacy-bob@example.test');

select is((select count(*) from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  1::bigint, 'signup creates one privacy preferences row');
select is((select profile_visibility from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  'private', 'profile visibility defaults to private');
select is((select show_country_city from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  false, 'country and city sharing defaults off');
select is((select show_occupation from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  false, 'occupation sharing defaults off');
select is((select show_hobby from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  false, 'hobby sharing defaults off');
select is((select show_primary_device from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  false, 'primary device sharing defaults off');

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select is((select count(*) from public.user_preferences), 1::bigint, 'user can only read their own preferences');
select lives_ok($$select public.save_my_privacy_preferences('members', true, false, true, false)$$,
  'owner can save privacy choices through the RPC');
select is((select profile_visibility from public.user_preferences), 'members', 'owner saves member visibility preference');
select is((select show_country_city from public.user_preferences), true, 'owner saves country and city choice');
select is((select show_occupation from public.user_preferences), false, 'owner saves occupation choice');
select is((select show_hobby from public.user_preferences), true, 'owner saves hobby choice');
select is((select show_primary_device from public.user_preferences), false, 'owner saves primary device choice');
select throws_ok($$select public.save_my_privacy_preferences('public', true, false, false, false)$$,
  '23514', null, 'unsupported visibility value is rejected');
select throws_ok($$select public.save_my_privacy_preferences('private', null, false, false, false)$$,
  '23514', null, 'null sharing boolean is rejected');
select lives_ok($$update public.user_preferences set show_hobby=true where user_id='22222222-2222-4222-8222-222222222222'$$,
  'cross-account update is filtered by owner RLS');
reset role;

select is((select show_hobby from public.user_preferences where user_id='22222222-2222-4222-8222-222222222222'),
  false, 'another account privacy choice remains unchanged');
select ok(not has_function_privilege('anon', 'public.save_my_privacy_preferences(text,boolean,boolean,boolean,boolean)', 'EXECUTE'),
  'anonymous users cannot execute the privacy RPC');
select ok(has_function_privilege('authenticated', 'public.save_my_privacy_preferences(text,boolean,boolean,boolean,boolean)', 'EXECUTE'),
  'authenticated users can execute the privacy RPC');
select ok((select relrowsecurity from pg_class where oid='public.profiles'::regclass),
  'profile row level security remains enabled');
select ok(not has_table_privilege('anon', 'public.profiles', 'SELECT'),
  'anonymous users receive no profile table select grant');

select * from finish();
rollback;
