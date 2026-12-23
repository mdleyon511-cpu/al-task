-- Phase 17.1 rollback removes only the 27 optional performance indexes.
-- It does not remove tables, constraints, rows, policies, or existing indexes.
begin;

drop index if exists public.account_appeal_events_actor_id_idx;
drop index if exists public.account_appeal_events_appeal_id_idx;
drop index if exists public.account_appeal_evidence_user_id_idx;
drop index if exists public.account_appeal_internal_notes_author_id_idx;
drop index if exists public.account_appeals_decided_by_idx;
drop index if exists public.account_report_events_actor_id_idx;
drop index if exists public.account_report_events_report_id_idx;
drop index if exists public.account_report_internal_notes_author_id_idx;
drop index if exists public.account_reports_reviewed_by_idx;
drop index if exists public.account_restrictions_created_by_idx;
drop index if exists public.account_restrictions_lifted_by_idx;
drop index if exists public.admin_user_roles_assigned_by_idx;
drop index if exists public.announcement_deliveries_notification_id_idx;
drop index if exists public.announcement_events_actor_id_idx;
drop index if exists public.announcements_published_by_idx;
drop index if exists public.announcements_updated_by_idx;
drop index if exists public.guide_versions_category_id_idx;
drop index if exists public.guide_versions_published_by_idx;
drop index if exists public.guide_versions_updated_by_idx;
drop index if exists public.guides_archived_by_idx;
drop index if exists public.guides_updated_by_idx;
drop index if exists public.notification_preferences_category_code_idx;
drop index if exists public.notification_user_group_members_added_by_idx;
drop index if exists public.notification_user_groups_created_by_idx;
drop index if exists public.notifications_category_idx;
drop index if exists public.platform_rule_versions_published_by_idx;
drop index if exists public.platform_rule_versions_updated_by_idx;

commit;
