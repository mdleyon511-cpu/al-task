import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("A5.4 reuses the existing private image-only task-proofs bucket and SELECT-only owner/reviewer policy", () => {
  const migration = read("../../supabase/migrations/20261226153000_phase_a3_storage_ownership_policies.sql");
  assert.match(migration, /'task-proofs','task-proofs',false,5242880,array\['image\/png','image\/jpeg','image\/webp'\]/);
  assert.match(migration, /create policy a34_task_proofs_read[\s\S]*?for select to authenticated/);
  assert.match(migration, /storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)\)::text/);
  assert.match(migration, /private\.has_admin_permission\('task_reviews\.view'\)/);
  assert.doesNotMatch(migration, /create policy[^;]*task-proofs[^;]*for (insert|update|delete)/i);
  assert.doesNotMatch(migration, /\('deposit-proofs'\s*,/);
});

test("A5.4 uses the same local-only Storage catalog already created by the A.4 bootstrap", () => {
  const bootstrap = read("../../tests/fixtures/phase-a4/postgres-bootstrap.sql");
  assert.match(bootstrap, /create schema if not exists storage/);
  assert.match(bootstrap, /create table storage\.buckets/);
  assert.match(bootstrap, /create table storage\.objects/);
  assert.match(bootstrap, /alter table storage\.buckets enable row level security/);
  assert.match(bootstrap, /alter table storage\.objects enable row level security/);
  assert.match(bootstrap, /create or replace function storage\.foldername\(name text\)/);
  assert.doesNotMatch(bootstrap, /https?:\/\/|fetch\(|signedurl|createSignedUrl|upload\(/i);
});

test("A5.4 runner applies only the forward path-binding migration and preserves A3.4/A5.1 Storage policy state", () => {
  const runner = read("../../scripts/qa/phase-a5.4-task-proof-storage-scratch-replay.mjs");
  assert.match(runner, /validateScratchDatabaseUrl/);
  assert.match(runner, /REQUIRED_DATABASE = "al_task_a4_scratch"/);
  assert.match(runner, /storage-catalog-ready/);
  assert.match(runner, /a34StorageMigrationExecuted: false/);
  assert.match(runner, /20261227120000_phase_a5_4_worker_proof_path_binding\.sql/);
  assert.match(runner, /runPsql\(databaseUrl, pathBindingMigration, pathBindingMigrationPath\)/);
  assert.match(runner, /pathBindingMigrationExecuted: true/);
  assert.match(runner, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(runner, /phase_a5_4_task_proof_storage_scratch_test\.sql/);
  assert.match(runner, /stagingTouched: false/);
  assert.match(runner, /productionTouched: false/);
});

test("A5.4 forward migration binds proof path to the authenticated Worker and exact reservation without editing Phase02 history", () => {
  const migration = read("../../supabase/migrations/20261227120000_phase_a5_4_worker_proof_path_binding.sql");
  const historical = read("../../supabase/migrations/20261105120800_business_functions.sql");
  assert.match(migration, /create or replace function public\.submit_task\(/);
  assert.match(migration, /split_part\(v_path, '\/', 1\) <> v_uid::text/);
  assert.match(migration, /split_part\(v_path, '\/', 2\) <> p_reservation_id::text/);
  assert.match(migration, /proof_screenshot_path_invalid/);
  assert.match(migration, /\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{12\}/);
  assert.match(migration, /\b(begin;[\s\S]*commit;)\s*$/i);
  assert.doesNotMatch(migration, /wallet_transactions|apply_wallet_transaction|deposit_requests|withdrawal_requests/i);
  assert.doesNotMatch(historical, /proof_screenshot_path_invalid|split_part\(v_path/);
});

test("A5.4 task action derives its proof path from server session identity and exact reservation", () => {
  const actions = read("../../src/lib/tasks/actions.ts");
  const flows = read("../../src/lib/tasks/core/flows.ts");
  const server = read("../../src/lib/phase06/server.ts");
  assert.match(actions, /"use server"/);
  assert.match(actions, /sessionDeps\(\)/);
  assert.match(actions, /storageFor\("task-proofs"\)/);
  assert.match(flows, /d\.user\?\.accountActive !== true/);
  assert.match(flows, /\$\{d\.user!\.id\}\/\$\{raw\.reservationId\}\/\$\{\(d\.uuid/);
  assert.match(flows, /d\.storage\.upload\(path, v\.image\.bytes, v\.image\.mime\)/);
  assert.match(flows, /if \(r\.error\) \{ await d\.storage\.remove\(path\)/);
  assert.match(flows, /proof_screenshot_path_invalid/);
  assert.match(server, /service_is_account_active/);
  assert.match(server, /service\.storage\.from\(bucket\)\.upload\(path, bytes/);
  assert.match(server, /upsert: false/);
});

test("A5.4 worker proof failure removes the uploaded object and the existing regression covers it", () => {
  const flows = read("../../src/lib/tasks/core/flows.ts");
  const tests = read("../../tests/phase06/cores.test.mjs");
  assert.match(flows, /await d\.storage\.remove\(path\)/);
  assert.match(tests, /submit flow: proof is validated, stored under the SESSION user's folder, removed again if the database refuses/);
  assert.match(tests, /orphan proof removed/);
  assert.match(tests, /inactive account must not call the service-role Storage uploader/);
});

test("A5.4 evidence route signs only registered paths for an owner or exact task reviewer", () => {
  const access = read("../../src/lib/admin/core/access.ts");
  const route = read("../../src/app/admin/evidence/route.ts");
  assert.match(access, /"task-proofs": \{ permission: "task_reviews\.view", table: "task_submissions", column: "proof_screenshot_path" \}/);
  assert.match(route, /requireVerifiedUser/);
  assert.match(route, /loadAdminPermissions/);
  assert.match(route, /decideEvidence/);
  assert.match(route, /\.from\(d\.table\)\.select\("id"\)\.eq\(d\.column, d\.path\)/);
  assert.match(route, /createSignedUrl\(d\.path, SIGNED_URL_SECONDS\)/);
  assert.match(access, /SIGNED_URL_SECONDS = 60/);
  assert.match(route, /Cache-Control.*no-store/);
});

test("A5.4 SQL regression covers direct RPC path rejection, Storage owner/admin scope, anonymous/write denial and rollback", () => {
  const sql = read("../../supabase/tests/phase_a5_4_task_proof_storage_scratch_test.sql");
  for (const marker of [
    "A5.4 requires the isolated PostgreSQL 17.12 scratch database",
    "task-proofs",
    "deposit-proofs",
    "a54.worker_a_path",
    "a54.worker_b_path",
    "wrong owner proof path",
    "wrong reservation proof path",
    "proof_screenshot_path_invalid",
    "worker_a_read",
    "worker_b_read",
    "moderator",
    "support_admin",
    "al_support_read_own",
    "al_support_read_admin",
    "orphan-unregistered.png",
    "Storage upload was not denied",
    "rollback;",
  ]) assert.ok(sql.toLowerCase().includes(marker.toLowerCase()), "missing A5.4 assertion: " + marker);
  assert.doesNotMatch(sql, /\b(insert\s+into|update|delete\s+from|truncate\s+table)\s+public\.(?:wallets|wallet_transactions|deposit_requests|withdrawal_requests)\b/i);
  assert.doesNotMatch(sql, /apply_wallet_transaction/i);
  assert.match(sql, /set local role anon/);
  assert.match(sql, /set local role authenticated/);
  assert.match(sql, /private\.has_admin_permission\('task_reviews\.view'\)/);
});

test("A5.4 states the scratch boundary honestly: metadata only, no bytes or Storage API simulation", () => {
  const runner = read("../../scripts/qa/phase-a5.4-task-proof-storage-scratch-replay.mjs");
  const bootstrap = read("../../tests/fixtures/phase-a4/postgres-bootstrap.sql");
  assert.match(runner, /syntheticProofMetadataOnly: true/);
  assert.match(runner, /physicalStorageUploads: false/);
  assert.match(runner, /StorageHttpApiOrSignedUrlSimulation: false/);
  assert.match(bootstrap, /create table storage\.objects/);
});
