import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { authorizeCron } from "../../src/lib/notifications/core/cron.ts";
import { MAX_BYTES, validateImage } from "../../src/lib/verification/core/image.ts";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");

function sourceFiles(dir) {
  return readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir + "/" + entry.name;
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name) ? [path] : [];
  });
}

test("Supabase Auth and application password rules share the same minimum and complexity", () => {
  const config = read("supabase/config.toml");
  const validation = read("src/lib/auth/core/validation.ts");
  const passwordFlow = read("src/lib/security/flows.ts");
  const authConfig = config.slice(config.indexOf("[auth]"), config.indexOf("[auth.rate_limit]"));
  const emailConfig = config.slice(config.indexOf("[auth.email]"), config.indexOf("[auth.email.template.confirmation]"));

  assert.match(authConfig, /^minimum_password_length = 8$/m);
  assert.match(authConfig, /^password_requirements = "letters_digits"$/m);
  assert.match(emailConfig, /^secure_password_change = true$/m);
  assert.match(validation, /PASSWORD_MIN_LENGTH = 8/);
  assert.match(validation, /!\s*\/\[A-Za-z\]\/\.test\(value\)/);
  assert.match(validation, /!\s*\/\[0-9\]\/\.test\(value\)/);

  const start = passwordFlow.indexOf("export async function changePasswordFlow");
  const end = passwordFlow.indexOf("export async function changeEmailFlow");
  assert.ok(start >= 0 && end > start, "password change flow is present");
  const body = passwordFlow.slice(start, end);
  assert.ok(body.indexOf("verifyCurrentPassword") < body.indexOf("deps.auth.updateUser"));
  assert.match(passwordFlow, /signInWithPassword\(\{ email: deps\.user\.email, password \}\)/);
});

