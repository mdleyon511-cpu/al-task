-- Phase 17.1 read-only baseline and index verification. No writes are performed.
select current_database() as database_name,
       current_setting('server_version') as postgres_version,
       current_setting('max_connections')::integer as max_connections,
       exists(select 1 from pg_extension where extname = 'pg_stat_statements') as pg_stat_statements_installed;

select indexname, tablename, indexdef
from pg_indexes
where schemaname = 'public'
  and indexname in (
    'account_appeal_events_actor_id_idx',
    'account_appeal_events_appeal_id_idx',
    'account_appeal_evidence_user_id_idx',
    'account_appeal_internal_notes_author_id_idx',
    'account_appeals_decided_by_idx',
    'account_report_events_actor_id_idx',
    'account_report_events_report_id_idx',
    'account_report_internal_notes_author_id_idx',
    'account_reports_reviewed_by_idx',
    'account_restrictions_created_by_idx',
    'account_restrictions_lifted_by_idx',
    'admin_user_roles_assigned_by_idx',
    'announcement_deliveries_notification_id_idx',
    'announcement_events_actor_id_idx',
    'announcements_published_by_idx',
    'announcements_updated_by_idx',
    'guide_versions_category_id_idx',
    'guide_versions_published_by_idx',
    'guide_versions_updated_by_idx',
    'guides_archived_by_idx',
    'guides_updated_by_idx',
    'notification_preferences_category_code_idx',
    'notification_user_group_members_added_by_idx',
    'notification_user_groups_created_by_idx',
    'notifications_category_idx',
    'platform_rule_versions_published_by_idx',
    'platform_rule_versions_updated_by_idx',
    'guides_published_version_fk_idx',
    'platform_rules_published_version_fk_idx',
    'rule_acknowledgements_version_rule_fk_idx'
  )
order by tablename, indexname;

select schemaname, relname as table_name, n_live_tup as estimated_rows,
       n_dead_tup as estimated_dead_rows, seq_scan, seq_tup_read,
       idx_scan, last_analyze, last_autoanalyze,
       pg_total_relation_size(relid) as total_bytes
from pg_stat_user_tables
where schemaname in ('public', 'private')
order by pg_total_relation_size(relid) desc
limit 30;

select queryid, calls,
       round(mean_exec_time::numeric, 2) as mean_exec_ms,
       round(total_exec_time::numeric, 2) as total_exec_ms,
       rows, shared_blks_hit, shared_blks_read, temp_blks_written
from pg_stat_statements
order by total_exec_time desc
limit 20;

select state, count(*)::integer as connections
from pg_stat_activity
group by state
order by state;

-- Existing bounded application pagination; this is a catalog contract check.
select p.oid::regprocedure as function_signature,
       pg_get_functiondef(p.oid) as function_definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'search_available_tasks';
