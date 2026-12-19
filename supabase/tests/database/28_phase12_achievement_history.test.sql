-- Phase 12.3: owner-scoped earned/revoked achievement history and inactive definition visibility.
begin;
select plan(27);

select ok(to_regprocedure('public.get_my_achievement_history()') is not null,
  'worker achievement history RPC exists');
select is((select pronargs from pg_proc where oid='public.get_my_achievement_history()'::regprocedure),
  0::smallint, 'history RPC accepts no caller-supplied user ID');
select ok(not (select prosecdef from pg_proc where oid='public.get_my_achievement_history()'::regprocedure),
  'history RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[]
             from pg_proc where oid='public.get_my_achievement_history()'::regprocedure),
  'history RPC pins an empty search_path');
select ok(has_function_privilege('authenticated','public.get_my_achievement_history()','EXECUTE'),
  'authenticated workers can execute the history RPC');
select ok(not has_function_privilege('anon','public.get_my_achievement_history()','EXECUTE'),
  'anonymous users cannot execute the history RPC');
select ok(not has_function_privilege('service_role','public.get_my_achievement_history()','EXECUTE'),
  'service_role is not granted the worker-facing history RPC');
select ok(exists (
  select 1 from pg_policies
   where schemaname='public' and tablename='achievement_definitions'
     and policyname='ad_select'
     and qual ilike '%is_active%'
     and qual ilike '%user_achievements%'
     and qual ilike '%auth.uid()%'
     and qual ilike '%has_any_admin_permission%'
), 'definition policy keeps active visibility, own-history exception and rewards-admin access');
select ok(exists (
  select 1 from pg_policies
   where schemaname='public' and tablename='user_achievements'
     and policyname='ua_select_own'
     and qual ilike '%user_id%' and qual ilike '%auth.uid()%'
), 'existing user-achievement owner policy remains intact');
select ok(exists (
  select 1 from pg_constraint
   where conrelid='public.user_achievements'::regclass
     and conname='ua_user_achievement_key' and contype='u'
), 'unique user/achievement constraint remains the duplicate-award guard');
select ok((select pg_get_functiondef('private.award_achievements(uuid)'::regprocedure)
                   ilike '%on conflict (user_id, achievement_id) do nothing%'),
  'the existing internal award writer remains idempotent');

insert into auth.users (id, email) values
  ('12300000-0000-4000-8000-000000000001', 'phase123-history-worker-one@example.test'),
  ('12300000-0000-4000-8000-000000000002', 'phase123-history-worker-two@example.test'),
  ('12300000-0000-4000-8000-000000000003', 'phase123-history-worker-empty@example.test');

insert into public.achievement_definitions
  (id, code, achievement_type, threshold, name, description, sort_order, is_active)
values
  ('12300000-0000-4000-8000-000000000011', 'phase123_own_earned', 'tasks_completed', 123456.01,
   'Own inactive earned', 'An earned inactive definition', 9901, false),
  ('12300000-0000-4000-8000-000000000012', 'phase123_own_revoked', 'earnings', 123456.02,
   'Own inactive revoked', 'A revoked inactive definition', 9902, false),
  ('12300000-0000-4000-8000-000000000013', 'phase123_other_inactive', 'tasks_completed', 123456.03,
   'Other inactive', 'Belongs to another worker', 9903, false);

insert into public.user_achievements (user_id, achievement_id, status, earned_at, revoked_at)
values
  ('12300000-0000-4000-8000-000000000001', '12300000-0000-4000-8000-000000000011',
   'earned', now() - interval '1 day', null),
  ('12300000-0000-4000-8000-000000000001', '12300000-0000-4000-8000-000000000012',
   'revoked', now() - interval '2 days', now() - interval '1 day'),
  ('12300000-0000-4000-8000-000000000002', '12300000-0000-4000-8000-000000000013',
   'earned', now() - interval '3 days', null);

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*) from public.get_my_achievement_history()), 2::bigint,
  'worker one history includes only their two awards');
select is((select status::text from public.get_my_achievement_history() where code='phase123_own_earned'),
  'earned', 'earned history status is preserved');
select is((select status::text from public.get_my_achievement_history() where code='phase123_own_revoked'),
  'revoked', 'revoked history status is preserved');
select is((select threshold from public.get_my_achievement_history() where code='phase123_own_earned'),
  123456.01::numeric, 'history retains the achievement threshold metadata');
select ok((select revoked_at is not null from public.get_my_achievement_history()
            where code='phase123_own_revoked'),
  'revoked history retains its revocation timestamp');
select is((select count(*) from public.achievement_definitions
            where code in ('phase123_own_earned','phase123_own_revoked') and not is_active),
  2::bigint, 'worker one can read inactive definitions tied to their own history');
select ok(exists (select 1 from public.achievement_definitions where code='tasks_1' and is_active),
  'active milestone definitions remain visible to workers');
select ok(not exists (select 1 from public.achievement_definitions where code='phase123_other_inactive'),
  'worker one cannot see another worker inactive definition');
select is((select count(*) from public.user_achievements), 2::bigint,
  'direct history-table reads remain restricted to the current worker');
reset role;

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*) from public.get_my_achievement_history()), 1::bigint,
  'worker two receives only their own history row');
select ok(exists (select 1 from public.achievement_definitions where code='phase123_other_inactive'),
  'worker two can read their own inactive definition');
select ok(not exists (select 1 from public.achievement_definitions where code='phase123_own_earned'),
  'worker two cannot see worker one inactive definition');
select is((select count(*) from public.user_achievements), 1::bigint,
  'worker two cannot read worker one history rows');
reset role;

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"12300000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*) from public.get_my_achievement_history()), 0::bigint,
  'worker with no awards receives an empty history');
select is((select count(*) from public.achievement_definitions where not is_active), 0::bigint,
  'worker with no awards cannot enumerate inactive definitions');
reset role;

set local role authenticated;
set local "request.jwt.claims" to '{"role":"authenticated"}';
select throws_ok($$select * from public.get_my_achievement_history()$$,
  '28000', 'not_authenticated', 'history RPC rejects missing auth.uid()');
reset role;

select * from finish();
rollback;
