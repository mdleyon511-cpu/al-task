import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const read = (file) => readFile(new URL("../../" + file, import.meta.url), "utf8");

test("A.6.4 is registered in the standard security test path and package scripts", async () => {
  const pkg = JSON.parse(await read("package.json"));
  assert.match(pkg.scripts.test, /tests\/security\/\*\.test\.mjs/);
  assert.equal(
    pkg.scripts["qa:phase-a6.4-backup-restore"],
    "node --test tests/security/phase-a6.4-backup-restore-readiness.test.mjs",
  );
  assert.equal(
    pkg.scripts["qa:phase-a6.4-local-postgres-drill"],
    "bash scripts/backup/phase-a6.4-local-postgres-drill.sh",
  );
});

test("A.6.4 CI uses a disposable PostgreSQL 17.12 service and read-only repository permissions", async () => {
  const workflow = await read(".github/workflows/phase-a6.4-backup-restore-readiness.yml");
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.match(workflow, /image: postgres:17\.12/);
  assert.match(workflow, /node-version:\s*26/);
  assert.match(workflow, /AL_TASK_A64_ALLOW_LOCAL_DRILL: "true"/);
  assert.match(workflow, /PGHOST: 127\.0\.0\.1/);
  assert.match(workflow, /npm run qa:phase-a6\.4-backup-restore/);
  assert.match(workflow, /npm run qa:phase-a6\.4-local-postgres-drill/);
  assert.match(workflow, /npm audit --audit-level=high/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /npm run test:integration-helper/);
  assert.match(workflow, /npm run lint/);
  assert.match(workflow, /npm run typecheck/);
  assert.match(workflow, /npm run build/);
  assert.match(workflow, /npm run qa:production-safety/);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\./i);
  assert.doesNotMatch(workflow, /\n\s+SUPABASE_URL:|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_ACCESS_TOKEN|CRON_SECRET|SMTP_PASSWORD/i);
  assert.doesNotMatch(workflow, /supabase db dump|supabase db push|supabase migration up|vercel deploy/i);
});

