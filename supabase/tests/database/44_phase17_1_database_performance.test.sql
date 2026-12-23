begin;
select plan(35);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_appeal_events_actor_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_appeal_events_actor_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_appeal_events_appeal_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_appeal_events_appeal_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_appeal_evidence_user_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_appeal_evidence_user_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_appeal_internal_notes_author_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_appeal_internal_notes_author_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_appeals_decided_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_appeals_decided_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_report_events_actor_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_report_events_actor_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_report_events_report_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_report_events_report_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_report_internal_notes_author_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_report_internal_notes_author_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_reports_reviewed_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_reports_reviewed_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_restrictions_created_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_restrictions_created_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'account_restrictions_lifted_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'account_restrictions_lifted_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'admin_user_roles_assigned_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'admin_user_roles_assigned_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'announcement_deliveries_notification_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'announcement_deliveries_notification_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'announcement_events_actor_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'announcement_events_actor_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'announcements_published_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'announcements_published_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'announcements_updated_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'announcements_updated_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'guide_versions_category_id_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'guide_versions_category_id_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'guide_versions_published_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'guide_versions_published_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'guide_versions_updated_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'guide_versions_updated_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'guides_archived_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'guides_archived_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'guides_updated_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'guides_updated_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'notification_preferences_category_code_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'notification_preferences_category_code_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'notification_user_group_members_added_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'notification_user_group_members_added_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'notification_user_groups_created_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'notification_user_groups_created_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'notifications_category_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'notifications_category_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'platform_rule_versions_published_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'platform_rule_versions_published_by_idx exists and is valid'
);
select ok(
  exists (
    select 1
    from pg_class i
    join pg_namespace n on n.oid = i.relnamespace
    join pg_index ix on ix.indexrelid = i.oid
    where n.nspname = 'public'
      and i.relname = 'platform_rule_versions_updated_by_idx'
      and ix.indisvalid
      and ix.indisready
  ),
  'platform_rule_versions_updated_by_idx exists and is valid'
);
select ok(exists(select 1 from pg_extension where extname = 'pg_stat_statements'),'pg_stat_statements is available for slow-query observation');
select ok(to_regclass('public.campaigns_advertiser_launched_range_idx') is not null,'advertiser campaign history already has a composite ordering index');
select ok(to_regclass('public.ts_worker_idx') is not null,'worker submission history already has a bounded history index');
select ok(to_regprocedure('public.search_available_tasks(text,text,text,integer,integer)') is not null,'available task search RPC remains installed');

select ok(
  exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    join pg_index i on i.indexrelid=c.oid
    where n.nspname='public' and c.relname='guides_published_version_fk_idx'
      and i.indisvalid and i.indisready
  ),
  'guides composite published-version FK index is valid'
);
select ok(
  exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    join pg_index i on i.indexrelid=c.oid
    where n.nspname='public' and c.relname='platform_rules_published_version_fk_idx'
      and i.indisvalid and i.indisready
  ),
  'platform-rules composite published-version FK index is valid'
);
select ok(
  exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    join pg_index i on i.indexrelid=c.oid
    where n.nspname='public' and c.relname='rule_acknowledgements_version_rule_fk_idx'
      and i.indisvalid and i.indisready
  ),
  'rule-acknowledgements composite FK index is valid'
);
select ok(
  exists (
    select 1 from pg_index
    where indexrelid='public.ts_reservation_key'::regclass
      and indisunique and indisvalid and indisready
  ),
  'task-submission composite FK is already uniquely narrowed by reservation_id'
);
select * from finish();
rollback;
