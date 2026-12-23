-- Phase 17.1: add only the missing FK-leading indexes identified by the live
-- catalog audit. Existing workload indexes and all application data are preserved.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create index if not exists account_appeal_events_actor_id_idx
  on public.account_appeal_events (actor_id);

create index if not exists account_appeal_events_appeal_id_idx
  on public.account_appeal_events (appeal_id);

create index if not exists account_appeal_evidence_user_id_idx
  on public.account_appeal_evidence (user_id);

create index if not exists account_appeal_internal_notes_author_id_idx
  on public.account_appeal_internal_notes (author_id);

create index if not exists account_appeals_decided_by_idx
  on public.account_appeals (decided_by);

create index if not exists account_report_events_actor_id_idx
  on public.account_report_events (actor_id);

create index if not exists account_report_events_report_id_idx
  on public.account_report_events (report_id);

create index if not exists account_report_internal_notes_author_id_idx
  on public.account_report_internal_notes (author_id);

create index if not exists account_reports_reviewed_by_idx
  on public.account_reports (reviewed_by);

create index if not exists account_restrictions_created_by_idx
  on public.account_restrictions (created_by);

create index if not exists account_restrictions_lifted_by_idx
  on public.account_restrictions (lifted_by);

create index if not exists admin_user_roles_assigned_by_idx
  on public.admin_user_roles (assigned_by);

create index if not exists announcement_deliveries_notification_id_idx
  on public.announcement_deliveries (notification_id);

create index if not exists announcement_events_actor_id_idx
  on public.announcement_events (actor_id);

create index if not exists announcements_published_by_idx
  on public.announcements (published_by);

create index if not exists announcements_updated_by_idx
  on public.announcements (updated_by);

create index if not exists guide_versions_category_id_idx
  on public.guide_versions (category_id);

create index if not exists guide_versions_published_by_idx
  on public.guide_versions (published_by);

create index if not exists guide_versions_updated_by_idx
  on public.guide_versions (updated_by);

create index if not exists guides_archived_by_idx
  on public.guides (archived_by);

create index if not exists guides_updated_by_idx
  on public.guides (updated_by);

create index if not exists notification_preferences_category_code_idx
  on public.notification_preferences (category_code);

create index if not exists notification_user_group_members_added_by_idx
  on public.notification_user_group_members (added_by);

create index if not exists notification_user_groups_created_by_idx
  on public.notification_user_groups (created_by);

create index if not exists notifications_category_idx
  on public.notifications (category);

create index if not exists platform_rule_versions_published_by_idx
  on public.platform_rule_versions (published_by);

create index if not exists platform_rule_versions_updated_by_idx
  on public.platform_rule_versions (updated_by);

commit;
