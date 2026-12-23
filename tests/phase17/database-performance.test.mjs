import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261223085000_phase17_1_database_performance_optimization.sql");
const rollback = read("supabase/rollback/20261223085000_phase17_1_database_performance_optimization_rollback.sql");
const precheck = read("supabase/prechecks/phase17_1_database_performance_optimization_precheck.sql");
const dbTest = read("supabase/tests/database/44_phase17_1_database_performance.test.sql");
const docs = read("docs/phase-17.1-database-performance-optimization.md");
const taskPage = read("src/app/(dashboard)/worker/tasks/page.tsx");
const myTasksPage = read("src/app/(dashboard)/worker/my-tasks/page.tsx");
const advertiserPage = read("src/app/(dashboard)/advertiser/campaigns/page.tsx");
const taskModel = read("src/lib/tasks/core/model.ts");

const indexes = [
  ["account_appeal_events_actor_id_idx", "account_appeal_events", "actor_id"],
  ["account_appeal_events_appeal_id_idx", "account_appeal_events", "appeal_id"],
  ["account_appeal_evidence_user_id_idx", "account_appeal_evidence", "user_id"],
  ["account_appeal_internal_notes_author_id_idx", "account_appeal_internal_notes", "author_id"],
  ["account_appeals_decided_by_idx", "account_appeals", "decided_by"],
  ["account_report_events_actor_id_idx", "account_report_events", "actor_id"],
  ["account_report_events_report_id_idx", "account_report_events", "report_id"],
  ["account_report_internal_notes_author_id_idx", "account_report_internal_notes", "author_id"],
  ["account_reports_reviewed_by_idx", "account_reports", "reviewed_by"],
  ["account_restrictions_created_by_idx", "account_restrictions", "created_by"],
  ["account_restrictions_lifted_by_idx", "account_restrictions", "lifted_by"],
  ["admin_user_roles_assigned_by_idx", "admin_user_roles", "assigned_by"],
  ["announcement_deliveries_notification_id_idx", "announcement_deliveries", "notification_id"],
  ["announcement_events_actor_id_idx", "announcement_events", "actor_id"],
  ["announcements_published_by_idx", "announcements", "published_by"],
  ["announcements_updated_by_idx", "announcements", "updated_by"],
  ["guide_versions_category_id_idx", "guide_versions", "category_id"],
  ["guide_versions_published_by_idx", "guide_versions", "published_by"],
  ["guide_versions_updated_by_idx", "guide_versions", "updated_by"],
  ["guides_archived_by_idx", "guides", "archived_by"],
  ["guides_updated_by_idx", "guides", "updated_by"],
  ["notification_preferences_category_code_idx", "notification_preferences", "category_code"],
  ["notification_user_group_members_added_by_idx", "notification_user_group_members", "added_by"],
  ["notification_user_groups_created_by_idx", "notification_user_groups", "created_by"],
  ["notifications_category_idx", "notifications", "category"],
  ["platform_rule_versions_published_by_idx", "platform_rule_versions", "published_by"],
  ["platform_rule_versions_updated_by_idx", "platform_rule_versions", "updated_by"],
];

test("Phase 17.1 migration adds every audited FK-leading index exactly once", () => {
  assert.equal((migration.match(/create index if not exists/gi) ?? []).length, indexes.length);
  for (const [name, table, column] of indexes) {
    const pattern = new RegExp("create index if not exists " + name + "\\s+on public\\." + table + "\\s*\\(" + column + "\\)", "i");
    assert.match(migration, pattern, name);
    assert.match(rollback, new RegExp("drop index if exists public\\." + name, "i"), name);
    assert.match(dbTest, new RegExp(name), name);
  }
});

test("migration is additive and tightly bounded; rollback only removes its own indexes", () => {
  const sql = migration.replace(/--.*$/gm, "");
  assert.match(sql, /lock_timeout\s*=\s*'5s'/i);
  assert.match(sql, /statement_timeout\s*=\s*'60s'/i);
  assert.doesNotMatch(sql, /\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\b|\balter\s+table\b/i);
  assert.doesNotMatch(rollback, /\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\b/i);
  assert.equal((rollback.match(/drop index if exists public\./gi) ?? []).length, indexes.length);
});

test("read-only precheck measures index state, query aggregates, table statistics and connections", () => {
  assert.match(precheck, /pg_stat_statements/i);
  assert.match(precheck, /pg_stat_user_tables/i);
  assert.match(precheck, /pg_stat_activity/i);
  assert.match(precheck, /pg_indexes/i);
  assert.doesNotMatch(precheck, /\b(insert|update|delete|drop|alter|truncate|create)\b\s/i);
});

test("existing application list endpoints remain bounded and task search retains a capped page size", () => {
  assert.match(taskModel, /PAGE_SIZE\s*=\s*20/);
  assert.match(taskPage, /search_available_tasks/);
  assert.match(myTasksPage, /\.limit\(50\)/);
  assert.match(advertiserPage, /\.limit\(100\)/);
  assert.match(docs, /clamps the page size to at most 50/);
});

test("retention safeguards and known audit limitations are documented; no data purge was added", () => {
  assert.match(docs, /No time-based purge was introduced/);
  assert.match(docs, /must not be removed without an approved retention schedule/);
  assert.match(docs, /105 indexes as unused/);
  assert.match(docs, /multiple permissive SELECT policies on 27 tables/);
  assert.match(docs, /meaningful before\/after latency comparison still requires representative application traffic/);
});
