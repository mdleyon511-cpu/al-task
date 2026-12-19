-- Phase 11.2: user settings, RLS and atomic save RPC.
begin;
select plan(20);

insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'settings-alice@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'settings-bob@example.test');

select is(
  (select count(*) from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  1::bigint, 'signup creates one default preferences row'
);
select is(
  (select time_zone from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  'UTC', 'new preferences default to UTC'
);
select is(
  (select default_panel from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  'worker', 'new preferences default to Worker'
);
select is(
  (select reduced_motion from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  false, 'reduced motion defaults off'
);

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';

select is((select count(*) from public.user_preferences), 1::bigint, 'user can only read their own preferences');
select lives_ok($$update public.user_preferences set time_zone='Asia/Dhaka' where user_id='11111111-1111-4111-8111-111111111111'$$,
  'owner can update preference row');
select is((select time_zone from public.user_preferences), 'Asia/Dhaka', 'owner reads back updated time zone');
select lives_ok($$update public.user_preferences set time_zone='Asia/Dubai' where user_id='22222222-2222-4222-8222-222222222222'$$,
  'updating another owner row is blocked by RLS');
reset role;
select is((select time_zone from public.user_preferences where user_id='22222222-2222-4222-8222-222222222222'),
  'UTC', 'another user preference remains unchanged');
set local role authenticated;
set local "request.jwt.claims" to '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';
select throws_ok($insert into public.user_preferences(user_id) values ('22222222-2222-4222-8222-222222222222')$,
  '42501', null, 'user cannot insert preferences for another account');

select lives_ok($$select public.save_my_settings('bn','Asia/Dhaka','advertiser',true)$$,
  'owner can save all settings through the RPC');
select is((select preferred_language from public.profiles where id='11111111-1111-4111-8111-111111111111'),
  'bn', 'RPC stores preferred language on profile');
select is((select time_zone from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  'Asia/Dhaka', 'RPC saves time zone');
select is((select default_panel from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  'advertiser', 'RPC saves default panel');
select is((select reduced_motion from public.user_preferences where user_id='11111111-1111-4111-8111-111111111111'),
  true, 'RPC saves reduced-motion choice');
select throws_ok($$select public.save_my_settings('fr','UTC','worker',false)$$,
  '23514', null, 'unsupported language is rejected');
select throws_ok($$select public.save_my_settings('bn','Mars/Olympus','worker',false)$$,
  '23514', null, 'unsupported time zone is rejected');
select throws_ok($select public.save_my_settings('bn','UTC','admin',false)$,
  '23514', null, 'invalid default panel is rejected');
select throws_ok($select public.save_my_settings('bn',null,'worker',false)$,
  '23514', null, 'null time zone is rejected');

reset role;
select ok(not has_function_privilege('anon', 'public.save_my_settings(text,text,text,boolean)', 'EXECUTE'),
  'anonymous users cannot execute the settings RPC');

select * from finish();
rollback;
