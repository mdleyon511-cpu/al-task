import test from "node:test";
import assert from "node:assert/strict";
import { validateReleaseEnvironment, RELEASE_CONFIRMATIONS, MIGRATION_CONFIRMATION } from "../../scripts/release/preflight.mjs";

const projectStaging = "abcdefghijklmnopqrst";
const projectProduction = "wcflyotjvxekzfwgrzmr";
const secret = (prefix) => prefix + "-".repeat(Math.max(0, 40 - prefix.length));

function validEnv(target = "staging") {
  const staging = target === "staging";
  const ref = staging ? projectStaging : projectProduction;
  const host = staging ? "staging.al-task.example" : "al-task.example";
  return {
    AL_TASK_RELEASE_TARGET: target,
    AL_TASK_RELEASE_CONFIRMATION: RELEASE_CONFIRMATIONS[target],
    AL_TASK_DEPLOY_HOST: host,
    AL_TASK_PRODUCTION_DEPLOY_HOST: "al-task.example",
    AL_TASK_SUPABASE_PROJECT_REF: ref,
    AL_TASK_PRODUCTION_SUPABASE_PROJECT_REF: projectProduction,
    NEXT_PUBLIC_SITE_URL: "https://" + host,
    NEXT_PUBLIC_SUPABASE_URL: "https://" + ref + ".supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_release_test_key",
    SUPABASE_SERVICE_ROLE_KEY: "server-only-service-role-test-key",
    CAPTCHA_SECRET: secret("captcha"),
    CRON_SECRET: secret("cron"),
    SMTP_HOST: "smtp.example.net",
    SMTP_PORT: "587",
    SMTP_USER: "al-task-staging",
    SMTP_PASSWORD: "smtp-test-password",
    SMTP_FROM_EMAIL: "no-reply@example.net",
    NEXT_PUBLIC_SITE_NAME: "AL Task",
  };
}

test("release preflight accepts a fully isolated staging target", () => {
  const result = validateReleaseEnvironment(validEnv("staging"), { target: "staging" });
  assert.equal(result.ok, true, result.issues.join("; "));
  assert.equal(result.target, "staging");
  assert.ok(result.checks.some((item) => item.includes("targets are separated")));
});

test("release preflight accepts production only when host and Supabase project match the declared production target", () => {
  const result = validateReleaseEnvironment(validEnv("production"), { target: "production" });
  assert.equal(result.ok, true, result.issues.join("; "));
});

test("staging is rejected when it points at the production Supabase project", () => {
  const env = validEnv("staging");
  env.AL_TASK_SUPABASE_PROJECT_REF = projectProduction;
  env.NEXT_PUBLIC_SUPABASE_URL = "https://" + projectProduction + ".supabase.co";
  const result = validateReleaseEnvironment(env, { target: "staging" });
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((item) => item.includes("different Supabase project references")));
});

test("staging is rejected when it shares the production application hostname", () => {
  const env = validEnv("staging");
  env.AL_TASK_DEPLOY_HOST = "al-task.example";
  env.NEXT_PUBLIC_SITE_URL = "https://al-task.example";
  const result = validateReleaseEnvironment(env, { target: "staging" });
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((item) => item.includes("different application hostnames")));
});

test("site URL must be HTTPS and match the configured deployment hostname", () => {
  const insecure = validEnv("staging");
  insecure.NEXT_PUBLIC_SITE_URL = "http://staging.al-task.example";
  const insecureResult = validateReleaseEnvironment(insecure, { target: "staging" });
  assert.ok(insecureResult.issues.some((item) => item.includes("HTTPS origin")));

  const mismatch = validEnv("staging");
  mismatch.NEXT_PUBLIC_SITE_URL = "https://wrong.al-task.example";
  const mismatchResult = validateReleaseEnvironment(mismatch, { target: "staging" });
  assert.ok(mismatchResult.issues.some((item) => item.includes("hostname must match")));
});

test("missing secret values are reported by name without echoing their contents", () => {
  const env = validEnv("staging");
  env.SUPABASE_SERVICE_ROLE_KEY = "do-not-leak-this-secret";
  delete env.CRON_SECRET;
  const result = validateReleaseEnvironment(env, { target: "staging" });
  const output = JSON.stringify(result);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((item) => item.includes("CRON_SECRET")));
  assert.equal(output.includes("do-not-leak-this-secret"), false);
});

