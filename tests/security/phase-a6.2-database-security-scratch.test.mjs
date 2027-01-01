import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("A6.2 rebuilds the A4–A5.4 baseline on disposable PostgreSQL 17.12", () => {
  const workflow = read(".github/workflows/phase-a6.2-database-security-scratch.yml");
  for (const command of [
    "npm run qa:phase-a4-scratch",
    "npm run qa:phase-a5-phase07-scratch",
    "npm run qa:phase-a5.2-scratch",
    "npm run qa:phase-a5.3-task-rpc-scratch",
    "npm run qa:phase-a5.4-task-proof-storage-scratch",
    "npm run qa:phase-a6.2-db-security-scratch",
  ]) assert.ok(workflow.includes(command), "missing database replay step: " + command);
  assert.match(workflow, /image:\s*postgres:17\.12/);
  assert.match(workflow, /POSTGRES_DB:\s*al_task_a4_scratch/);
  assert.match(workflow, /A4_SCRATCH_DATABASE_URL:\s*postgresql:\/\/postgres:[^@]+@127\.0\.0\.1:5432\/al_task_a4_scratch/);
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.doesNotMatch(workflow, /secrets\./i);
  assert.doesNotMatch(workflow, /supabase db push|supabase migration up|vercel deploy|next deploy/i);
});

test("A6.2 runner refuses hosted database targets and uses the exact loopback scratch validator", () => {
  const runner = read("scripts/qa/phase-a6.2-database-security-scratch.mjs");
  assert.match(runner, /validateScratchDatabaseUrl\(process\.env\.A4_SCRATCH_DATABASE_URL\)/);
  assert.match(runner, /ensureNoHostedTargetsOrCredentials/);
  for (const name of [
    "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN",
    "NEXT_PUBLIC_SUPABASE_URL", "DATABASE_URL", "POSTGRES_URL", "SUPABASE_DB_URL", "DIRECT_URL",
  ]) assert.ok(runner.includes('"' + name + '"'), "missing refused env name " + name);
  assert.match(runner, /EXPECTED_DATABASE = "al_task_a4_scratch"/);
  assert.match(runner, /EXPECTED_VERSION = "170012"/);
  assert.ok(runner.includes('"./phase-a4-nonfinancial-scratch-replay.mjs"'));
  assert.match(runner, /A6\.2 refuses an unverified A5\.4 baseline/);
  assert.match(runner, /begin read only/);
  assert.match(runner, /rollback/);
});

test("A6.2 SQL checks RLS, default-deny Admin, Worker RPC ACLs and private Storage read-only", () => {
  const sql = read("supabase/tests/phase_a6_2_database_security_regression.sql");
  assert.match(sql, /^--[\s\S]*?begin read only;/);
  assert.match(sql, /rollback;\s*$/i);
  assert.match(sql, /39 public application tables/);
  assert.match(sql, /relrowsecurity/);
  assert.match(sql, /admin_user_roles/);
  assert.match(sql, /private\.require_active_user\(\)/);
  assert.match(sql, /public\.reserve_task\(uuid\)/);
  assert.match(sql, /public\.submit_task\(uuid,text,text\)/);
  assert.match(sql, /public\.report_task_issue/);
  assert.match(sql, /storage\.buckets/);
  assert.match(sql, /task-proofs/);
  assert.match(sql, /admin\\_%/);
  assert.doesNotMatch(sql, /\b(insert into|update\s+public\.|delete from|alter table|create table)\b/i);
});

test("A6.2 database scratch runner is registered in package scripts", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.scripts["qa:phase-a6.2-db-security-scratch"],
    "node scripts/qa/phase-a6.2-database-security-scratch.mjs");
});
