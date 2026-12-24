import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261223084921_phase16_5_system_monitoring_backup_recovery.sql");
const rollback = read("supabase/rollback/20261223084921_phase16_5_system_monitoring_backup_recovery_rollback.sql");
const precheck = read("supabase/prechecks/phase16_5_system_monitoring_backup_recovery_precheck.sql");
const dbTest = read("supabase/tests/database/43_phase16_5_monitoring_backup_recovery.test.sql");
const sections = read("src/lib/admin/core/sections.ts");
const page = read("src/app/admin/background-jobs/page.tsx");
const retryRoute = read("src/app/api/admin/background-jobs/retry/route.ts");
const retryControl = read("src/app/admin/background-jobs/RetryControl.tsx");
const backup = read("scripts/backup/create-supabase-logical-backup.ps1");
const gitignore = read(".gitignore");
const docs = read("docs/phase-16.5-system-monitoring-backup-recovery.md");

test("Phase 16.5 is in the standard test suite", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts.test, /tests\/phase16\/\*\.test\.mjs/);
});
test("monitor permission is assigned only to the existing Super Admin role", () => {
  assert.match(migration, /'background_jobs\.view'/);
  assert.match(migration, /where r\.code = 'super_admin'/);
  assert.doesNotMatch(migration, /insert into public\.admin_user_roles/i);
});
test("health output is aggregated and excludes payload, worker and storage object details", () => {
  assert.match(migration, /private\.admin_background_jobs_health\(\)/);
  assert.match(migration, /'queue_lag_seconds'/);
  assert.match(migration, /'expired_leases'/);
  assert.match(migration, /'attempts_24h'/);
  assert.match(migration, /'recent_failures'/);
  assert.doesNotMatch(migration, /'payload'\s*,\s*r\.payload/i);
  assert.doesNotMatch(migration, /'object_path'\s*,\s*q\.object_path/i);
  assert.doesNotMatch(migration, /'lease_token'\s*,|'worker_id'\s*,/i);
});
test("read and recovery public wrappers are SECURITY INVOKER and deny anonymous execution", () => {
  for (const name of ["admin_background_jobs_health", "admin_retry_temporary_file_cleanup"]) {
    const start = migration.indexOf("create or replace function public." + name + "(");
    assert.ok(start >= 0, name);
    const end = migration.indexOf("$function$;", start);
    const block = migration.slice(start, end);
    assert.match(block, /security invoker/i, name);
    assert.match(migration, new RegExp("revoke all on function public\\." + name + "\\("), name);
    assert.match(migration, new RegExp("grant execute on function public\\." + name + "\\(.*to authenticated", "i"), name);
  }
});
test("manual cleanup retry is audited, permission-checked, reason-bearing and bounded", () => {
  assert.ok(migration.includes("private.require_admin_permission('background_jobs.retry')"));
  assert.ok(migration.includes("v_row.status <> 'failed'"));
  assert.ok(migration.includes("v_row.manual_retry_count >= 3"));
  assert.ok(migration.includes("char_length(v_reason) not between 8 and 500"));
  assert.ok(migration.includes("private.log_admin_activity("));
  assert.ok(migration.includes("temporary_file_cleanup_manual_retry"));
  assert.ok(migration.includes("temporary_file_cleanup_manual_retry_bounds"));
  assert.ok(migration.includes("q.status = 'failed'"));
  assert.ok(!migration.includes("q.status = 'dead_letter'"));
});
test("rollback refuses to erase retry history or its audit trail", () => {
  assert.match(rollback, /manual_retry_count > 0/);
  assert.match(rollback, /temporary_file_cleanup_manual_retry/);
  assert.match(rollback, /phase16_5_rollback_refused/);
});
test("the admin section uses the database permission and has a dedicated route", () => {
  assert.match(sections, /slug: "background-jobs"/);
  assert.match(sections, /viewAny: \["background_jobs\.view"\]/);
  assert.match(page, /requireAdmin\("background-jobs"/);
  assert.match(page, /admin_background_jobs_health/);
  assert.match(page, /Not restore-verified/);
  assert.doesNotMatch(page, /object_path/);
});
test("retry route validates same-origin, verified Admin session, permissions and bounded inputs", () => {
  assert.match(retryRoute, /x-al-task-action/);
  assert.match(retryRoute, /new URL\(origin\)\.origin !== new URL\(request\.url\)\.origin/);
  assert.match(retryRoute, /user\.email_confirmed_at/);
  assert.match(retryRoute, /permissions\.has\("background_jobs\.view"\)/);
  assert.match(retryRoute, /permissions\.has\("background_jobs\.retry"\)/);
  assert.match(retryRoute, /UUID\.test/);
  assert.match(retryRoute, /reason\.length < 8 \|\| reason\.length > 500/);
  assert.match(retryRoute, /admin_retry_background_job/);
  assert.match(retryRoute, /admin_retry_temporary_file_cleanup/);
  assert.match(retryRoute, /limiter\.hit/);
  assert.match(retryControl, /x-al-task-action/);
  assert.match(retryControl, /disabled=\{isPending\}/);
});
test("backup export produces separate role, schema and data dumps and a SHA-256 manifest", () => {
  assert.match(backup, /"--role-only"/);
  assert.match(backup, /"--data-only", "--use-copy"/);
  assert.match(backup, /"schema\.sql"/);
  assert.match(backup, /Get-FileHash .*SHA256|Get-FileHash .*SHA-256/i);
  assert.match(backup, /created_checksums_verified_restore_not_verified/);
  assert.match(backup, /restore_drill = "not_performed"/);
});
test("backup output is ignored and the runbook states platform export limitations", () => {
  assert.match(gitignore, /^\/backups\//m);
  assert.match(docs, /Free projects do not receive automatic daily database backups/i);
  assert.match(docs, /separate data export includes Auth user\/session\/MFA records[\s\S]*database export includes Storage metadata, but not Storage file bytes/i);
  assert.match(docs, /Never test restore against the live production project/i);
  assert.match(docs, /written in plaintext/i);
  assert.match(page, /plaintext locally/i);
  assert.match(page, /Health & guarded recovery/);
  assert.match(docs, /has \*\*not\*\* been performed/i);
});
test("pgTAP and read-only precheck cover the monitor and recovery boundary", () => {
  assert.ok(dbTest.includes("select plan(22);"));
  assert.match(dbTest, /anon cannot call public monitor wrapper/);
  assert.match(dbTest, /no other Admin role receives monitor permission/);
  assert.match(precheck, /job_runs_present/);
  assert.match(precheck, /background_jobs\.retry/);
  assert.match(precheck, /temporary_file_cleanup_queue/);
});
test("monitoring distinguishes health observation from worker execution", () => {
  assert.match(page, /This page reads operational state; it does not run the worker/);
  assert.match(page, /CRON_SECRET/);
  assert.match(page, /worker identities/);
});
