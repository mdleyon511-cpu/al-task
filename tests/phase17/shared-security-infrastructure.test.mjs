import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSharedLimiter } from "../../src/lib/auth/core/shared-rate-limit.ts";
import {
  createChallenge,
  __peekAnswerForTests,
  verifyChallengeWithStore,
  CAPTCHA_TTL_MS,
} from "../../src/lib/auth/core/captcha.ts";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const SECRET = "phase17-shared-limiter-test-secret-0123456789";

test("shared limiter sends only a keyed digest, never the raw bucket key", async () => {
  const calls = [];
  const limiter = createSharedLimiter(async (name, args) => {
    calls.push({ name, args });
    return [{ allowed: true, retry_after_sec: 0 }];
  }, () => SECRET);

  const result = await limiter.hit("signup-email:worker@example.test", 3, 60_000);
  assert.deepEqual(result, { ok: true, retryAfterSec: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "service_hit_rate_limit");
  assert.equal(calls[0].args.p_bucket_hash, createHmac("sha256", SECRET).update("signup-email:worker@example.test").digest("hex"));
  assert.equal(calls[0].args.p_limit, 3);
  assert.equal(calls[0].args.p_window_ms, 60_000);
  assert.equal(JSON.stringify(calls[0]).includes("worker@example.test"), false);
});

test("shared limiter preserves blocked outcomes and a safe retry interval", async () => {
  const limiter = createSharedLimiter(async () => [{ allowed: false, retry_after_sec: 17 }], () => SECRET);
  assert.deepEqual(await limiter.hit("login:203.0.113.9", 10, 60_000), { ok: false, retryAfterSec: 17 });
});

test("shared limiter fails closed when its database RPC is unavailable", async () => {
  let logged = 0;
  const limiter = createSharedLimiter(async () => { throw new Error("database details must not escape"); }, () => SECRET, () => { logged += 1; });
  assert.deepEqual(await limiter.hit("login:person@example.test", 10, 60_000), { ok: false, retryAfterSec: 30 });
  assert.equal(logged, 1);
});

test("shared limiter rejects invalid limits without calling the database", async () => {
  let calls = 0;
  const limiter = createSharedLimiter(async () => { calls += 1; return [{ allowed: true, retry_after_sec: 0 }]; }, () => SECRET);
  assert.equal((await limiter.hit("test", 0, 60_000)).ok, false);
  assert.equal((await limiter.hit("test", 1, 1)).ok, false);
  assert.equal((await limiter.hit("", 1, 60_000)).ok, false);
  assert.equal(calls, 0);
});

test("shared limiter fails closed if the HMAC secret is missing", async () => {
  let calls = 0;
  const limiter = createSharedLimiter(async () => { calls += 1; return [{ allowed: true, retry_after_sec: 0 }]; }, () => "");
  assert.deepEqual(await limiter.hit("login:test", 10, 60_000), { ok: false, retryAfterSec: 30 });
  assert.equal(calls, 0);
});

test("a shared CAPTCHA nonce is accepted once and replayed challenges are rejected", async () => {
  const challenge = createChallenge(SECRET);
  const answer = String(__peekAnswerForTests(SECRET, challenge.sealed));
  const consumed = new Set();
  const store = {
    async consume(nonce) {
      if (consumed.has(nonce)) return "replayed";
      consumed.add(nonce);
      return "consumed";
    },
  };

  assert.deepEqual(await verifyChallengeWithStore(SECRET, challenge.sealed, answer, store), { ok: true });
  assert.deepEqual(await verifyChallengeWithStore(SECRET, challenge.sealed, answer, store), { ok: false, reason: "replayed" });
  assert.equal(consumed.size, 1);
});

test("a wrong CAPTCHA answer still consumes the nonce", async () => {
  const challenge = createChallenge(SECRET);
  const answer = String(__peekAnswerForTests(SECRET, challenge.sealed));
  const consumed = new Set();
  const store = {
    async consume(nonce) {
      if (consumed.has(nonce)) return "replayed";
      consumed.add(nonce);
      return "consumed";
    },
  };
  const wrong = String(Number(answer) + 1);
  assert.deepEqual(await verifyChallengeWithStore(SECRET, challenge.sealed, wrong, store), { ok: false, reason: "wrong" });
  assert.deepEqual(await verifyChallengeWithStore(SECRET, challenge.sealed, answer, store), { ok: false, reason: "replayed" });
});

test("CAPTCHA verification fails closed when the shared nonce store is unavailable", async () => {
  const challenge = createChallenge(SECRET);
  const answer = String(__peekAnswerForTests(SECRET, challenge.sealed));
  const store = { async consume() { return "unavailable"; } };
  assert.deepEqual(await verifyChallengeWithStore(SECRET, challenge.sealed, answer, store), { ok: false, reason: "unavailable" });
});

test("expired CAPTCHA challenges are rejected before reaching the shared nonce store", async () => {
  const now = Date.now();
  const challenge = createChallenge(SECRET, now);
  let calls = 0;
  const store = { async consume() { calls += 1; return "consumed"; } };
  const answer = String(__peekAnswerForTests(SECRET, challenge.sealed));
  assert.deepEqual(
    await verifyChallengeWithStore(SECRET, challenge.sealed, answer, store, now + CAPTCHA_TTL_MS),
    { ok: false, reason: "expired" },
  );
  assert.equal(calls, 0);
});

test("all application rate-limit gates await the asynchronous shared limiter", () => {
  const files = [
    "src/lib/common/core/flow.ts",
    "src/lib/networks/core/flows.ts",
    "src/lib/campaigns/core/flows.ts",
    "src/lib/content/core/flows.ts",
    "src/lib/notifications/core/flows.ts",
    "src/lib/privacy/flows.ts",
    "src/lib/security/flows.ts",
    "src/lib/settings/flows.ts",
    "src/lib/support/core/flows.ts",
    "src/lib/tasks/core/flows.ts",
    "src/lib/wallet/core/flows.ts",
  ];
  for (const path of files) {
    const source = read(path);
    assert.doesNotMatch(source, /(?:const|let)\s+\w+\s*=\s*gate\(/, path);
  }
  const auth = read("src/lib/auth/core/flows.ts");
  assert.doesNotMatch(auth, /(?:const|let)\s+\w+\s*=\s*throttled\(/);
  assert.match(auth, /await deps\.limiter\.hit/);
});

test("Admin direct-route limits and CAPTCHA challenge issuance await the shared limiter", () => {
  for (const path of [
    "src/app/api/admin/background-jobs/retry/route.ts",
    "src/app/api/admin/integrations/health/route.ts",
  ]) {
    const source = read(path);
    assert.doesNotMatch(source, /const (?:accountLimit|ipLimit) = limiter\.hit\(/, path);
    assert.match(source, /await limiter\.hit\(/, path);
  }
  assert.match(read("src/app/api/captcha/route.ts"), /await limitCaptchaIssue\(/);
});

test("production limiter no longer keeps process-local global state", () => {
  const source = read("src/lib/auth/limiter.ts");
  assert.match(source, /createSharedLimiter/);
  assert.match(source, /service_hit_rate_limit/);
  assert.doesNotMatch(source, /globalThis|createLimiter\(/);
});

test("Next.js request-error instrumentation records only the safe metadata contract", () => {
  const instrumentation = read("src/instrumentation.ts");
  const server = read("src/lib/observability/server.ts");
  const migration = read("supabase/migrations/20261223133925_phase17_3_shared_security_infrastructure.sql");
  assert.match(instrumentation, /onRequestError/);
  assert.match(server, /service_record_platform_error/);
  assert.match(server, /context\.routePath/);
  assert.doesNotMatch(server, /error\.message|error\.stack|request\.headers|request\.path/);
  assert.match(migration, /private\.platform_error_events/);
  assert.match(migration, /interval '30 days'/);
  assert.match(migration, /route template/);
});

test("database migration isolates all shared security state behind service-only RPCs", () => {
  const migration = read("supabase/migrations/20261223133925_phase17_3_shared_security_infrastructure.sql");
  for (const table of ["rate_limit_buckets", "captcha_consumed_nonces", "platform_error_events"]) {
    assert.match(migration, new RegExp("alter table private\\." + table + " enable row level security"));
    assert.match(migration, new RegExp("revoke all on table private\\." + table + " from public, anon, authenticated, service_role"));
  }
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /extract\(\s*epoch from/);
  assert.doesNotMatch(migration, /pg_catalog\.extract\(/);
  assert.match(migration, /on conflict \(nonce_hash\) do nothing/);
  assert.match(migration, /grant execute on function public\.service_hit_rate_limit.*to service_role/i);
  assert.match(migration, /grant execute on function public\.service_consume_captcha_nonce.*to service_role/i);
  assert.match(migration, /grant execute on function public\.service_record_platform_error.*to service_role/i);
  assert.doesNotMatch(migration, /grant .* to authenticated/i);
});

test("pgTAP suite contains the permission and execution-mode assertions", () => {
  const sql = read("supabase/tests/database/45_phase17_3_shared_security_infrastructure.test.sql");
  assert.match(sql, /select plan\(28\)/);
  assert.match(sql, /anon cannot execute shared rate-limit RPC/);
  assert.match(sql, /CAPTCHA replay prevention is based on unique atomic insert/);
  assert.match(sql, /hyphenated route templates are accepted/);
  assert.match(sql, /query strings are excluded/);
});
