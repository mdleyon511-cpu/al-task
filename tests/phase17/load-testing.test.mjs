import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSharedLimiter } from "../../src/lib/auth/core/shared-rate-limit.ts";
import { readLoadConfig, STAGING_CONFIRMATION } from "../../scripts/load-test/config.mjs";
import { percentile, runLoadTest } from "../../scripts/load-test/run.mjs";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");

async function withServer(handler, run) {
  const server = createServer(handler);
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  try {
    await run("http://127.0.0.1:" + address.port);
  } finally {
    await new Promise((resolveClose, reject) => {
      server.close((error) => error ? reject(error) : resolveClose());
    });
  }
}

test("load-test configuration defaults to a small loopback-only read run", () => {
  const config = readLoadConfig({});
  assert.equal(config.environment, "local");
  assert.equal(config.baseUrl.origin, "http://127.0.0.1:3000");
  assert.deepEqual(config.paths, ["/"]);
  assert.equal(config.concurrency, 2);
  assert.equal(config.durationSeconds, 10);
  assert.equal(config.maxRequests, 100);
  assert.equal(config.cookie, null);
});

test("production targets, public remote hosts and direct Supabase endpoints are rejected", () => {
  assert.throws(() => readLoadConfig({ AL_TASK_LOAD_ENV: "production" }), /local.*staging/i);
  assert.throws(() => readLoadConfig({
    AL_TASK_LOAD_ENV: "local",
    AL_TASK_LOAD_BASE_URL: "https://al-task.example.com",
  }), /localhost/i);
  assert.throws(() => readLoadConfig({
    AL_TASK_LOAD_ENV: "local",
    AL_TASK_LOAD_BASE_URL: "https://project.supabase.co",
  }), /application host/i);
});

test("remote staging requires HTTPS, an exact allow-listed hostname and explicit isolation confirmation", () => {
  const base = {
    AL_TASK_LOAD_ENV: "staging",
    AL_TASK_LOAD_BASE_URL: "https://preview.example.test",
    AL_TASK_LOAD_ALLOWED_HOSTS: "preview.example.test",
  };
  assert.throws(() => readLoadConfig(base), /confirmation/i);
  assert.throws(() => readLoadConfig({
    ...base,
    AL_TASK_LOAD_CONFIRM_STAGING: STAGING_CONFIRMATION,
    AL_TASK_LOAD_ALLOWED_HOSTS: "other.example.test",
  }), /exactly match/i);
  assert.throws(() => readLoadConfig({
    ...base,
    AL_TASK_LOAD_CONFIRM_STAGING: STAGING_CONFIRMATION,
    AL_TASK_LOAD_BASE_URL: "http://preview.example.test",
  }), /HTTPS/i);

  const config = readLoadConfig({
    ...base,
    AL_TASK_LOAD_CONFIRM_STAGING: STAGING_CONFIRMATION,
  });
  assert.equal(config.environment, "staging");
  assert.equal(config.baseUrl.hostname, "preview.example.test");
});

test("remote and local workload ceilings are enforced before requests can start", () => {
  assert.throws(() => readLoadConfig({ AL_TASK_LOAD_CONCURRENCY: "21" }), /between 1 and 20/i);
  assert.throws(() => readLoadConfig({ AL_TASK_LOAD_DURATION_SECONDS: "61" }), /between 1 and 60/i);
  assert.throws(() => readLoadConfig({ AL_TASK_LOAD_MAX_REQUESTS: "2001" }), /between 1 and 2000/i);
  assert.throws(() => readLoadConfig({
    AL_TASK_LOAD_ENV: "staging",
    AL_TASK_LOAD_BASE_URL: "https://preview.example.test",
    AL_TASK_LOAD_ALLOWED_HOSTS: "preview.example.test",
    AL_TASK_LOAD_CONFIRM_STAGING: STAGING_CONFIRMATION,
    AL_TASK_LOAD_CONCURRENCY: "6",
  }), /between 1 and 5/i);
});

