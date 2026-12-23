import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261223061640_phase16_2_job_execution_retry_dead_letter.sql");
const claimFixMigration = read("supabase/migrations/20261223061729_phase16_2_claim_output_ambiguity_fix.sql");
const worker = read("src/lib/background-jobs/worker.ts");
const handlers = read("src/lib/background-jobs/handlers.ts");
const route = read("src/app/api/cron/background-jobs/route.ts");
const dbTest = read("supabase/tests/database/40_phase16_2_job_execution_engine.test.sql");

test("Phase 16.2 is part of the standard Node test suite", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts.test, /tests\/phase16\/\*\.test\.mjs/);
});

test("claiming is atomic, bounded, and restricted to registered enabled handler keys", () => {
  assert.match(migration, /for update of r skip locked/i);
  assert.match(migration, /r\.status = 'pending'/);
  assert.match(migration, /r\.available_at <= clock_timestamp\(\)/);
  assert.match(migration, /d\.enabled/);
  assert.match(migration, /r\.job_key = any \(p_job_keys\)/);
  assert.match(migration, /p_batch not between 1 and 100/);
  assert.match(migration, /p_job_keys not between 1 and 7|cardinality\(p_job_keys\) not between 1 and 7/);
  assert.match(migration, /attempt_count = r\.attempt_count \+ 1/);
  assert.match(migration, /lease_token = gen_random_uuid\(\)/);
});

test("every claim creates a unique structured attempt record without raw error content", () => {
  assert.match(migration, /create table private\.background_job_attempts/i);
  assert.match(migration, /constraint background_job_attempts_run_number_unique unique \(run_id, attempt_number\)/i);
  assert.match(migration, /insert into private\.background_job_attempts/i);
  assert.match(migration, /error_code text check/);
  assert.doesNotMatch(migration, /stack_trace|provider_response|raw_error|error_message text/i);
  assert.match(migration, /alter table private\.background_job_attempts enable row level security/i);
});

test("claim output columns are explicitly qualified in the live follow-up migration", () => {
  assert.match(claimFixMigration, /insert into private\.background_job_attempts as attempt_row/i);
  assert.match(claimFixMigration, /returning attempt_row\.run_id, attempt_row\.attempt_number/i);
});

test("heartbeat and finish require the current unexpired fencing token", () => {
  assert.match(migration, /r\.lease_token = p_lease_token/);
  assert.match(migration, /r\.lease_expires_at > clock_timestamp\(\)/);
  assert.match(migration, /started_at \+ make_interval\(secs => r\.timeout_seconds\)/);
  assert.match(migration, /if not found then\s+return false/);
  assert.match(migration, /p_outcome not in \('succeeded', 'failed'\)/);
});

test("retry uses a hard bounded exponential delay and exhausted work enters dead-letter", () => {
  assert.match(migration, /least\(\s*300,\s*\(5 \* power\(2::numeric/);
  assert.match(migration, /v_status := 'dead_letter'/);
  assert.match(migration, /v_status := 'failed'/);
  assert.match(migration, /attempt_count < v_run\.max_attempts/);
});

test("expired leases recover in SKIP LOCKED batches and cannot loop forever", () => {
  assert.match(migration, /where r\.status = 'running'\s+and r\.lease_expires_at <= clock_timestamp\(\)/);
  assert.match(migration, /for update skip locked/i);
  assert.match(migration, /worker_lease_expired/);
  assert.match(migration, /when e\.attempt_count >= e\.max_attempts then 'dead_letter'/);
});

test("manual retry is reason-bearing, permission-guarded, limited, and audited", () => {
  assert.match(migration, /private\.require_admin_permission\('background_jobs\.retry'\)/);
  assert.match(migration, /v_run\.status not in \('failed', 'dead_letter'\)/);
  assert.match(migration, /v_run\.manual_retry_count >= 3/);
  assert.match(migration, /char_length\(v_reason\) not between 8 and 500/);
  assert.match(migration, /private\.log_admin_activity\(/);
  assert.match(migration, /r\.code = 'super_admin'/);
  assert.doesNotMatch(migration, /insert into public\.admin_user_roles/i);
});

test("service worker wrappers are SECURITY INVOKER and service-role-only", () => {
  for (const name of [
    "service_claim_background_jobs",
    "service_heartbeat_background_job",
    "service_finish_background_job",
    "service_recover_expired_background_jobs",
  ]) {
    const start = migration.indexOf("create or replace function public." + name + "(");
    assert.ok(start >= 0, name);
    const end = migration.indexOf("$function$;", start);
    const block = migration.slice(start, end);
    assert.match(block, /security invoker/i, name + " invoker");
    assert.match(migration, new RegExp("grant execute on function public\\." + name + "\\("), name + " grant");
  }
  assert.match(migration, /revoke all on table private\.background_job_attempts from public, anon, authenticated, service_role/i);
});

test("the worker only claims keys present in the reviewed server-side registry", () => {
  assert.match(worker, /Object\.keys\(handlers\)/);
  assert.match(worker, /if \(jobKeys\.length === 0\) return summary/);
  assert.match(worker, /p_job_keys: jobKeys/);
  assert.match(worker, /service_claim_background_jobs/);
  assert.match(worker, /service_heartbeat_background_job/);
  assert.match(worker, /service_finish_background_job/);
  assert.match(worker, /Promise\.race\(\[handler\(context\), abortPromise\]\)/);
  assert.match(handlers, /"notifications\.delivery": notificationDelivery/);
  assert.match(handlers, /"announcements\.publish": announcementPublish/);
  assert.match(handlers, /"email\.outbox": emailOutbox/);
  assert.match(handlers, /"reservations\\.expire": reservationExpiry/);
  assert.match(handlers, /"temporary_files\\.cleanup": temporaryFilesCleanup/);
  assert.match(handlers, /"reports\\.triage": reportTriage/);
  assert.match(handlers, /"analytics\\.refresh": analyticsRefresh/);
  assert.match(handlers, /Object\.freeze\(\{/);
  assert.match(handlers, /signal: AbortSignal/);
});

test("the HTTP worker endpoint is protected by CRON_SECRET and does not accept caller payloads", () => {
  assert.match(route, /authorizeCron\(request\.headers\.get\("authorization"\), process\.env\.CRON_SECRET\)/);
  assert.match(route, /processBackgroundJobBatch\(10\)/);
  assert.match(route, /Cache-Control/);
  assert.doesNotMatch(route, /request\.json|request\.text|request\.formData/);
  assert.doesNotMatch(route, /request\.url.*handler|request\.headers.*job_key/i);
});

test("database regression suite covers core execution transitions", () => {
  assert.match(dbTest, /select plan\(55\)/);
  for (const token of [
    "phase16-test-worker-success",
    "phase16-test-worker-retry1",
    "phase16-test-worker-dead",
    "phase16-test-worker-expired1",
    "lease_expired",
    "background_jobs.retry",
  ]) assert.ok(dbTest.includes(token), token);
});

test("documentation keeps handler activation and production scheduling in later parts", () => {
  const doc = read("docs/phase-16.2-job-execution-retry-dead-letter.md");
  assert.match(doc, /registry is intentionally empty/i);
  assert.match(doc, /Phase 16\.3/i);
  assert.match(doc, /not added to a schedule yet/i);
  assert.match(doc, /three times/i);
});
