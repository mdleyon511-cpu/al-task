import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { authorizeCron, timingSafeEqualStr } from "../../src/lib/notifications/core/cron.ts";
import { logOperationalEvent } from "../../src/lib/observability/logger.ts";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("A5.6: cron authorization fails closed for missing, short and incorrect secrets", () => {
  assert.deepEqual(authorizeCron(null, undefined), { ok: false, status: 503 });
  assert.deepEqual(authorizeCron("Bearer anything", "short"), { ok: false, status: 503 });
  assert.deepEqual(authorizeCron(null, "a-valid-secret-with-more-than-16-chars"), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron("Bearer wrong-secret-value", "a-valid-secret-with-more-than-16-chars"), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron("bearer a-valid-secret-with-more-than-16-chars", "a-valid-secret-with-more-than-16-chars"), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron("Bearer a-valid-secret-with-more-than-16-chars ", "a-valid-secret-with-more-than-16-chars"), { ok: false, status: 401 });
});

test("A5.6: cron bearer comparison accepts only exact matching values", () => {
  assert.equal(timingSafeEqualStr("same-secret-value", "same-secret-value"), true);
  assert.equal(timingSafeEqualStr("same-secret-value", "same-secret-value-x"), false);
  assert.equal(timingSafeEqualStr("short", "longer-value"), false);
  const secret = "a-valid-secret-with-more-than-16-chars";
  assert.deepEqual(authorizeCron("Bearer " + secret, secret), { ok: true });
});

test("A5.6: operational logger emits only allow-listed structured metadata", () => {
  const lines = [];
  const previous = console.error;
  console.error = (line) => lines.push(String(line));
  try {
    logOperationalEvent("error", "announcement_scheduler_failed", {
      route: "/api/cron/announcements?token=bearer-secret-value",
      routeType: "route",
      method: "GET",
      outcome: "failed",
      failureCode: "provider response contains smtp-password-value",
    });
  } finally {
    console.error = previous;
  }
  assert.equal(lines.length, 1);
  const event = JSON.parse(lines[0]);
  assert.equal(event.event, "announcement_scheduler_failed");
  assert.equal(event.route, undefined);
  assert.equal(event.routeType, "route");
  assert.equal(event.method, "GET");
  assert.equal(event.outcome, "failed");
  assert.equal(event.failureCode, undefined);
  assert.doesNotMatch(lines[0], /bearer-secret-value|smtp-password-value|provider response/i);
});

