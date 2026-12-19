-- Phase 11.3: profile avatar storage-path constraints and least-privilege grants.
begin;
select plan(9);

insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'avatar-alice@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'avatar-bob@example.test');

select lives_ok($$update public.profiles set avatar_url = null where id='11111111-1111-4111-8111-111111111111'$$,
  'avatar may be unset');
select lives_ok($$update public.profiles set avatar_url = '11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png' where id='11111111-1111-4111-8111-111111111111'$$,
  'owner-scoped PNG object path is accepted');

select throws_ok($$update public.profiles set avatar_url = 'https://example.com/avatar.png' where id='11111111-1111-4111-8111-111111111111'$$,
  '23514', null, 'public/external URLs are rejected');
select throws_ok($$update public.profiles set avatar_url = '22222222-2222-4222-8222-222222222222/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png' where id='11111111-1111-4111-8111-111111111111'$$,
  '23514', null, 'avatar paths for another account are rejected by the profile row constraint');

select ok(has_column_privilege('authenticated','public.profiles','avatar_url','UPDATE'),
  'existing owner profile update grant remains available for the server action');
select ok(not has_table_privilege('anon','public.profiles','SELECT'),
  'anonymous profile access remains unavailable');
select ok(not has_table_privilege('authenticated','public.profiles','DELETE'),
  'authenticated users still cannot delete profiles');
select ok(not exists (
  select 1 from pg_constraint
  where conrelid='public.user_preferences'::regclass and conname='profiles_avatar_url_object_path'
), 'avatar constraint is attached only to profiles');
select ok((select relrowsecurity from pg_class where oid='public.profiles'::regclass),
  'profile RLS remains enabled');

select * from finish();
rollback;
