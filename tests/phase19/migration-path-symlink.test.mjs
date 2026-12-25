import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateReleaseEnvironment, RELEASE_CONFIRMATIONS, MIGRATION_CONFIRMATION } from "../../scripts/release/preflight.mjs";

const secret = (prefix) => prefix + "-".repeat(Math.max(0, 40 - prefix.length));

function releaseEnv() {
  return {
    AL_TASK_RELEASE_TARGET: "staging",
    AL_TASK_RELEASE_CONFIRMATION: RELEASE_CONFIRMATIONS.staging,
    AL_TASK_DEPLOY_HOST: "staging.al-task.example",
    AL_TASK_PRODUCTION_DEPLOY_HOST: "al-task.example",
    AL_TASK_SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
    AL_TASK_PRODUCTION_SUPABASE_PROJECT_REF: "wcflyotjvxekzfwgrzmr",
    NEXT_PUBLIC_SITE_URL: "https://staging.al-task.example",
    NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_release_test_key",
    SUPABASE_SERVICE_ROLE_KEY: "server-only-service-role-test-key",
    CAPTCHA_SECRET: secret("captcha"),
    CRON_SECRET: secret("cron"),
    SMTP_HOST: "smtp.example.net",
    SMTP_PORT: "587",
    SMTP_USER: "al-task-staging",
    SMTP_PASSWORD: "smtp-test-password",
    SMTP_FROM_EMAIL: "no-reply@example.net",
    AL_TASK_MIGRATION_PENDING: "true",
    AL_TASK_MIGRATION_APPROVAL: MIGRATION_CONFIRMATION,
    AL_TASK_MIGRATION_PRECHECK_FILE: "supabase/prechecks/linked.sql",
    AL_TASK_MIGRATION_ROLLBACK_FILE: "supabase/rollback/rollback.sql",
  };
}

test("migration preflight rejects a SQL symlink that resolves outside the approved folder", { skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "al-task-production-safety-"));
  try {
    await mkdir(path.join(root, "supabase/prechecks"), { recursive: true });
    await mkdir(path.join(root, "supabase/rollback"), { recursive: true });
    await mkdir(path.join(root, "outside"), { recursive: true });
    await writeFile(path.join(root, "outside/linked.sql"), "select 1;");
    await writeFile(path.join(root, "supabase/rollback/rollback.sql"), "-- reviewed rollback");
    await symlink(path.join(root, "outside/linked.sql"), path.join(root, "supabase/prechecks/linked.sql"));

    const result = validateReleaseEnvironment(releaseEnv(), { target: "staging", repoRoot: root });
    assert.equal(result.ok, false);
    assert.ok(result.issues.some((issue) => issue.includes("resolves outside the approved folder")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
