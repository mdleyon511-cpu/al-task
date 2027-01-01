-- Dashboard non-financial public read compatibility and notification isolation.
begin;
select plan(22);

select ok(to_regclass('public.site_settings') is not null, 'public website settings table exists');
select ok((select relrowsecurity from pg_class where oid='public.site_settings'::regclass), 'website settings RLS is enabled');
select ok(not has_table_privilege('anon', 'public.site_settings', 'SELECT'), 'anonymous visitors do not receive table-wide settings SELECT');
select ok(has_column_privilege('anon', 'public.site_settings', 'key', 'SELECT'), 'anonymous visitors can select public setting keys');
select ok(has_column_privilege('anon', 'public.site_settings', 'value', 'SELECT'), 'anonymous visitors can select public setting values');
select ok(has_column_privilege('anon', 'public.site_settings', 'is_public', 'SELECT'), 'anonymous visitors can filter on public visibility');
select ok(not has_column_privilege('anon', 'public.site_settings', 'updated_by', 'SELECT'), 'anonymous visitors cannot read settings actor ids');
select ok(exists (
  select 1 from pg_policies
   where schemaname='public' and tablename='site_settings' and cmd='SELECT'
     and policyname in ('site_settings_anon_public_read','dashboard_site_settings_anon_public_read')
), 'anonymous settings SELECT policy exists');
select is((select count(*)::integer from public.site_settings where key = any(array[
  'platform.name','platform.logo_reference','support.information',
  'website.configuration','site.maintenance','public_announcement.settings'
]) and is_public), 6, 'six public website defaults exist');

select ok(to_regclass('public.notifications') is not null, 'notifications table exists');
select ok((select relrowsecurity from pg_class where oid='public.notifications'::regclass), 'notifications RLS is enabled');
select ok(has_table_privilege('authenticated', 'public.notifications', 'SELECT'), 'authenticated users may issue owner-scoped notification reads');
select ok(not has_table_privilege('anon', 'public.notifications', 'SELECT'), 'anonymous visitors cannot read notifications');
select ok(exists (
  select 1 from pg_policies
   where schemaname='public' and tablename='notifications' and cmd='SELECT'
     and policyname in ('n_select_own','dashboard_notifications_select_own')
), 'an owner-scoped notification SELECT policy exists');

select ok(to_regprocedure('public.my_notification_unread_count()') is not null, 'unread-count RPC exists');
select ok(not (select prosecdef from pg_proc where oid='public.my_notification_unread_count()'::regprocedure), 'unread-count RPC is SECURITY INVOKER');
select ok((select coalesce(proconfig, '{}'::text[]) @> array['search_path=""']::text[] from pg_proc where oid='public.my_notification_unread_count()'::regprocedure), 'unread-count RPC pins an empty search_path');
select ok(has_function_privilege('authenticated', 'public.my_notification_unread_count()', 'EXECUTE'), 'authenticated users can call the unread-count RPC');
select ok(not has_function_privilege('anon', 'public.my_notification_unread_count()', 'EXECUTE'), 'anonymous users cannot call the unread-count RPC');

set local role anon;
select is((select count(*)::integer from public.site_settings where is_public), 6, 'anonymous visitors can read the six public website settings');
reset role;

insert into auth.users (id, email) values
  ('a1111111-1111-4111-8111-111111111111', 'dashboard-alice@example.test'),
  ('b2222222-2222-4222-8222-222222222222', 'dashboard-bob@example.test');

do $fixtures$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='notifications' and column_name='category'
  ) then
    execute $sql$
      insert into public.notifications (user_id, notification_type, title, message, is_read, read_at, category)
      values
        ('a1111111-1111-4111-8111-111111111111','announcement','Alice unread','Synthetic unread fixture',false,null,'announcements'),
        ('a1111111-1111-4111-8111-111111111111','announcement','Alice read','Synthetic read fixture',true,statement_timestamp(),'announcements'),
        ('b2222222-2222-4222-8222-222222222222','announcement','Bob unread','Synthetic other-owner fixture',false,null,'announcements')
    $sql$;
  else
    insert into public.notifications (user_id, notification_type, title, message, is_read, read_at)
    values
      ('a1111111-1111-4111-8111-111111111111','announcement','Alice unread','Synthetic unread fixture',false,null),
      ('a1111111-1111-4111-8111-111111111111','announcement','Alice read','Synthetic read fixture',true,statement_timestamp()),
      ('b2222222-2222-4222-8222-222222222222','announcement','Bob unread','Synthetic other-owner fixture',false,null);
  end if;
end
$fixtures$;

set local role authenticated;
set local "request.jwt.claims" to '{"sub":"a1111111-1111-4111-8111-111111111111","role":"authenticated"}';
select is((select count(*)::integer from public.notifications), 2, 'worker sees only their own notification rows');
select is(public.my_notification_unread_count(), 1, 'worker unread count includes only their own unread notification');
reset role;

select * from finish();
rollback;
