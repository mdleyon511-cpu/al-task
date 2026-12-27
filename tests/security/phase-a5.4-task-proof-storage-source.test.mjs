import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("A5.4 uses the existing private image-only task-proofs bucket and SELECT-only owner/reviewer policy", () => {
  const migration = read("../../supabase/migrations/20261226153000_phase_a3_storage_ownership_policies.sql");
  assert.match(migration, /'task-proofs','task-proofs',false,5242880,array\['image\/png','image\/jpeg','image\/webp'\]/);
  assert.match(migration, /create policy a34_task_proofs_read[\s\S]*?for select to authenticated/);
  assert.match(migration, /storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)\)::text/);
  assert.match(migration, /private\.has_admin_permission\('task_reviews\.view'\)/);
  assert.doesNotMatch(migration, /create policy[^;]*task-proofs[^;]*for (insert|update|delete)/i);
  assert.doesNotMatch(migration, /deposit-proofs/);
});

test("A5.4 scratch catalog adapter is local metadata-only and enforces Storage RLS", () => {
  const adapter = read("../../tests/fixtures/phase-a5.4/storage-catalog-adapter.sql");
  assert.match(adapter, /create schema storage/);
  assert.match(adapter, /create table storage\.buckets/);
  assert.match(adapter, /create table storage\.objects/);
  assert.match(adapter, /alter table storage\.buckets enable row level security/);
  assert.match(adapter, /alter table storage\.objects enable row level security/);
  assert.match(adapter, /create function storage\.foldername\(name text\)/);
  assert.match(adapter, /grant select, insert on storage\.objects to anon, authenticated/);
  assert.doesNotMatch(adapter, /https?:\/\/|fetch\(|signedurl|createSignedUrl|upload\(/i);
});

test("A5.4 runner refuses hosted credentials and executes only exact A3.4 source on the fixed loopback scratch DB", () => {
  const runner = read("../../scripts/qa/phase-a5.4-task-proof-storage-scratch-replay.mjs");
  assert.match(runner, /validateScratchDatabaseUrl/);
  assert.match(runner, /127\.0\.0\.1/);
  assert.match(runner, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(runner, /20261226153000_phase_a3_storage_ownership_policies\.sql/);
  assert.match(runner, /phase_a5_4_task_proof_storage_scratch_test\.sql/);
  assert.match(runner, /stagingTouched: false/);
  assert.match(runner, /productionTouched: false/);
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

test("A5.4 SQL regression covers owner isolation, exact Admin scope, anonymous/write denial, orphan metadata and rollback", () => {
  const sql = read("../../supabase/tests/phase_a5_4_task_proof_storage_scratch_test.sql");
  for (const marker of [
    "A5.4 requires the isolated PostgreSQL 17.12 scratch database",
    "task-proofs",
    "deposit-proofs",
    "a54.worker_a_path",
    "a54.worker_b_path",
    "a54.worker_a_read",
    "a54.worker_b_read",
    "a54.moderator",
    "a54.support_admin",
    "orphan-unregistered.png",
    "Storage upload was not denied",
    "rollback;",
  ]) assert.ok(sql.toLowerCase().includes(marker.toLowerCase()), "missing A5.4 assertion: " + marker);
  assert.doesNotMatch(sql, /wallet_transactions|apply_wallet_transaction|deposit_requests|withdrawal_requests/i);
  assert.match(sql, /set local role anon/);
  assert.match(sql, /set local role authenticated/);
  assert.match(sql, /private\.has_admin_permission\('task_reviews\.view'\)/);
});

test("A5.4 makes the proof Storage boundary explicit without pretending to upload bytes or create signed URLs in scratch", () => {
  const runner = read("../../scripts/qa/phase-a5.4-task-proof-storage-scratch-replay.mjs");
  const adapter = read("../../tests/fixtures/phase-a5.4/storage-catalog-adapter.sql");
  assert.match(runner, /syntheticProofMetadataOnly: true/);
  assert.match(runner, /physicalStorageUploads: false/);
  assert.match(runner, /StorageHttpApiOrSignedUrlSimulation: false/);
  assert.match(adapter, /does NOT implement the Storage HTTP API/);
});
