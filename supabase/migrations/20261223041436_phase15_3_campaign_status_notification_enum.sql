-- Phase 15.3: add the event value in its own migration.
-- PostgreSQL does not allow the new enum label to be used before this transaction commits.
begin;
alter type public.notification_type add value if not exists 'campaign_status';
commit;