test("A5.6: announcements cron logs a fixed safe failure code, never the thrown error message", () => {
  const route = read("src/app/api/cron/announcements/route.ts");
  const auth = route.indexOf("authorizeCron(");
  const scheduler = route.indexOf("runScheduler(");
  const catchBlock = route.slice(route.indexOf("} catch {"));
  assert.ok(auth >= 0 && scheduler > auth, "CRON_SECRET must be checked before the scheduler");
  assert.match(catchBlock, /logOperationalEvent\("error", "announcement_scheduler_failed"/);
  assert.match(catchBlock, /failureCode: "scheduler_failed"/);
  assert.match(catchBlock, /Cache-Control/);
  assert.doesNotMatch(route, /e instanceof Error|error\.message|\.stack|console\.(error|warn)\([^)]*e\./);
});

test("A5.6: email and background-job routes authenticate before bounded work and never log raw exceptions", () => {
  const email = read("src/app/api/cron/email-delivery/route.ts");
  const background = read("src/app/api/cron/background-jobs/route.ts");
  for (const [name, route, operation] of [
    ["email", email, "processEmailOutbox(3)"],
    ["background", background, "processBackgroundJobBatch(10)"],
  ]) {
    assert.ok(route.indexOf("authorizeCron") >= 0);
    assert.ok(route.indexOf("authorizeCron") < route.indexOf(operation), name + " must authorize before work");
    assert.match(route, /Cache-Control/);
    assert.doesNotMatch(route, /e instanceof Error|error\.message|\.stack|request\.json|request\.formData/);
  }
  assert.match(email, /email delivery batch failed/);
  assert.match(background, /background job worker batch failed/);
});

test("A5.6: Admin integration health is same-origin, verified-Admin-only and rate limited", () => {
  const route = read("src/app/api/admin/integrations/health/route.ts");
  assert.match(route, /request\.headers\.get\("origin"\)/);
  assert.match(route, /x-al-task-action/);
  assert.match(route, /new URL\(origin\)\.origin !== new URL\(request\.url\)\.origin/);
  assert.match(route, /supabase\.auth\.getUser\(\)/);
  assert.match(route, /user\.email_confirmed_at/);
  assert.match(route, /permissions\.has\("email\.smtp_manage"\)/);
  assert.match(route, /limiter\.hit/);
  assert.match(route, /runIntegrationHealth\(supabase, user\.id\)/);
  assert.match(route, /Cache-Control/);
  assert.doesNotMatch(route, /request\.json|request\.formData|providerUrl|body\.url|body\.key/);
});

test("A5.6: provider health probes use fixed GET URLs, reject redirects and enforce bounded timeouts", () => {
  const health = read("src/lib/integrations/health.ts");
  assert.match(health, /method: "GET"/);
  assert.match(health, /redirect: "error"/);
  assert.match(health, /cache: "no-store"/);
  assert.match(health, /setTimeout\(\(\) => controller\.abort\(\), 3_500\)/);
  assert.match(health, /timeoutMs = 8_000/);
  assert.match(health, /INTEGRATION_NETWORK_ERROR/);
  assert.match(health, /INTEGRATION_INVALID_RESPONSE/);
  assert.doesNotMatch(health, /request\.url|request\.json|new URL\(.*body|console\.(log|error)\(.*error\.message/);
});

test("A5.6: request error persistence stores safe metadata only and degrades through the safe logger", () => {
  const server = read("src/lib/observability/server.ts");
  assert.match(server, /safeRoute\(context\.routePath\)/);
  assert.match(server, /safeErrorName\(error instanceof Error \? error\.name/);
  assert.match(server, /p_route_path: route/);
  assert.match(server, /p_route_type: routeType/);
  assert.match(server, /p_error_name: errorName/);
  assert.match(server, /p_error_digest: digest/);
  assert.match(server, /platform_error_store_unavailable/);
  assert.match(server, /failureCode: "error_store_unavailable"/);
  assert.doesNotMatch(server, /error\.message|error\.stack|request\.headers|request\.url|p_error_message|p_error_stack/);
});

test("A5.6: instrumentation avoids loading Node-only telemetry code in Edge runtime", () => {
  const instrumentation = read("src/instrumentation.ts");
  assert.match(instrumentation, /process\.env\.NEXT_RUNTIME !== "nodejs"/);
  assert.ok(instrumentation.indexOf("NEXT_RUNTIME") < instrumentation.indexOf('import("./lib/observability/server")'));
  assert.match(instrumentation, /await recordRequestError\(error, request, context\)/);
});

test("A5.6: monitoring RPC is aggregated, permission-guarded and omits payloads, object paths and leases", () => {
  const migration = read("supabase/migrations/20261223084921_phase16_5_system_monitoring_backup_recovery.sql");
  assert.match(migration, /private\.admin_background_jobs_health\(\)/);
  assert.match(migration, /private\.require_admin_permission\('background_jobs\.view'\)/);
  assert.match(migration, /'queue_lag_seconds'/);
  assert.match(migration, /'expired_leases'/);
  assert.match(migration, /'attempts_24h'/);
  assert.match(migration, /'recent_failures'/);
  assert.doesNotMatch(migration, /'payload'\s*,\s*r\.payload/i);
  assert.doesNotMatch(migration, /'object_path'\s*,\s*q\.object_path/i);
  assert.doesNotMatch(migration, /'lease_token'\s*,|'worker_id'\s*,/i);
});

test("A5.6: monitoring page is observational and the runbook does not claim backup restore verification", () => {
  const page = read("src/app/admin/background-jobs/page.tsx");
  const docs = read("docs/phase-16.5-system-monitoring-backup-recovery.md");
  assert.match(page, /This page reads operational state; it does not run the worker/);
  assert.match(page, /Not restore-verified/);
  assert.match(docs, /has \*\*\*not\*\*\* been performed|has \*\*not\*\* been performed/i);
  assert.match(docs, /Never test restore against the live production project/i);
  assert.match(docs, /written in plaintext/i);
});

test("A5.6: scheduler activation remains separate from code and secrets are not exposed to the browser", () => {
  const docs = read("docs/phase-15.3-support-campaign-notification-emails.md");
  const monitoringDocs = read("docs/phase-16.5-system-monitoring-backup-recovery.md");
  const example = read("docs/phase-08-vercel-cron.example.json");
  const cronHelper = read("src/lib/notifications/core/cron.ts");
  assert.match(docs, /A deployment schedule is intentionally not added to.{0,30}vercel\.json/i);
  assert.match(monitoringDocs, /External scheduler configuration is not part of this migration/i);
  assert.match(example, /\/api\/cron\/announcements/);
  assert.match(cronHelper, /CRON_SECRET/);
  assert.doesNotMatch(cronHelper, /NEXT_PUBLIC_CRON_SECRET|localStorage|document\.cookie/);
});

test("A5.6: the new regression suite runs in the regular Node test command", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts.test, /tests\/security\/\*\.test\.mjs/);
});
