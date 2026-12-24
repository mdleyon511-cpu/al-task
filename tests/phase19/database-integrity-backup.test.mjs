import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (file) => readFile(new URL("../../" + file, import.meta.url), "utf8");

test("Phase 19.2 migration restores the current UI RPC contracts", async () => {
  const sql = await read("supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql");
  for (const signature of [
    "public.search_available_tasks(",
    "private.available_tasks_for(",
    "public.get_task_details(",
    "public.cancel_task_reservation(",
    "public.get_my_campaign_stats(",
    "public.admin_dashboard_stats(",
    "public.admin_list_campaigns(",
    "public.admin_list_submissions(",
    "public.admin_list_task_reports(",
    "public.admin_list_verification_queue(",
    "public.admin_decide_verification(",
    "public.admin_review_queue_submission(",
    "public.admin_resolve_task_report(",
    "public.create_pro_campaign_request(",
    "public.admin_review_pro_campaign_request(",
  ]) assert.ok(sql.includes("function " + signature) || sql.includes("function " + signature.replace("function ", "")), "missing RPC contract: " + signature);
});

test("Phase 19.2 migration uses the current append-only Phase 10 evidence guard", async () => {
  const sql = await read("supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql");
  assert.match(sql, /public\.record_network_account_evidence\(/);
  assert.match(sql, /public\.admin_review_verification\(/);
  assert.match(sql, /e\.meets_requirements/);
  assert.match(sql, /network_account_verification_attempts/);
  assert.doesNotMatch(sql, /create\s+table(?:\s+if\s+not\s+exists)?\s+public\.network_account_screenshots/i);
  assert.doesNotMatch(sql, /create\s+table(?:\s+if\s+not\s+exists)?\s+public\.campaign_events/i);
  assert.doesNotMatch(sql, /create\s+table(?:\s+if\s+not\s+exists)?\s+private\.rate_limits/i);
});

test("Pro requests derive price in Postgres and remain owner/Admin read-only from the browser", async () => {
  const sql = await read("supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql");
  for (const category of ["instagram", "tiktok", "facebook", "telegram", "threads", "android_app_download"]) {
    assert.match(sql, new RegExp("alter type public\\.pro_campaign_category add value if not exists '" + category + "'", "i"));
  }
  assert.match(sql, /total_price\s+numeric\(20,8\)\s+generated always as \(quantity::numeric \* 0\.05::numeric\) stored/i);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /grant select on table public\.pro_campaign_requests to authenticated, service_role/i);
  assert.match(sql, /create policy pcr_select_own/i);
  assert.match(sql, /create policy pcr_select_admin/i);
  assert.match(sql, /grant execute on function public\.create_pro_campaign_request[\s\S]*?to authenticated/i);
  assert.match(sql, /grant execute on function public\.admin_review_pro_campaign_request[\s\S]*?to authenticated/i);
  assert.match(sql, /'pro_campaigns\.review'[\s\S]*?'super_admin', 'moderator'/i);
});

test("all restored privileged RPCs pin an empty search_path and explicitly revoke anon", async () => {
  const sql = await read("supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql");
  const functionBlocks = [...sql.matchAll(/create or replace function ([\w.]+)\([\s\S]*?\n\$function\$/gi)];
  assert.ok(functionBlocks.length >= 14, "expected a substantial RPC restoration set");
  for (const block of functionBlocks) {
    const body = block[0];
    if (!/security definer/i.test(body)) continue;
    assert.match(body, /set search_path = ''/i, "missing pinned path in " + block[1]);
  }
  assert.match(sql, /revoke all on function public\.admin_dashboard_stats\(\) from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function public\.admin_dashboard_stats\(\) to authenticated/i);
  assert.match(sql, /revoke all on function public\.admin_decide_verification[\s\S]*?from public, anon, authenticated, service_role/i);
});

test("Phase 19.2 restores only private Phase 06 storage buckets and read policies", async () => {
  const sql = await read("supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql");
  for (const bucket of ["network-evidence", "task-proofs", "deposit-proofs"]) {
    assert.match(sql, new RegExp("\\('" + bucket + "', '" + bucket + "', false, 5242880"));
    assert.match(sql, new RegExp("bucket_id = '" + bucket + "'"));
  }
  assert.doesNotMatch(sql, /insert into storage\.buckets[\s\S]*?\('public-[^']+',\s*'public-[^']+',\s*true/i);
  assert.match(sql, /for select to authenticated/i);
  assert.doesNotMatch(sql, /create policy[\s\S]*?for insert to authenticated/i);
});

test("backup exports Storage objects with safe paths and SHA-256 metadata", async () => {
  const script = await read("scripts/backup/create-supabase-storage-backup.mjs");
  assert.match(script, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(script, /createHash\("sha256"\)/);
  assert.match(script, /relative_path: "files\/"/);
  assert.match(script, /part === "\.\."/);
  assert.match(script, /storage\.listBuckets/);
  assert.match(script, /storage\.from\(bucketId\)\.download/);
  assert.match(script, /flag: "wx"/);
});

test("Storage restore refuses the source project and never overwrites target objects", async () => {
  const script = await read("scripts/backup/restore-supabase-storage-backup.mjs");
  assert.match(script, /manifest\.source_project_ref === targetProjectRef/);
  assert.match(script, /RESTORE NON-PRODUCTION/);
  assert.match(script, /upsert: false/);
  assert.match(script, /sha256\(restored\)/);
  assert.match(script, /sha256\(existing\)/);
  assert.doesNotMatch(script, /upsert:\s*true/);
});

test("PowerShell backup manifest includes Auth data and Storage object export", async () => {
  const script = await read("scripts/backup/create-supabase-logical-backup.ps1");
  assert.match(script, /--data-only/);
  assert.match(script, /--schema=auth,storage/);
  assert.match(script, /create-supabase-storage-backup\.mjs/);
  assert.match(script, /auth_users_and_auth_data = "included in data\.sql/);
  assert.match(script, /storage_object_bytes = "exported separately/);
  assert.match(script, /restore_drill = "not_performed"/);
});

test("npm test includes Phase 19 regression contracts", async () => {
  const packageJson = JSON.parse(await read("package.json"));
  assert.match(packageJson.scripts.test, /tests\/phase19\/\*\.test\.mjs/);
});