test("the local PostgreSQL drill enforces an ephemeral PG17 service and fixed disposable databases", async () => {
  const script = await read("scripts/backup/phase-a6.4-local-postgres-drill.sh");
  assert.match(script, /AL_TASK_A64_ALLOW_LOCAL_DRILL/);
  assert.match(script, /ancestor=postgres:17\.12/);
  assert.match(script, /\.Config\.Image/);
  assert.match(script, /postgres:17\.12/);
  assert.match(script, /pg_dump/);
  assert.match(script, /pg_restore/);
  assert.match(script, /--format=custom --no-owner --no-acl/);
  assert.match(script, /--single-transaction/);
  assert.match(script, /sha256sum --check/);
  assert.match(script, /umask 077/);
  assert.match(script, /mktemp -d/);
  assert.match(script, /trap cleanup EXIT/);
  assert.match(script, /Temporary database cleanup verification failed/);
  assert.match(script, /Temporary archive directory cleanup verification failed/);
  assert.match(script, /both temporary databases and the archive directory were removed/);
  assert.match(script, /DROP DATABASE IF EXISTS al_task_a64_restore WITH \(FORCE\)/);
  assert.match(script, /DROP DATABASE IF EXISTS al_task_a64_source WITH \(FORCE\)/);
  assert.match(script, /backup_fixture_child_read/);
  assert.match(script, /ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(script, /SUPABASE_|https?:\/\//i);
  assert.doesNotMatch(script, /wcflyotjvxekzfwgrzmr/i);
});

test("logical database export keeps roles, schema, data and Auth/Storage review-source exports separated", async () => {
  const script = await read("scripts/backup/create-supabase-logical-backup.ps1");
  assert.match(script, /--role-only/);
  assert.match(script, /--data-only/);
  assert.match(script, /--schema=auth,storage/);
  assert.match(script, /create-supabase-storage-backup\.mjs/);
  assert.match(script, /created_checksums_verified_restore_not_verified/);
  assert.match(script, /restore_drill = "not_performed"/);
  assert.match(script, /auth-storage\.sql/);
  assert.match(script, /review source|review\/extraction/i);
});

test("PowerShell logical backup requires an explicit source, validates URL identity and requires exact confirmation", async () => {
  const script = await read("scripts/backup/create-supabase-logical-backup.ps1");
  assert.match(script, /\[Parameter\(Mandatory = \$true\)\]/);
  assert.match(script, /\[ValidatePattern\('\^\[a-z0-9\]\{20\}\$'\)\]/);
  assert.doesNotMatch(script, /ProjectRef\s*=\s*"wcflyotjvxekzfwgrzmr"/);
  assert.match(script, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(script, /expectedHost/);
  assert.match(script, /BACKUP SOURCE/);
  assert.match(script, /Storage manifest source project does not match/);
  assert.match(script, /refusing a cross-project backup/i);
});

test("Storage export verifies safe object paths and SHA-256 bytes under the ignored backup root", async () => {
  const script = await read("scripts/backup/create-supabase-storage-backup.mjs");
  const gitignore = await read(".gitignore");
  assert.match(script, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(script, /createHash\("sha256"\)/);
  assert.match(script, /backupBase/);
  assert.match(script, /backupRoot\.startsWith/);
  assert.match(script, /part === "\.\."/);
  assert.match(script, /storage\.listBuckets/);
  assert.match(script, /storage\.from\(bucketId\)\.download/);
  assert.match(script, /flag: "wx"/);
  assert.match(script, /Final Storage backup checksum verification failed/);
  assert.match(script, /parsedSupabaseUrl\.hostname\.toLowerCase\(\) !== expectedHost/);
  assert.match(script, /refusing a cross-project Storage export/);
  assert.match(gitignore, /^\/backups\//m);
});

test("Storage restore validates manifest and checksum before connecting, refuses same-project restore and does not overwrite", async () => {
  const script = await read("scripts/backup/restore-supabase-storage-backup.mjs");
  const promptAt = script.indexOf("await prompt.question");
  const clientAt = script.indexOf("createClient(supabaseUrl, serviceRoleKey");
  assert.ok(promptAt > 0 && clientAt > promptAt, "operator confirmation must happen before remote client creation");
  assert.match(script, /manifest\.source_project_ref === targetProjectRef/);
  assert.match(script, /RESTORE NON-PRODUCTION DISPOSABLE/);
  assert.match(script, /AL_TASK_RESTORE_TARGET_CLASS/);
  assert.match(script, /AL_TASK_DISPOSABLE_RESTORE_TARGET_REF/);
  assert.match(script, /parsedSupabaseUrl\.hostname\.toLowerCase\(\) !== expectedHost/);
  assert.match(script, /upsert: false/);
  assert.match(script, /sha256\(restored\)/);
  assert.match(script, /sha256\(existing\)/);
  assert.match(script, /path escapes its backup directory/);
  assert.doesNotMatch(script, /upsert:\s*true/);
});

test("logical backup and restore reject a mismatched Supabase URL before any remote client or CLI action", async () => {
  const exporter = await read("scripts/backup/create-supabase-storage-backup.mjs");
  const restore = await read("scripts/backup/restore-supabase-storage-backup.mjs");
  assert.match(exporter, /parsedSupabaseUrl\.protocol !== "https:"/);
  assert.match(exporter, /SUPABASE_PROJECT_REF/);
  assert.match(restore, /parsedSupabaseUrl\.protocol !== "https:"/);
  assert.match(restore, /SUPABASE_PROJECT_REF/);
  assert.match(restore, /refusing a cross-project restore/);
});

test("the runbook and report do not mislabel a local PostgreSQL restore as full Supabase recovery", async () => {
  const runbook = await read("docs/phase-a6.4-backup-restore-runbook.md");
  const report = await read("docs/audits/phase-a6.4-backup-restore-readiness.md");
  for (const content of [runbook, report]) {
    assert.match(content, /synthetic PostgreSQL/i);
    assert.match(content, /Supabase Auth/i);
    assert.match(content, /Storage object bytes/i);
    assert.match(content, /not restore-verified/i);
    assert.match(content, /Production remains NO-GO/i);
    assert.match(content, /encrypt/i);
  }
  assert.match(runbook, /separate disposable non-production Supabase project/i);
  assert.match(runbook, /Never use the Production project as a restore target/i);
  assert.match(report, /RPO.*not established/i);
  assert.match(report, /RTO.*not established/i);
});

test("Phase 19.2 remains blocked because its paired rollback is missing and contains a campaign-charge RPC path", async () => {
  const migrationPath = "supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql";
  const migration = await read(migrationPath);
  const rollbackFiles = await readdir(new URL("../../supabase/rollback/", import.meta.url));
  const matchingRollback = rollbackFiles.some((name) =>
    name.includes("20261224164549_phase19_2_db_integrity_restore"),
  );

  assert.equal(matchingRollback, false, "do not claim the Phase 19.2 migration has a paired rollback");
  assert.ok(migration.includes("alter type public.pro_campaign_category add value if not exists"));
  assert.ok(migration.includes("create or replace function public.admin_review_pro_campaign_request"));
  assert.ok(migration.includes("private.apply_wallet_transaction"));
  assert.match(migration, /'campaign_charge'/);

  const report = await read("docs/audits/phase-a6.4-backup-restore-readiness.md");
  const runbook = await read("docs/phase-a6.4-backup-restore-runbook.md");
  for (const doc of [report, runbook]) {
    assert.match(doc, /no paired rollback file/i);
    assert.match(doc, /campaign_charge/);
    assert.match(doc, /not applied/i);
  }
  assert.match(report, /recorded as applied in Production/i);
  assert.match(report, /do not re-run it in Production or propagate it to Staging/i);
  assert.match(runbook, /do not re-run it there or propagate it to Staging/i);
});

test("Phase 19.2 object-by-object recovery matrix records the live ledger state and remains non-executable", async () => {
  const matrix = await read("docs/audits/phase19.2-migration-recovery-matrix.md");
  for (const name of [
    "private.available_tasks_for(uuid)",
    "public.search_available_tasks(text, text, text, integer, integer)",
    "public.admin_review_pro_campaign_request(uuid, boolean, text)",
    "public.create_pro_campaign_request",
    "public.admin_decide_verification",
    "network-evidence",
    "task-proofs",
    "deposit-proofs",
  ]) assert.ok(matrix.includes(name), "missing Phase 19.2 recovery inventory item: " + name);

  assert.match(matrix, /ALREADY APPLIED IN PRODUCTION/i);
  assert.match(matrix, /Staging does not list it/i);
  assert.match(matrix, /campaign_charge/);
  assert.match(matrix, /no paired rollback file/i);
  assert.match(matrix, /not a substitute/i);
  assert.match(matrix, /forward-only/i);
  assert.match(matrix, /pre-migration/i);
  assert.match(matrix, /do not re-run or propagate/i);
});


test("PowerShell backup restores the caller environment and removes incomplete plaintext output on failure", async () => {
  const script = await read("scripts/backup/create-supabase-logical-backup.ps1");
  const previousEnvAt = script.indexOf("$previousUrl = $env:SUPABASE_URL");
  const configuredUrlAt = script.indexOf("if ([string]::IsNullOrWhiteSpace($env:SUPABASE_URL))");
  const finallyAt = script.indexOf("finally {");
  assert.ok(previousEnvAt > 0 && configuredUrlAt > previousEnvAt, "capture original environment before setting the default project URL");
  assert.ok(finallyAt > configuredUrlAt);
  assert.match(script, /if \(-not \$completed -and \(Test-Path -LiteralPath \$destination\)\)/);
  assert.match(script, /Remove-Item -LiteralPath \$destination -Recurse -Force/);
  assert.match(script, /\$completed = \$true/);
});



test("backup manifest distinguishes Auth/Storage data from managed definitions and object bytes", async () => {
  const script = await read("scripts/backup/create-supabase-logical-backup.ps1");
  const report = await read("docs/audits/phase-a6.4-backup-restore-readiness.md");
  const runbook = await read("docs/phase-a6.4-backup-restore-runbook.md");
  assert.match(script, /auth_users_and_auth_data = "included in data\.sql/);
  assert.match(script, /Storage schema metadata included in data\.sql/);
  assert.match(script, /storage_object_bytes = "exported separately/);
  for (const content of [report, runbook]) {
    assert.match(content, /includes.*auth\.users|auth\.users.*includes/i);
    assert.match(content, /managed schema definitions/i);
    assert.match(content, /Storage object bytes.*separately|Storage object bytes.*outside/i);
    assert.match(content, /custom policies and triggers/i);
  }
});

test("PowerShell failure cleanup runs before rethrow and avoids terminating Write-Error", async () => {
  const script = await read("scripts/backup/create-supabase-logical-backup.ps1");
  const catchAt = script.indexOf("catch {");
  const cleanupAt = script.indexOf("Remove-Item -LiteralPath $destination -Recurse -Force", catchAt);
  const rethrowAt = script.indexOf("throw $failure", catchAt);
  assert.ok(catchAt >= 0 && cleanupAt > catchAt && rethrowAt > cleanupAt);
  assert.doesNotMatch(script.slice(catchAt, script.indexOf("finally {", catchAt)), /Write-Error/);
});


test("Storage backup/restore binds object paths to validated manifest bucket identities", async () => {
  const exporter = await read("scripts/backup/create-supabase-storage-backup.mjs");
  const restore = await read("scripts/backup/restore-supabase-storage-backup.mjs");
  assert.match(exporter, /function cleanBucketId\(value\)/);
  assert.match(exporter, /id: cleanBucketId\(bucket\.id\)/);
  assert.match(restore, /const sourceBucketIds = new Set\(\)/);
  assert.match(restore, /sourceBucketIds\.has\(item\.bucket_id\)/);
  assert.match(restore, /Number\.isSafeInteger\(item\.bytes\)/);
  assert.match(restore, /\[a-f0-9\]\{64\}/);
  assert.match(restore, /expectedRelativePath/);
});

 
test("A.6.4 standalone review workflow targets main without a stacked A.6.3 base", async () => {
  const workflow = await read(".github/workflows/phase-a6.4-backup-restore-readiness.yml");
  assert.match(workflow, /push:\s*\n\s+branches:\s*\n\s+- security\/a6\.4-main-integration-2026-12-28/);
  assert.match(workflow, /pull_request:\s*\n\s+branches:\s*\n\s+- main/);
  assert.doesNotMatch(workflow, /phase-a6\.3-browser-beta-2026-12-27/);
});

