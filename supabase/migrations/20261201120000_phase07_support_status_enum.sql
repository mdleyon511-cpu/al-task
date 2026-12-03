-- =============================================================================
-- AL Task - Phase 07 - Support ticket statuses (part 1 of 3)
-- A new enum value cannot be used in the transaction that adds it, so the values are added here
-- and used by 20261201120100. Additive and idempotent. The legacy value 'answered' is kept in the enum
-- (PostgreSQL cannot drop enum values) but is retired by the next migration.
-- =============================================================================
alter type public.ticket_status add value if not exists 'in_progress';
alter type public.ticket_status add value if not exists 'waiting_for_user';
alter type public.ticket_status add value if not exists 'resolved';
