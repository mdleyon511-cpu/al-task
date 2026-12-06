-- Phase 08 PRECHECK — read-only. Run BEFORE applying the Phase 08 migrations. Every row must show ok = true.
-- Changes nothing. Safe on any environment.
select check_name, ok, detail from (
  select 1 as n, 'phase 07 support tables present' as check_name,
         to_regclass('public.support_tickets') is not null and to_regclass('public.support_messages') is not null as ok,
         'Phase 07 must be applied first' as detail
  union all select 2, 'notifications table present', to_regclass('public.notifications') is not null, 'Phase 02 table'
  union all select 3, 'announcements table present', to_regclass('public.announcements') is not null, 'Phase 02 table'
  union all select 4, 'private.create_notification exists', to_regprocedure('private.create_notification(uuid,public.notification_type,text,text,text,uuid)') is not null, 'Phase 02 writer'
  union all select 5, 'Phase 08 not yet applied (notifications.category absent)',
         not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name = 'category'), 'if false, Phase 08 is already applied'
  union all select 6, 'notification titles fit 200 characters',
         not exists (select 1 from public.notifications where char_length(title) > 200), 'the Phase 08 length constraint would fail otherwise'
  union all select 7, 'notification messages fit 2000 characters',
         not exists (select 1 from public.notifications where char_length(message) > 2000), 'the Phase 08 length constraint would fail otherwise'
  union all select 8, 'announcement title/body fit 120/2000 characters',
         not exists (select 1 from public.announcements where char_length(title) > 120 or char_length(body) > 2000), 'the Phase 08 length constraint would fail otherwise'
  union all select 9, 'announcement expiry is after publication',
         not exists (select 1 from public.announcements where expires_at is not null and published_at is not null and expires_at <= published_at), 'existing Phase 02 constraint'
  union all select 10, 'announcements.manage permission exists', exists (select 1 from public.admin_permissions where code = 'announcements.manage'), 'Phase 08 grants new permissions to its holders'
) c order by n;
