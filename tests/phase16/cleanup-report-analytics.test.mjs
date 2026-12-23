import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261223075156_phase16_4_cleanup_report_processing_analytics_refresh.sql");
const handlers = read("src/lib/background-jobs/handlers.ts");
const worker = read("src/lib/background-jobs/worker.ts");
const route = read("src/app/api/cron/background-jobs/route.ts");
const helper = read("src/lib/storage/temporary-files.ts");
const dbTest = read("supabase/tests/database/42_phase16_4_cleanup_report_analytics.test.sql");

test("Phase 16.4 wires all four reviewed handlers into the existing bounded worker", () => {
  for (const [key, name] of [
    ["reservations.expire", "reservationExpiry"],
    ["temporary_files.cleanup", "temporaryFilesCleanup"],
    ["reports.triage", "reportTriage"],
    ["analytics.refresh", "analyticsRefresh"],
  ]) {
    assert.match(handlers, new RegExp('"' + key.replace(/[.]/g, "\\.") + '": ' + name));
  }
  assert.match(worker, /p_job_keys: jobKeys/);
  assert.match(route, /authorizeCron/);
  assert.match(route, /processBackgroundJobBatch\(10\)/);
});

test("expired reservations are released in bounded SKIP LOCKED batches", () => {
  assert.match(migration, /private\.expire_task_reservations\(p_batch integer default 100\)/);
  assert.match(migration, /r\.status = 'active'/);
  assert.match(migration, /r\.expires_at <= statement_timestamp\(\)/);
  assert.match(migration, /limit p_batch\s+for update skip locked/i);
  assert.match(handlers, /service_expire_task_reservations/);
  assert.match(handlers, /enqueueNextRun\("reservations\.expire", 60_000, context\.runId\)/);
});

test("report triage is age-only and never automates account or moderation decisions", () => {
  assert.match(migration, /triage_priority text not null default 'new'/);
  assert.match(migration, /interval '24 hours'/);
  assert.match(migration, /interval '72 hours'/);
  assert.match(migration, /status in \('open', 'in_review'\)/);
  assert.match(migration, /create index task_issue_reports_open_triage_idx[\s\S]*where review_status = 'open'/);
  assert.match(handlers, /service_triage_open_reports/);
  const triageStart = migration.indexOf("create or replace function private.triage_open_reports");
  const triageEnd = migration.indexOf("$function$;", triageStart);
  const triageFunction = migration.slice(triageStart, triageEnd);
  assert.match(triageFunction, /set triage_priority = p\.next_priority/);
  assert.match(triageFunction, /triaged_at = v_now/);
  assert.doesNotMatch(triageFunction, /set\s+(?:status|account_status|assigned_reviewer_id|balance)\s*=/i);
  assert.doesNotMatch(triageFunction, /trust_resolve_report|trust_assign_report|restrict_profile/i);
});

test("temporary file cleanup can only remove explicit, retained objects in its private bucket", () => {
  assert.match(migration, /values \([\s\S]*'temporary-files'[\s\S]*false/);
  assert.match(migration, /bucket_id = 'temporary-files'/);
  assert.match(migration, /object_path ~ '\^tmp\//);
  assert.match(migration, /for update skip locked/i);
  assert.match(handlers, /storage\.from\("temporary-files"\)\.remove\(\[row\.object_path\]\)/);
  assert.match(helper, /service_schedule_temporary_file_cleanup/);
  assert.match(helper, /TEMPORARY_PATH/);
  assert.doesNotMatch(handlers, /storage\.from\("(?:profile-avatars|account-appeals|support-attachments)"\)\.remove/);
});

test("analytics refresh updates planner statistics without introducing stale analytics snapshots", () => {
  assert.match(migration, /execute 'analyze public\.profiles'/i);
  assert.match(migration, /execute 'analyze public\.wallet_transactions'/i);
  assert.match(migration, /create or replace function public\.service_refresh_analytics_statistics/);
  assert.match(handlers, /service_refresh_analytics_statistics/);
  assert.doesNotMatch(migration, /create materialized view/i);
});

test("recurring jobs enqueue the next run through the idempotent job RPC", () => {
  assert.match(handlers, /service_enqueue_background_job/);
  assert.match(handlers, /phase16\.4:/);
  assert.match(handlers, /parentRunId/);
  assert.match(migration, /phase16\.4-bootstrap:reservations/);
  assert.match(migration, /phase16\.4-bootstrap:temporary-files/);
  assert.match(migration, /phase16\.4-bootstrap:reports/);
  assert.match(migration, /phase16\.4-bootstrap:analytics/);
});

test("the cleanup queue stores only opaque error codes and is isolated by RLS and service-role RPCs", () => {
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on table private\.temporary_file_cleanup_queue from public, anon, authenticated, service_role/i);
  assert.match(migration, /'storage_remove_failed', 'storage_unavailable'/);
  assert.match(migration, /lease_token = gen_random_uuid\(\)/);
  assert.match(migration, /lease_expires_at > statement_timestamp\(\)/);
  assert.match(migration, /security invoker/i);
  assert.match(dbTest, /select plan\(26\)/);
});

test("rollback refuses to remove report metadata, queued work or stored temporary objects", () => {
  const rollback = read("supabase/rollback/20261223075156_phase16_4_cleanup_report_processing_analytics_refresh_rollback.sql");
  assert.match(rollback, /phase16_4_rollback_blocked_job_history_exists/);
  assert.match(rollback, /phase16_4_rollback_blocked_temporary_queue_history_exists/);
  assert.match(rollback, /phase16_4_rollback_blocked_temporary_objects_exist/);
  assert.match(rollback, /phase16_4_rollback_blocked_report_triage_metadata_exists/);
});
