import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (file) => readFile(new URL("../../" + file, import.meta.url), "utf8");

test("Phase 19.3 exposes separate browser and production-smoke commands", async () => {
  const pkg = JSON.parse(await read("package.json"));
  assert.match(pkg.scripts["test:browser"], /tests\/dashboard\/browser\/\*\.browser\.test\.mjs/);
  assert.match(pkg.scripts["test:browser"], /tests\/networks\/browser\/\*\.browser\.test\.mjs/);
  assert.equal(pkg.scripts["qa:production-smoke"], "node scripts/qa/production-smoke.mjs");
  assert.match(pkg.scripts.test, /tests\/phase19\/\*\.test\.mjs/);
});

test("CI installs pinned Playwright tooling, Chromium and fails instead of silently skipping browser tests", async () => {
  const workflow = await read(".github/workflows/phase10-checks.yml");
  assert.match(workflow, /browser:\s*\n\s+needs: validate/);
  assert.match(workflow, /esbuild@0\.28\.2 playwright@1\.66\.1/);
  assert.match(workflow, /npx playwright install chromium --with-deps/);
  assert.match(workflow, /node scripts\/qa\/assert-browser-dependencies\.mjs/);
  assert.match(workflow, /npm run test:browser/);
  const guard = await read("scripts/qa/assert-browser-dependencies.mjs");
  assert.match(guard, /\["esbuild", "playwright", "react-dom\/client"\]/);
  assert.match(guard, /require\.resolve\(name\)/);
  assert.match(guard, /chromium\.executablePath\(\)/);
  assert.match(guard, /await access\(executable/);
});

test("the real-browser test suites cover navigation keyboard behavior and responsive account dialogs", async () => {
  const nav = await read("tests/dashboard/browser/mobile-nav.browser.test.mjs");
  const accounts = await read("tests/networks/browser/add-account.browser.test.mjs");
  for (const pattern of [
    /Tab and Shift\+Tab/,
    /Escape closes/,
    /focus returns/,
    /aria-expanded/,
  ]) assert.match(nav, pattern);
  for (const pattern of [
    /Add dialog/,
    /client validation/,
    /valid submission/,
    /no horizontal overflow at 320 \/ 390 \/ 768 \/ 1280 px/,
  ]) assert.match(accounts, pattern);
});

test("production smoke starts the built app only on loopback and checks public/auth and protected cron routes", async () => {
  const script = await read("scripts/qa/production-smoke.mjs");
  assert.match(script, /127\.0\.0\.1/);
  assert.match(script, /AL_TASK_QA_SUPABASE_MOCK_PORT/);
  assert.match(script, /supabaseMockPort = configuredSupabaseMockPort === undefined \? 0 : Number\(configuredSupabaseMockPort\)/);
  assert.match(script, /supabaseMockPort !== 0 && supabaseMockPort < 1024/);
  assert.match(script, /\/rest\/v1\/site_settings/);
  assert.match(script, /\/auth\/v1\/user/);
  assert.match(script, /supabaseMock\.listen\(supabaseMockPort, "127\.0\.0\.1"/);
  assert.match(script, /NEXT_PUBLIC_SUPABASE_URL: "http:\/\/127\.0\.0\.1:" \+ mockAddress\.port/);
  assert.match(script, /next",\s*"dist",\s*"bin",\s*"next"/);
  assert.match(script, /\/login/);
  assert.match(script, /\/signup/);
  assert.match(script, /\/api\/cron\/background-jobs/);
  assert.match(script, /\/api\/cron\/email-delivery/);
  assert.match(script, /checkRoute\("\/api\/cron\/background-jobs", 503\)/);
  assert.match(script, /checkRoute\("\/api\/cron\/email-delivery", 503\)/);
  assert.match(script, /response\.arrayBuffer\(\)/);
  assert.match(script, /body\.byteLength > 1024 \* 1024/);
  assert.doesNotMatch(script, /response\.body\?\.cancel\(\)/);
  assert.match(script, /no-store/);
  assert.match(script, /delete serverEnv\.CRON_SECRET/);
  assert.match(script, /delete serverEnv\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(script, /delete serverEnv\.SUPABASE_ACCESS_TOKEN/);
  assert.doesNotMatch(script, /SUPABASE_SERVICE_ROLE_KEY\s*:/);
});

test("production smoke uses the existing bounded GET-only runner with an explicit local p95 and error budget", async () => {
  const script = await read("scripts/qa/production-smoke.mjs");
  const runner = await read("scripts/load-test/run.mjs");
  assert.match(script, /AL_TASK_LOAD_ENV:\s*"local"/);
  assert.match(script, /AL_TASK_LOAD_CONCURRENCY:\s*"2"/);
  assert.match(script, /AL_TASK_LOAD_MAX_REQUESTS:\s*"40"/);
  assert.match(script, /AL_TASK_LOAD_P95_BUDGET_MS:\s*"5000"/);
  assert.match(script, /AL_TASK_LOAD_MAX_ERROR_RATE_PERCENT:\s*"0"/);
  assert.match(script, /runLoadTest\(config\)/);
  assert.match(script, /loadReport\.errorCount !== 0/);
  assert.match(runner, /method:\s*"GET"/);
  assert.doesNotMatch(runner, /method:\s*"(?:POST|PUT|PATCH|DELETE)"/i);
});

test("production smoke runs after the production build using loopback Supabase placeholders only", async () => {
  const workflow = await read(".github/workflows/phase10-checks.yml");
  const buildAt = workflow.indexOf("run: npm run build");
  const smokeAt = workflow.indexOf("run: npm run qa:production-smoke");
  assert.ok(buildAt >= 0 && smokeAt > buildAt, "production smoke follows the production build");
  assert.equal((workflow.match(/NEXT_PUBLIC_SUPABASE_URL: http:\/\/127\.0\.0\.1:54321/g) ?? []).length, 2);
  assert.doesNotMatch(workflow, /SUPABASE_SERVICE_ROLE_KEY|CRON_SECRET:/);
});