test("target paths reject query strings, fragments, protocol-relative and external URLs", () => {
  for (const path of ["/login?next=/admin", "/login#fragment", "//evil.example", "https://evil.example"]) {
    assert.throws(() => readLoadConfig({ AL_TASK_LOAD_PATHS: path }), /same-origin pathnames/i);
  }
});

test("percentile calculation interpolates p50, p95 and p99 without mutating the input", () => {
  const values = [9, 1, 5, 3, 7];
  assert.equal(percentile(values, 0.5), 5);
  assert.equal(percentile(values, 0.95), 8.6);
  assert.deepEqual(values, [9, 1, 5, 3, 7]);
  assert.equal(percentile([], 0.95), null);
});

test("bounded runner issues concurrent GET-only requests and reports latency/status metrics", async () => {
  let active = 0;
  let peakActive = 0;
  let receivedCookie = null;

  await withServer((request, response) => {
    assert.equal(request.method, "GET");
    receivedCookie = request.headers.cookie ?? null;
    active += 1;
    peakActive = Math.max(peakActive, active);
    setTimeout(() => {
      active -= 1;
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("ok");
    }, 10);
  }, async (origin) => {
    const config = readLoadConfig({
      AL_TASK_LOAD_BASE_URL: origin,
      AL_TASK_LOAD_PATHS: "/,/login",
      AL_TASK_LOAD_CONCURRENCY: "4",
      AL_TASK_LOAD_DURATION_SECONDS: "3",
      AL_TASK_LOAD_MAX_REQUESTS: "12",
      AL_TASK_LOAD_COOKIE: "qa_session=opaque-test-only",
    });
    const report = await runLoadTest(config);

    assert.equal(report.totalRequests, 12);
    assert.equal(report.successCount, 12);
    assert.equal(report.errorCount, 0);
    assert.equal(report.statusCounts["200"], 12);
    assert.equal(report.concurrency, 4);
    assert.ok(peakActive > 1);
    assert.equal(receivedCookie, "qa_session=opaque-test-only");
    assert.equal(JSON.stringify(report).includes("opaque-test-only"), false);
    assert.ok(report.latencyMs.p95 >= report.latencyMs.p50);
    assert.equal(report.thresholdsPassed, true);
  });
});

test("non-2xx responses are counted as failures without logging response bodies", async () => {
  await withServer((_request, response) => {
    response.writeHead(503, { "content-type": "text/plain" });
    response.end("private upstream diagnostic must not enter the report");
  }, async (origin) => {
    const config = readLoadConfig({
      AL_TASK_LOAD_BASE_URL: origin,
      AL_TASK_LOAD_PATHS: "/unavailable",
      AL_TASK_LOAD_CONCURRENCY: "1",
      AL_TASK_LOAD_DURATION_SECONDS: "2",
      AL_TASK_LOAD_MAX_REQUESTS: "3",
    });
    const report = await runLoadTest(config);
    assert.equal(report.totalRequests, 3);
    assert.equal(report.errorCount, 3);
    assert.deepEqual(report.errorCounts, { http_503: 3 });
    assert.equal(JSON.stringify(report).includes("private upstream diagnostic"), false);
  });
});

test("concurrent rate-limit calls preserve one shared bucket identity under an atomic RPC model", async () => {
  let state = 0;
  let queue = Promise.resolve();
  const limiter = createSharedLimiter(
    async (_name, args) => {
      let release;
      const previous = queue;
      queue = new Promise((resolveQueue) => { release = resolveQueue; });
      await previous;
      try {
        assert.match(args.p_bucket_hash, /^[0-9a-f]{64}$/);
        state += 1;
        return [{ allowed: state <= 8, retry_after_sec: state <= 8 ? 0 : 60 }];
      } finally {
        release();
      }
    },
    () => "phase17-load-test-secret-that-is-long-enough",
  );

  const results = await Promise.all(
    Array.from({ length: 40 }, () => limiter.hit("login:qa-user@example.test", 8, 60_000)),
  );
  assert.equal(results.filter((result) => result.ok).length, 8);
  assert.equal(results.filter((result) => !result.ok).length, 32);
  assert.equal(state, 40);
});