test("short CAPTCHA/cron secrets, unsupported SMTP ports and invalid sender addresses are rejected", () => {
  const env = validEnv("staging");
  env.CAPTCHA_SECRET = "short";
  env.CRON_SECRET = "also-short";
  env.SMTP_PORT = "2525";
  env.SMTP_FROM_EMAIL = "not-an-email";
  const result = validateReleaseEnvironment(env, { target: "staging" });
  assert.ok(result.issues.some((item) => item.includes("CAPTCHA_SECRET")));
  assert.ok(result.issues.some((item) => item.includes("CRON_SECRET")));
  assert.ok(result.issues.some((item) => item.includes("SMTP_PORT")));
  assert.ok(result.issues.some((item) => item.includes("SMTP_FROM_EMAIL")));
});

test("privileged credentials may never be configured with NEXT_PUBLIC_ names", () => {
  const env = validEnv("staging");
  env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY = "accidental-public-secret";
  const result = validateReleaseEnvironment(env, { target: "staging" });
  assert.ok(result.issues.some((item) => item.includes("NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY")));
  assert.equal(JSON.stringify(result).includes("accidental-public-secret"), false);
});

test("production cannot silently point to a different host or Supabase project", () => {
  const env = validEnv("production");
  env.AL_TASK_DEPLOY_HOST = "preview.al-task.example";
  env.NEXT_PUBLIC_SITE_URL = "https://preview.al-task.example";
  const result = validateReleaseEnvironment(env, { target: "production" });
  assert.ok(result.issues.some((item) => item.includes("Production deployment hostname")));
});

test("migration release requires approval plus precheck and rollback SQL under their approved folders", () => {
  const env = validEnv("staging");
  env.AL_TASK_MIGRATION_PENDING = "true";
  env.AL_TASK_MIGRATION_APPROVAL = MIGRATION_CONFIRMATION;
  env.AL_TASK_MIGRATION_PRECHECK_FILE = "supabase/prechecks/phase17_1_database_performance_optimization_precheck.sql";
  env.AL_TASK_MIGRATION_ROLLBACK_FILE = "supabase/rollback/20261223090948_phase17_1_database_performance_optimization_rollback.sql";
  const result = validateReleaseEnvironment(env, {
    target: "staging",
    repoRoot: process.cwd(),
  });
  assert.equal(result.ok, true, result.issues.join("; "));
  assert.ok(result.checks.some((item) => item.includes("Migration approval")));
});

test("migration approval rejects files outside the precheck and rollback directories", () => {
  const env = validEnv("staging");
  env.AL_TASK_MIGRATION_PENDING = "true";
  env.AL_TASK_MIGRATION_APPROVAL = MIGRATION_CONFIRMATION;
  env.AL_TASK_MIGRATION_PRECHECK_FILE = "supabase/tests/database/46_phase19_2_database_integrity_backup.test.sql";
  env.AL_TASK_MIGRATION_ROLLBACK_FILE = "supabase/rollback/20261223090948_phase17_1_database_performance_optimization_rollback.sql";
  const result = validateReleaseEnvironment(env, { target: "staging", repoRoot: process.cwd() });
  assert.ok(result.issues.some((item) => item.includes("must point to a .sql file inside supabase/prechecks")));
});

test("release confirmation and target must match; production and staging references are required", () => {
  const env = validEnv("staging");
  env.AL_TASK_RELEASE_CONFIRMATION = RELEASE_CONFIRMATIONS.production;
  env.AL_TASK_RELEASE_TARGET = "production";
  const result = validateReleaseEnvironment(env, { target: "staging" });
  assert.ok(result.issues.some((item) => item.includes("target")));
  assert.ok(result.issues.some((item) => item.includes("confirmation phrase")));
});

test("unknown release targets fail closed", () => {
  const result = validateReleaseEnvironment(validEnv("staging"), { target: "preview" });
  assert.equal(result.ok, false);
  assert.match(result.issues[0], /either 'staging' or 'production'/);
});


test("distinct credentials are required for service role, CAPTCHA, cron and SMTP password", () => {
  const env = validEnv("staging");
  env.CRON_SECRET = env.CAPTCHA_SECRET;
  const result = validateReleaseEnvironment(env, { target: "staging" });
  assert.ok(result.issues.some((item) => item.includes("must not reuse the same value")));
});

test("manual release workflow is environment-scoped, main-only, and never deploys or runs migrations", async () => {
  const { readFile } = await import("node:fs/promises");
  const workflow = await readFile(new URL("../../.github/workflows/release-preflight.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /environment:/);
  assert.match(workflow, /name: \$\{\{ inputs\.target \}\}/);
  assert.match(workflow, /npm run qa:release-preflight/);
  assert.doesNotMatch(workflow, /vercel deploy|supabase db push|supabase migration up|next deploy/i);
});
