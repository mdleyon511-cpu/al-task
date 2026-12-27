import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readLoadConfig } from "../../scripts/load-test/config.mjs";
import { runLoadTest } from "../../scripts/load-test/run.mjs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("A.6.3 workflow installs real Chromium tooling ephemerally and runs the full local QA gate", () => {
  const workflow = read(".github/workflows/phase-a6.3-browser-beta.yml");
  for (const command of [
    "npm ci",
    "npm run qa:phase-a6.3-browser-beta",
    "npm audit --audit-level=high",
    "npm test",
    "npm run test:integration-helper",
    "npm run lint",
    "npm run typecheck",
    "npm run build",
    "npm install --no-save --no-package-lock esbuild playwright",
    "npx playwright install --with-deps chromium",
    "npm run test:browser",
    "npm run qa:production-smoke",
    "npm run qa:production-safety",
  ]) assert.ok(workflow.includes(command), "missing A.6.3 validation step: " + command);

  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.ok(workflow.includes("TEST_NODE_MODULES: ${{ github.workspace }}/node_modules"));
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_URL:\s*http:\/\/127\.0\.0\.1:54321/);
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:\s*example-publishable-key/);
  assert.doesNotMatch(workflow, /secrets\./i);
  assert.doesNotMatch(workflow, /SUPABASE_SERVICE_ROLE_KEY:|CRON_SECRET:|SMTP_PASSWORD:/i);
  assert.doesNotMatch(workflow, /vercel deploy|supabase db push|supabase migration up|next deploy/i);
  assert.match(workflow, /package\.json or package-lock\.json/);
});

test("A.6.3 production smoke covers public pages, private-route redirects and no-secret cron guards", () => {
  const smoke = read("scripts/qa/production-smoke.mjs");
  for (const route of [
    'path: "/"',
    'path: "/login"',
    'path: "/signup"',
    'path: "/forgot-password"',
    'path: "/reset-password"',
    'path: "/support"',
    'path: "/maintenance"',
    'path: "/robots.txt"',
    'path: "/sitemap.xml"',
  ]) assert.ok(smoke.includes(route), "missing public route smoke: " + route);

  for (const route of [
    '"/account"',
    '"/profile"',
    '"/worker"',
    '"/worker/tasks"',
    '"/advertiser"',
    '"/advertiser/campaigns"',
    '"/admin"',
  ]) assert.ok(smoke.includes(route), "missing signed-out authorization smoke: " + route);

  for (const route of [
    '"/api/cron/background-jobs"',
    '"/api/cron/email-delivery"',
    '"/api/cron/announcements"',
  ]) assert.ok(smoke.includes(route), "missing fail-closed cron smoke: " + route);

  assert.match(smoke, /redirect:\s*"manual"/);
  assert.match(smoke, /destination\.pathname !== "\/login"/);
  assert.match(smoke, /destination\.searchParams\.get\("next"\) !== path/);
  assert.match(smoke, /body\.byteLength > 1024 \* 1024/);
  assert.match(smoke, /response bodies, cookies, headers and production data are not recorded/i);
});