test("database and application retain the shared login limiter and its advisory-lock boundary", () => {
  const authFlows = read("src/lib/auth/core/flows.ts");
  const limiter = read("src/lib/auth/limiter.ts");
  const migration = read("supabase/migrations/20261223133925_phase17_3_shared_security_infrastructure.sql");

  assert.match(authFlows, /await deps\.limiter\.hit/);
  assert.match(limiter, /createSharedLimiter/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /private\.rate_limit_buckets/);
});

test("task reservations lock campaign rows before capacity checks and slot insertion", () => {
  const migration = read("supabase/migrations/20261105120800_business_functions.sql");
  const marker = "create or replace function public.reserve_task(";
  const start = migration.indexOf(marker);
  assert.ok(start >= 0, "reserve_task function exists");
  const end = migration.indexOf("$$;", start);
  assert.ok(end > start, "reserve_task function terminates");
  const body = migration.slice(start, end);

  const lock = body.indexOf("for update;");
  const staleRelease = body.indexOf("update public.task_reservations");
  const capacity = body.indexOf("private.campaign_held_slots");
  const insert = body.indexOf("insert into public.task_reservations");

  assert.ok(lock >= 0, "campaign row lock exists");
  assert.ok(staleRelease > lock, "stale reservation cleanup follows the campaign lock");
  assert.ok(capacity > staleRelease, "capacity is checked after the lock");
  assert.ok(insert > capacity, "reservation insert follows the capacity check");
  assert.match(body, /order by x/);
  assert.match(body, /submitted_count \+ private\.campaign_held_slots/);
  assert.match(body, /quantity_total/);
});

test("campaign launch preserves request-id replay handling and wallet transaction idempotency", () => {
  const migration = read("supabase/migrations/20261105120800_business_functions.sql");
  const marker = "create or replace function public.launch_campaign(";
  const start = migration.indexOf(marker);
  assert.ok(start >= 0, "launch_campaign function exists");
  const end = migration.indexOf("$$;", start);
  assert.ok(end > start, "launch_campaign function terminates");
  const body = migration.slice(start, end);

  assert.match(body, /where c\.id = p_request_id and c\.advertiser_id = v_uid/);
  assert.match(body, /if found then\s+return v_existing/);
  assert.match(body, /request_id_conflict/);
  assert.match(body, /'campaign_charge:' \|\| p_request_id::text/);
  assert.match(body, /insert into public\.campaigns \(\s*id,/);
  assert.match(body, /values \(\s*p_request_id,/);
});

test("notification delivery reuses the fenced, SKIP LOCKED background-job claim protocol", () => {
  const migration = read("supabase/migrations/20261223061640_phase16_2_job_execution_retry_dead_letter.sql");
  const worker = read("src/lib/background-jobs/worker.ts");
  const handlers = read("src/lib/background-jobs/handlers.ts");
  const marker = "create or replace function private.background_job_claim(";
  const start = migration.indexOf(marker);
  assert.ok(start >= 0, "background_job_claim function exists");
  const end = migration.indexOf("$function$;", start);
  assert.ok(end > start, "background_job_claim function terminates");
  const body = migration.slice(start, end);

  assert.match(body, /for update of r skip locked/i);
  assert.match(body, /d\.enabled/);
  assert.match(body, /lease_token = gen_random_uuid\(\)/);
  assert.match(worker, /service_claim_background_jobs/);
  assert.match(worker, /service_finish_background_job/);
  assert.match(handlers, /"notifications\.delivery": notificationDelivery/);
});

test("existing high-volume list reads remain bounded at the database and page layers", () => {
  const taskModel = read("src/lib/tasks/core/model.ts");
  const myTasks = read("src/app/(dashboard)/worker/my-tasks/page.tsx");
  const campaigns = read("src/app/(dashboard)/advertiser/campaigns/page.tsx");

  assert.match(taskModel, /PAGE_SIZE\s*=\s*20/);
  assert.match(taskModel, /p_limit:\s*PAGE_SIZE/);
  assert.match(myTasks, /\.limit\(50\)/);
  assert.match(campaigns, /\.limit\(100\)/);
});

test("the standard npm test command automatically includes Phase 17 load tests", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts.test, /tests\/phase17\/\*\.test\.mjs/);
});
