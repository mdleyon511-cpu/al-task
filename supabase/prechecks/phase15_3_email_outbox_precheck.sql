-- Read-only Phase 15.3 outbox precheck.
select
  to_regtype('public.notification_type') is not null as notification_type_exists,
  exists (
    select 1 from pg_type t join pg_enum e on e.enumtypid=t.oid
    join pg_namespace n on n.oid=t.typnamespace
    where n.nspname='public' and t.typname='notification_type' and e.enumlabel='campaign_status'
  ) as campaign_status_value_present,
  to_regclass('public.notifications') is not null as notifications_exists,
  to_regclass('public.support_tickets') is not null as support_tickets_exists,
  to_regclass('public.support_ticket_events') is not null as support_ticket_events_exists,
  to_regclass('private.email_outbox') is not null as email_outbox_already_exists;
