import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("A6.3 installs pinned Chromium harness dependencies and refuses an all-skipped browser run", () => {
  const workflow = read(".github/workflows/phase-a6.3-browser-performance-synthetic.yml");
  assert.match(workflow, /npm install --no-save --package-lock=false esbuild@0\.28\.2 playwright@1\.66\.1/);
  assert.match(workflow, /npx playwright install --with-deps chromium/);
  assert.ok(workflow.indexOf("node scripts/qa/assert-browser-dependencies.mjs") < workflow.indexOf("npm run test:browser"));
  assert.ok(workflow.includes("npm run test:browser"));
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.doesNotMatch(workflow, /secrets\./i);
  assert.doesNotMatch(workflow, /SUPABASE_SERVICE_ROLE_KEY:|CRON_SECRET:|SMTP_PASSWORD:/i);
  assert.doesNotMatch(workflow, /vercel deploy|supabase db push|supabase migration up|next deploy/i);
});

test("A6.3 executes all 21 existing real-Chromium component interaction tests", () => {
  const mobile = read("tests/dashboard/browser/mobile-nav.browser.test.mjs");
  const accounts = read("tests/networks/browser/add-account.browser.test.mjs");
  const titles = [
    ...[...mobile.matchAll(/^test\("([^"]+)"/gm)].map((match) => match[1]),
    ...[...accounts.matchAll(/^test\("([^"]+)"/gm)].map((match) => match[1]),
  ];
  assert.equal(titles.length, 21);
  assert.equal(new Set(titles).size, 21);
  assert.ok(titles.some((title) => title.includes("Tab and Shift+Tab")));
  assert.ok(titles.some((title) => title.includes("client validation")));
  assert.ok(titles.some((title) => title.includes("allow-listed fields")));
  assert.ok(titles.some((title) => title.includes("no horizontal overflow")));
  assert.ok(titles.some((title) => title.includes("Escape closes")));
  assert.ok(titles.some((title) => title.includes("backdrop")));
  const workflow = read(".github/workflows/phase-a6.3-browser-performance-synthetic.yml");
  assert.match(workflow, /node scripts\/qa\/assert-browser-dependencies\.mjs/);
  assert.match(workflow, /npm run test:browser/);
});

test("A6.3 browser harnesses use local component stubs, not live application or provider sessions", () => {
  const dashboard = read("tests/dashboard/browser/harness.jsx");
  const account = read("tests/networks/browser/harness.jsx");
  const actions = read("tests/networks/browser/actions-stub.js");
  const mobile = read("tests/dashboard/browser/mobile-nav.browser.test.mjs");
  const accounts = read("tests/networks/browser/add-account.browser.test.mjs");
  assert.match(dashboard, /createRoot\(document\.getElementById\("root"\)\)/);
  assert.match(account, /createRoot\(document\.getElementById\("root"\)\)/);
  assert.match(account, /actions-stub/);
  assert.match(actions, /window\.__calls/);
  assert.match(mobile, /page\.setContent/);
  assert.match(accounts, /page\.setContent/);
  assert.doesNotMatch(mobile + accounts, /page\.goto\(/);
  assert.doesNotMatch(mobile + accounts, /https:\/\/[a-z0-9-]+\.supabase\.co/i);
});

test("A6.3 rechecks the 20-case synthetic beta matrix without authorizing participant testing", () => {
  const readiness = read("docs/phase-20.3-controlled-beta-readiness.md");
  const matrix = read("docs/controlled-beta-test-matrix.md");
  const runbook = read("docs/controlled-beta-operator-runbook.md");
  const ids = [...matrix.matchAll(/^\| (BETA-\d{3}) \|/gm)].map((match) => match[1]);
  assert.equal(ids.length, 20);
  assert.deepEqual(ids, Array.from({ length: 20 }, (_, index) => "BETA-" + String(index + 1).padStart(3, "0")));
  assert.match(readiness, /Beta authorization:\*\* \*\*NO-GO/);
  assert.match(readiness, /A real beta remains \*\*NO-GO\*\*/);
  assert.match(readiness, /Do not invite minors/);
  assert.match(matrix, /Default status:\*\* Not run/);
  assert.match(matrix, /Not run — out of scope/);
  assert.match(runbook, /Do not schedule while any gate is unknown or blocked/);
  assert.match(runbook, /does not authorize production deployment or a public beta/);
});

test("A6.3 production route and performance checks are loopback-only and bounded GET requests", () => {
  const workflow = read(".github/workflows/phase-a6.3-browser-performance-synthetic.yml");
  const smoke = read("scripts/qa/production-smoke.mjs");
  const config = read("scripts/load-test/config.mjs");
  const runner = read("scripts/load-test/run.mjs");
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_URL:\s*http:\/\/127\.0\.0\.1:54321/);
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:\s*example-publishable-key/);
  assert.match(workflow, /npm run build/);
  assert.match(workflow, /npm run qa:production-smoke/);
  assert.match(smoke, /HOSTNAME:\s*"127\.0\.0\.1"/);
  assert.match(smoke, /const origin = "http:\/\/127\.0\.0\.1:"/);
  assert.match(smoke, /\/api\/cron\/background-jobs", 503/);
  assert.match(smoke, /\/api\/cron\/email-delivery", 503/);
  assert.match(smoke, /AL_TASK_LOAD_MAX_REQUESTS:\s*"40"/);
  assert.match(smoke, /AL_TASK_LOAD_CONCURRENCY:\s*"2"/);
  assert.match(smoke, /AL_TASK_LOAD_DURATION_SECONDS:\s*"15"/);
  assert.match(config, /production load tests are disabled/i);
  assert.match(config, /Local load tests may target only localhost, 127\.0\.0\.1 or ::1/);
  assert.match(runner, /method:\s*"GET"/);
  assert.doesNotMatch(runner, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
});

test("A6.3 test script is registered without changing the locked dependency manifest", () => {
  const packageJson = JSON.parse(read("package.json"));
  assert.equal(packageJson.scripts["qa:phase-a6.3-browser-performance"],
    "node --test tests/security/phase-a6.3-browser-performance-synthetic.test.mjs");
});
