import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const handlers = read("src/lib/background-jobs/handlers.ts");
const worker = read("src/lib/background-jobs/worker.ts");
const delivery = read("src/lib/email/delivery.ts");
const failure = read("src/lib/email/core/failure.ts");
const migration = read("supabase/migrations/20261223070424_phase16_3_notification_announcement_email_automation.sql");
const rollback = read("supabase/rollback/20261223070424_phase16_3_notification_announcement_email_automation_rollback.sql");

test("Phase 16.3 notification, announcement and email handlers remain registered", () => {
  assert.match(handlers, /"notifications\.delivery": notificationDelivery/);
  assert.match(handlers, /"announcements\.publish": announcementPublish/);
  assert.match(handlers, /"email\.outbox": emailOutbox/);
  assert.doesNotMatch(handlers, /"reservations\.expire":|"temporary_files\.cleanup":|"reports\.triage":|"analytics\.refresh":/);
  assert.match(handlers, /Object\.freeze\(\{/);
});

test("notification handler dispatches from the canonical row without creating another inbox", () => {
  assert.match(handlers, /service_process_notification_delivery/);
  assert.match(migration, /after insert on public\.notifications/i);
  assert.match(migration, /'notification:' \|\| new\.id::text/);
  assert.match(migration, /private\.notification_delivery_process/);
  assert.match(migration, /on conflict \(notification_id\) do nothing/i);
  assert.doesNotMatch(migration, /create table\s+private\.(notifications|email_outbox_v2)/i);
});

test("announcement processing is bounded, idempotent and continues large audiences", () => {
  assert.match(handlers, /service_process_announcement_job/);
  assert.match(migration, /private\.announcement_process_batch\(p_announcement_id, 200\)/);
  assert.match(migration, /announcement-more:/);
  assert.match(migration, /announcement-wait:/);
  assert.match(migration, /29 days 23 hours/);
  assert.match(migration, /after insert or update on public\.announcements/i);
  assert.match(migration, /new\.revision::text/);
  assert.match(migration, /v_announcement\.status = 'published'/);
  assert.match(migration, /announcement-expire-wait:/);
  assert.match(migration, /new\.status = 'published' and new\.expires_at is not null/);
  assert.match(migration, /x\.status = 'published' and x\.expires_at is not null/);
  assert.match(migration, /elsif v_status = 'published' and v_expires is not null/);
  assert.match(migration, /where x\.status = 'processing'/);
});

test("email claims are fenced and concurrent workers use SKIP LOCKED", () => {
  assert.match(migration, /create or replace function private\.email_outbox_claim_v2/i);
  assert.match(migration, /for update skip locked/i);
  assert.match(migration, /lease_token = gen_random_uuid\(\)/);
  assert.match(migration, /lease_expires_at = clock_timestamp\(\) \+ interval '60 seconds'/);
  assert.match(migration, /durable delayed recovery run is created atomically/);
  assert.match(migration, /'email-lease:' \|\| v_claim\.claimed_id::text/);
  assert.match(delivery, /service_claim_email_outbox_v2/);
  assert.match(delivery, /p_lease_token: item\.lease_token/);
  assert.match(delivery, /service_finish_email_outbox_v2/);
});

test("email retry is capped and the next run is enqueued atomically", () => {
  assert.match(migration, /max_attempts smallint not null default 3/);
  assert.match(migration, /max_attempts between 1 and 5/);
  assert.match(migration, /attempt_count < v_row\.max_attempts/);
  assert.match(migration, /least\(300, 15 \* power\(2::numeric/);
  assert.match(migration, /email-retry:/);
  assert.match(migration, /return 'retry_scheduled'/);
  assert.match(failure, /isRetryableEmailFailureCode/);
  assert.match(failure, /smtp_timeout/);
  assert.match(worker, /candidate\.retryable === "boolean"/);
  const retryPolicy = failure.split("export function isRetryableEmailFailureCode")[1] ?? "";
  assert.doesNotMatch(retryPolicy, /smtp_auth_failed|smtp_rejected/);
});

test("the current preference is checked again before email claim and notification fan-out", () => {
  assert.match(migration, /not private\.notification_enabled\(n\.user_id, n\.category\)/);
  assert.match(migration, /not private\.notification_enabled\(v_notification\.user_id, v_notification\.category\)/);
  assert.match(migration, /preference_disabled/);
});

test("new database entry points are SECURITY INVOKER wrappers restricted to service_role", () => {
  for (const name of [
    "service_claim_email_outbox_v2",
    "service_finish_email_outbox_v2",
    "service_process_notification_delivery",
    "service_process_announcement_job",
  ]) {
    const re = new RegExp("create or replace function public\\." + name + "\\([\\s\\S]*?language sql\\s+security invoker");
    assert.match(migration, re, name + " must be SECURITY INVOKER");
    assert.match(migration, new RegExp("grant execute on function public\\." + name + "\\("), name + " grant");
    assert.match(migration, new RegExp("revoke all on function public\\." + name + "\\([^;]+ from public, anon, authenticated, service_role", "i"), name + " revoke");
  }
  assert.match(migration, /set search_path = ''/);
});

test("SMTP delivery remains isolated from Supabase Auth confirmation and reset mail", () => {
  assert.match(delivery, /service\.auth\.admin\.getUserById/);
  assert.match(delivery, /user\.email_confirmed_at/);
  assert.match(delivery, /sendTransactionalEmail/);
  assert.doesNotMatch(delivery, /auth\.admin\.(inviteUserByEmail|generateLink|updateUserById)/);
});

test("the old email cron remains compatible and the unified worker keeps CRON_SECRET", () => {
  const route = read("src/app/api/cron/email-delivery/route.ts");
  const workerRoute = read("src/app/api/cron/background-jobs/route.ts");
  assert.match(route, /authorizeCron/);
  assert.match(route, /processEmailOutbox\(3\)/);
  assert.match(workerRoute, /authorizeCron/);
  assert.match(workerRoute, /processBackgroundJobBatch\(10\)/);
});

test("only Phase 16.3 definitions are enabled; other Phase 16.4 jobs remain disabled", () => {
  assert.match(migration, /where job_key in \('notifications\.delivery', 'announcements\.publish', 'email\.outbox'\)/);
  assert.doesNotMatch(migration, /where job_key in \([^)]*reservations\.expire/);
  for (const key of ["reservations.expire", "temporary_files.cleanup", "reports.triage", "analytics.refresh"]) {
    assert.ok(!migration.includes("'" + key + "'"), key + " must not be enabled by this phase");
  }
});

test("rollback refuses to delete used job or email lease history", () => {
  assert.match(rollback, /phase16_3_rollback_blocked_job_history_exists/);
  assert.match(rollback, /phase16_3_rollback_blocked_email_lease_or_retry_exists/);
  assert.match(rollback, /drop trigger if exists notifications_background_delivery_job/);
  assert.match(rollback, /drop column if exists lease_token/);
});
