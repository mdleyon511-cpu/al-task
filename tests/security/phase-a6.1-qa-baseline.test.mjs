import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("A6.1 workflow runs the complete read-only quality and release-safety baseline", () => {
  const workflow = read(".github/workflows/phase-a6.1-qa-baseline.yml");
  for (const command of [
    "npm ci",
    "npm audit --audit-level=high",
    "npm test",
    "npm run test:integration-helper",
    "npm run lint",
    "npm run typecheck",
    "npm run build",
    "npm run qa:production-smoke",
    "npm run qa:production-safety",
  ]) assert.ok(workflow.includes(command), "missing A6.1 QA step: " + command);
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.match(workflow, /timeout-minutes:\s*40/);
  assert.doesNotMatch(workflow, /secrets\./i);
  assert.doesNotMatch(workflow, /SUPABASE_SERVICE_ROLE_KEY:|CRON_SECRET:|SMTP_PASSWORD:/i);
  assert.doesNotMatch(workflow, /vercel deploy|supabase db push|supabase migration up|next deploy/i);
});

test("A6.1 build and route smoke use only local fake Supabase values", () => {
  const workflow = read(".github/workflows/phase-a6.1-qa-baseline.yml");
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_URL:\s*http:\/\/127\.0\.0\.1:54321/);
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:\s*example-publishable-key/);
  const smoke = read("scripts/qa/production-smoke.mjs");
  assert.match(smoke, /createServer/);
  assert.match(smoke, /supabaseMock\.listen\(supabaseMockPort, "127\.0\.0\.1"/);
  assert.match(smoke, /HOSTNAME:\s*"127\.0\.0\.1"/);
  assert.match(smoke, /NEXT_PUBLIC_SUPABASE_URL:\s*"http:\/\/127\.0\.0\.1:" \+ supabaseMockPort/);
  assert.match(smoke, /delete serverEnv\.CRON_SECRET/);
  assert.match(smoke, /delete serverEnv\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(smoke, /delete serverEnv\.SUPABASE_ACCESS_TOKEN/);
  assert.match(smoke, /const cronRoutes = \[/);
  assert.match(smoke, /"\/api\/cron\/background-jobs"/);
  assert.match(smoke, /"\/api\/cron\/email-delivery"/);
  assert.match(smoke, /"\/api\/cron\/announcements"/);
  assert.match(smoke, /checkRoute\(path, 503, \{ html: false \}\)/);
  assert.match(smoke, /const origin = "http:\/\/127\.0\.0\.1:"/);
  assert.doesNotMatch(smoke, /https:\/\/[a-z0-9-]+\.supabase\.co/);
});

test("A6.1 smoke/performance profile is capped and GET-only", () => {
  const smoke = read("scripts/qa/production-smoke.mjs");
  assert.match(smoke, /AL_TASK_LOAD_PATHS:\s*"\/,\/login,\/signup,\/support"/);
  assert.match(smoke, /AL_TASK_LOAD_CONCURRENCY:\s*"2"/);
  assert.match(smoke, /AL_TASK_LOAD_DURATION_SECONDS:\s*"15"/);
  assert.match(smoke, /AL_TASK_LOAD_MAX_REQUESTS:\s*"40"/);
  assert.match(smoke, /AL_TASK_LOAD_MAX_RESPONSE_BYTES:\s*String\(1024 \* 1024\)/);
  assert.match(smoke, /AL_TASK_LOAD_P95_BUDGET_MS:\s*"5000"/);
  assert.match(smoke, /method:\s*"GET"/);
  assert.match(smoke, /redirect:\s*"manual"/);
  assert.match(smoke, /body\.byteLength > 1024 \* 1024/);
  assert.match(smoke, /response bodies, cookies, headers and production data are not recorded/i);
});

test("A6.1 existing release preflight remains manual, main-only and non-mutating", () => {
  const workflow = read(".github/workflows/release-preflight.yml");
  const safety = read("scripts/release/production-safety.mjs");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /environment:\s*\n\s+name:\s*\$\{\{\s*inputs\.target\s*\}\}/);
  assert.match(workflow, /ref:\s*\$\{\{\s*github\.sha\s*\}\}/);
  assert.match(workflow, /npm run qa:release-preflight/);
  assert.match(safety, /no deployment or database operation was performed/i);
  assert.doesNotMatch(workflow, /vercel deploy|supabase db push|supabase migration up|next deploy/i);
});

test("A6.1 standard test script includes new security regression suites", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts.test, /tests\/security\/\*\.test\.mjs/);
  assert.equal(pkg.scripts["qa:phase-a6.1-qa-baseline"], "node --test tests/security/phase-a6.1-qa-baseline.test.mjs");
});