test("A.6.3 local performance profile remains localhost-only, GET-only and tightly bounded", () => {
  const smoke = read("scripts/qa/production-smoke.mjs");
  assert.match(smoke, /AL_TASK_LOAD_ENV:\s*"local"/);
  assert.match(smoke, /AL_TASK_LOAD_BASE_URL:\s*origin/);
  assert.match(smoke, /AL_TASK_LOAD_PATHS:\s*"\/,\/login,\/signup,\/support"/);
  assert.match(smoke, /AL_TASK_LOAD_CONCURRENCY:\s*"2"/);
  assert.match(smoke, /AL_TASK_LOAD_DURATION_SECONDS:\s*"15"/);
  assert.match(smoke, /AL_TASK_LOAD_MAX_REQUESTS:\s*"40"/);
  assert.match(smoke, /AL_TASK_LOAD_MAX_RESPONSE_BYTES:\s*String\(1024 \* 1024\)/);
  assert.match(smoke, /AL_TASK_LOAD_P95_BUDGET_MS:\s*"5000"/);
  assert.match(smoke, /method:\s*"GET"/);

  const config = readLoadConfig({
    AL_TASK_LOAD_ENV: "local",
    AL_TASK_LOAD_BASE_URL: "http://127.0.0.1:4179",
    AL_TASK_LOAD_PATHS: "/,/login,/signup,/support",
    AL_TASK_LOAD_CONCURRENCY: "2",
    AL_TASK_LOAD_DURATION_SECONDS: "15",
    AL_TASK_LOAD_MAX_REQUESTS: "40",
    AL_TASK_LOAD_TIMEOUT_MS: "10000",
    AL_TASK_LOAD_MAX_RESPONSE_BYTES: String(1024 * 1024),
    AL_TASK_LOAD_P95_BUDGET_MS: "5000",
    AL_TASK_LOAD_MAX_ERROR_RATE_PERCENT: "0",
  });
  assert.equal(config.environment, "local");
  assert.equal(config.concurrency, 2);
  assert.equal(config.durationSeconds, 15);
  assert.equal(config.maxRequests, 40);
  assert.equal(config.maxResponseBytes, 1024 * 1024);
  assert.throws(() => readLoadConfig({
    AL_TASK_LOAD_ENV: "production",
    AL_TASK_LOAD_BASE_URL: "https://al-task.example",
  }), /local' or 'staging'/);
  assert.throws(() => readLoadConfig({
    AL_TASK_LOAD_ENV: "local",
    AL_TASK_LOAD_BASE_URL: "https://al-task.example",
  }), /only localhost/);
});

test("A.6.3 load-test runner never performs write methods or follows redirects", async () => {
  const runner = read("scripts/load-test/run.mjs");
  assert.match(runner, /method:\s*"GET"/);
  assert.match(runner, /redirect:\s*"manual"/);
  assert.doesNotMatch(runner, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
  assert.match(runner, /config\.maxResponseBytes/);
  assert.match(runner, /config\.p95BudgetMs/);
  assert.match(runner, /config\.maxErrorRatePercent/);

  let requests = 0;
  const fakeFetch = async () => {
    requests += 1;
    return new Response("ok", { status: 200 });
  };
  const report = await runLoadTest({
    environment: "local",
    baseUrl: new URL("http://127.0.0.1:4179"),
    paths: ["/"],
    concurrency: 2,
    durationSeconds: 1,
    maxRequests: 7,
    timeoutMs: 1000,
    maxResponseBytes: 1024,
    cookie: null,
    p95BudgetMs: 5000,
    maxErrorRatePercent: 0,
  }, fakeFetch);
  assert.equal(requests, 7);
  assert.equal(report.totalRequests, 7);
  assert.equal(report.errorCount, 0);
  assert.equal(report.thresholdsPassed, true);
});

test("A.6.3 synthetic beta matrix documents tested personas and untested release boundaries", () => {
  const matrix = read("docs/audits/phase-a6.3-synthetic-beta-matrix.md");
  for (const label of [
    "Signed-out visitor",
    "Signed-out protected-route visitor",
    "Synthetic Worker network-account user",
    "Worker task lifecycle authorization",
    "Advertiser dashboard authorization",
    "Admin without a role assignment",
    "Cron caller without a secret",
    "Financial and settlement paths",
  ]) assert.ok(matrix.includes(label), "missing beta scenario: " + label);
  assert.match(matrix, /synthetic fixtures only/i);
  assert.match(matrix, /no authenticated test users are created/i);
  assert.match(matrix, /not a hosted Supabase or Production test/i);
  assert.match(matrix, /Production remains NO-GO/i);
});

test("A.6.3 route smoke strips privileged credentials and targets loopback only", () => {
  const smoke = read("scripts/qa/production-smoke.mjs");
  for (const name of ["CRON_SECRET", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN"]) {
    assert.ok(smoke.includes("delete serverEnv." + name), "missing server credential isolation: " + name);
  }
  assert.match(smoke, /HOSTNAME:\s*"127\.0\.0\.1"/);
  assert.match(smoke, /supabaseMock\.listen\(supabaseMockPort, "127\.0\.0\.1"/);
  assert.match(smoke, /const origin = "http:\/\/127\.0\.0\.1:"/);
  assert.doesNotMatch(smoke, /https:\/\/[a-z0-9-]+\.supabase\.co/);
});

test("A.6.3 test contract is registered in the project scripts", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(
    pkg.scripts["qa:phase-a6.3-browser-beta"],
    "node --test tests/security/phase-a6.3-browser-beta.test.mjs",
  );
  assert.equal(pkg.scripts["test:browser"],
    "node --test tests/dashboard/browser/*.browser.test.mjs tests/networks/browser/*.browser.test.mjs");
});
