import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261223060037_phase16_1_background_job_foundation.sql");
const rollback = read("supabase/rollback/20261223060037_phase16_1_background_job_foundation_rollback.sql");
const databaseTest = read("supabase/tests/database/39_phase16_1_background_job_foundation.test.sql");

test("Phase 16.1 is included in the standard Node test suite", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts.test, /tests\/phase16\/\*\.test\.mjs/);
});

test("the registry contains only reviewed job keys and keeps handlers disabled by default", () => {
  const expected = [
    "notifications.delivery",
    "announcements.publish",
    "email.outbox",
    "reservations.expire",
    "temporary_files.cleanup",
    "reports.triage",
    "analytics.refresh",
  ];
  for (const key of expected) {
    assert.ok(migration.includes("'" + key + "'"), key);
  }
  assert.match(migration, /enabled boolean not null default false/i);
  assert.match(migration, /on conflict \(job_key\) do nothing/i);
});

test("private storage is protected by RLS and has no direct Data API grants", () => {
  for (const table of ["background_job_definitions", "background_job_runs"]) {
    assert.match(migration, new RegExp("alter table private\\." + table + " enable row level security", "i"));
    assert.match(migration, new RegExp("revoke all on table private\\." + table + " from public, anon, authenticated, service_role", "i"));
  }
  assert.doesNotMatch(migration, /grant\s+\w+\s+on\s+table\s+private\.background_job_/i);
});

test("enqueue validation is bounded and duplicate requests are idempotent", () => {
  assert.match(migration, /p_idempotency_key !~ '\^\[A-Za-z0-9\]/);
  assert.match(migration, /octet_length\(p_payload::text\) > 8192/);
  assert.match(migration, /interval '30 days'/);
  assert.match(migration, /on conflict \(job_key, idempotency_key\) do nothing/i);
  assert.match(migration, /return query select v_run_id, false, v_existing_status/i);
  assert.match(migration, /background_job_not_registered_or_disabled/);
});

test("the enqueue API is a service-role-only SECURITY INVOKER wrapper", () => {
  assert.match(migration, /create or replace function private\.background_job_enqueue/i);
  assert.match(migration, /create or replace function public\.service_enqueue_background_job/i);
  assert.match(migration, /language sql\s+security invoker\s+set search_path = ''/i);
  assert.match(migration, /grant execute on function public\.service_enqueue_background_job\(text, text, jsonb, timestamptz\) to service_role/i);
  assert.match(migration, /grant execute on function private\.background_job_enqueue\(text, text, jsonb, timestamptz\) to service_role/i);
  assert.match(migration, /revoke all on function public\.service_enqueue_background_job\(text, text, jsonb, timestamptz\) from public, anon, authenticated, service_role/i);
});

test("run records have bounded retries, explicit lease metadata and no raw error text", () => {
  assert.match(migration, /attempt_count between 0 and max_attempts/i);
  assert.match(migration, /max_attempts between 1 and 8/i);
  assert.match(migration, /timeout_seconds between 5 and 600/i);
  assert.match(migration, /status in \('pending', 'running', 'succeeded', 'failed', 'dead_letter', 'cancelled'\)/i);
  assert.match(migration, /lease_token uuid/i);
  assert.match(migration, /last_error_code text/i);
  assert.doesNotMatch(migration, /error_message text|stack_trace text|provider_response text/i);
});

test("rollback refuses to destroy any existing job history", () => {
  assert.match(rollback, /phase16_1_rollback_blocked_job_runs_exist/);
  assert.match(rollback, /and exists\s+\(select 1 from private\.background_job_runs\)/i);
  assert.match(rollback, /drop table if exists private\.background_job_runs/i);
});

test("database regression tests verify privileges, RLS, seeds and bounded defaults", () => {
  assert.match(databaseTest, /select plan\(42\)/);
  assert.match(databaseTest, /not has_table_privilege\('authenticated'/);
  assert.match(databaseTest, /not has_function_privilege\('authenticated'/);
  assert.match(databaseTest, /was_created|idempotency_unique/i);
  assert.match(databaseTest, /phase16_first_enqueue/);
  assert.match(databaseTest, /phase16_second_enqueue/);
  assert.match(databaseTest, /job tables have no client-facing RLS policies/i);
});

test("the architecture handover preserves existing queues and does not create a scheduler prematurely", () => {
  const doc = read("docs/phase-16.1-background-job-foundation.md");
  assert.match(doc, /existing private email outbox remains authoritative/i);
  assert.match(doc, /existing announcement delivery records remain authoritative/i);
  assert.match(doc, /No cron schedule is activated/i);
  assert.match(doc, /pgmq/i);
  assert.match(doc, /Phase 16\.2/i);
});
