-- =============================================================================
-- AL Task Phase 08 - step 1 of 3: new notification types (enum values only)
-- A new enum value cannot be used in the transaction that adds it, so this file
-- only adds values. Additive and idempotent. Run BEFORE 20261208120100.
-- =============================================================================
alter type public.notification_type add value if not exists 'task_submitted';
alter type public.notification_type add value if not exists 'security_event';