test("the Supabase service-role client is server-only and browser entry points use only publishable credentials", () => {
  const service = read("src/lib/supabase/service.ts");
  assert.match(service, /^import ["']server-only["'];/);
  assert.match(service, /process\.env\.SUPABASE_SERVICE_ROLE_KEY/);

  for (const path of [
    "src/lib/supabase/env.ts",
    "src/lib/supabase/client.ts",
    "src/lib/auth/supabase-browser.ts",
  ]) {
    const source = read(path);
    assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY|createServiceClient|server-only/i, path);
  }

  const forbidden = /SUPABASE_SERVICE_ROLE_KEY|CAPTCHA_SECRET|SMTP_PASSWORD|CRON_SECRET|YOUTUBE_API_KEY|GITHUB_TOKEN|SUPABASE_DB_PASSWORD/;
  for (const path of sourceFiles("src")) {
    const source = read(path);
    if (/^\s*["']use client["'];/.test(source)) {
      assert.doesNotMatch(source, forbidden, path + " must not embed server-only secret names");
    }
  }
});

test("local secrets and logical backup folders are ignored, and the environment template contains no secret values", () => {
  const ignore = read(".gitignore");
  const example = read(".env.example");
  assert.match(ignore, /^\.env\*$/m);
  assert.match(ignore, /^!\.env\.example$/m);
  assert.match(ignore, /^\/backups\/$/m);

  for (const key of [
    "SUPABASE_SERVICE_ROLE_KEY",
    "CAPTCHA_SECRET",
    "SMTP_PASSWORD",
    "CRON_SECRET",
    "GITHUB_TOKEN",
    "YOUTUBE_API_KEY",
  ]) {
    const line = example.split(/\r?\n/).find((entry) => entry.slice(0, key.length + 1) === key + "=");
    assert.ok(line, key + " is documented");
    assert.equal(line.slice(key.length + 1).trim(), "", key + " must remain blank in the committed example");
  }
  assert.match(example, /Server-only Supabase credential/);
  assert.match(example, /Never prefix this variable with NEXT_PUBLIC_/);
});

test("protected pages and Admin gates verify the Auth server and load permissions from the database", () => {
  const session = read("src/lib/auth/session.ts");
  const admin = read("src/lib/admin/server.ts");
  const access = read("src/lib/admin/core/access.ts");
  assert.match(session, /supabase\.auth\.getUser\(\)/);
  assert.match(session, /email_confirmed_at/);
  assert.match(admin, /requireVerifiedUser/);
  assert.match(admin, /loadAdminPermissions\(supabase, user\.id\)/);
  assert.match(access, /Permissions come ONLY from the database/);
  assert.doesNotMatch(admin, /user_metadata|app_metadata|x-admin-role/i);
});

test("cron endpoints fail closed and process only bounded server-selected batches", () => {
  const background = read("src/app/api/cron/background-jobs/route.ts");
  const email = read("src/app/api/cron/email-delivery/route.ts");
  for (const [path, source] of [["background-jobs", background], ["email-delivery", email]]) {
    assert.match(source, /authorizeCron\(request\.headers\.get\("authorization"\),\s*process\.env\.CRON_SECRET\)/, path);
    assert.match(source, /Cache-Control/);
    assert.doesNotMatch(source, /request\.json\(|request\.formData\(/, path);
  }
  assert.match(background, /processBackgroundJobBatch\(10\)/);
  assert.match(email, /processEmailOutbox\(3\)/);

  assert.deepEqual(authorizeCron(null, undefined), { ok: false, status: 503 });
  assert.deepEqual(authorizeCron("Bearer anything", "short"), { ok: false, status: 503 });
  assert.deepEqual(authorizeCron("Bearer wrong-secret-value", "correct-secret-value"), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron("Bearer correct-secret-value", "correct-secret-value"), { ok: true });
  assert.deepEqual(authorizeCron("Basic correct-secret-value", "correct-secret-value"), { ok: false, status: 401 });
});

test("sensitive Admin health and SMTP endpoints enforce same-origin, verified identity and database permission", () => {
  const health = read("src/app/api/admin/integrations/health/route.ts");
  const smtp = read("src/app/api/admin/email/smtp-test/route.ts");
  for (const [path, source] of [["health", health], ["smtp", smtp]]) {
    assert.match(source, /request\.headers\.get\("origin"\)/, path);
    assert.match(source, /new URL\(origin\)\.origin !== new URL\(request\.url\)\.origin/, path);
    assert.match(source, /supabase\.auth\.getUser\(\)/, path);
    assert.match(source, /email_confirmed_at/, path);
    assert.match(source, /loadAdminPermissions\(supabase, user\.id\)/, path);
    assert.match(source, /email\.smtp_manage/, path);
    assert.match(source, /Cache-Control/);
  }
  assert.match(health, /await limiter\.hit\(/);
  assert.match(smtp, /admin_claim_smtp_test/);
  assert.doesNotMatch(health + smtp, /request\.json\(\)|request\.formData\(\)/);
});

test("evidence uploads use bounded, content-sniffed and sanitised images in owner-scoped private paths", () => {
  const server = read("src/lib/phase06/server.ts");
  const image = read("src/lib/verification/core/image.ts");
  const pipeline = read("src/lib/verification/core/pipeline.ts");
  assert.match(server, /MAX_UPLOAD_BYTES = 5 \* 1024 \* 1024/);
  assert.match(server, /f\.size > MAX_UPLOAD_BYTES/);
  assert.match(image, /export const MAX_BYTES = 5 \* 1024 \* 1024/);
  assert.match(image, /function sniff\(/);
  assert.match(image, /PNG_KEEP/);
  assert.match(pipeline, /const v = validateImage\(raw\.file\.bytes\)/);
  assert.match(pipeline, /d\.storage\.upload\(storedPath, img\.bytes, img\.mime\)/);
  assert.match(pipeline, /d\.user!\.id/);
  assert.match(pipeline, /state\.request_id/);
  assert.match(pipeline, /uuid\(\)/);
  assert.match(server, /upsert: false/);
  assert.match(server, /^import ["']server-only["'];/);

  assert.deepEqual(validateImage(new Uint8Array()), { ok: false, error: "empty" });
  assert.deepEqual(validateImage(new Uint8Array(MAX_BYTES + 1)), { ok: false, error: "too_large" });
  assert.deepEqual(validateImage(new Uint8Array([1, 2, 3, 4])), { ok: false, error: "unsupported_type" });
});

test("shared rate limiting rejects untrusted IP input and fails closed on store errors", () => {
  const limiter = read("src/lib/auth/limiter.ts");
  const shared = read("src/lib/auth/core/shared-rate-limit.ts");
  assert.match(limiter, /TRUSTED_IP_HEADER/);
  assert.match(limiter, /isIP\(raw\)/);
  assert.match(limiter, /if \(!name.*return null/s);
  assert.match(shared, /createHmac\("sha256"/);
  assert.match(shared, /return unavailable\(\)/);
  assert.match(shared, /return \{ ok: false, retryAfterSec: 30 \}/);
  assert.doesNotMatch(shared, /globalThis|new Map\(/);
});


test("npm overrides and committed lockfile pin patched transitive security dependencies", () => {
  const packageJson = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(packageJson.overrides?.["cross-spawn"], "7.1.2");
  assert.equal(packageJson.overrides?.["@typescript-eslint/typescript-estree"]?.minimatch, "11.0.25");
  assert.equal(packageJson.overrides?.["js-yaml"], "4.3.3");
  assert.equal(packageJson.overrides?.["@isaacs/nonrecursive-glob-match"], "1.1.11");
  assert.equal(lock.packages?.["node_modules/cross-spawn"]?.version, "7.1.2");
  assert.equal(lock.packages?.["node_modules/@typescript-eslint/typescript-estree/node_modules/minimatch"]?.version, "11.0.25");
  assert.equal(lock.packages?.["node_modules/@isaacs/nonrecursive-glob-match"]?.version, "1.1.11");
  assert.equal(lock.packages?.["node_modules/js-yaml"]?.version, "4.3.3");
  assert.equal(lock.packages?.["node_modules/minimatch"]?.version, "3.1.5");
});
