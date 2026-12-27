import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("A6.2 workflow replays the complete database dependency chain in order on disposable PostgreSQL", () => {
  const workflow = read(".github/workflows/phase-a6.2-db-rls-storage-regression.yml");
  const ordered = [
    "npm ci",
    "npm run qa:phase-a6.2-db-rls-storage-contract",
    "npm run qa:phase-a4-scratch",
    "npm run qa:phase-a5-phase07-scratch",
    "npm run qa:phase-a5.2-scratch",
    "npm run qa:phase-a5.3-task-rpc-scratch",
    "npm run qa:phase-a5.4-task-proof-storage-scratch",
    "npm run qa:phase-a6.2-db-rls-storage-scratch",
  ];
  let previous = -1;
  for (const command of ordered) {
    const index = workflow.indexOf(command);
    assert.ok(index > previous, "dependency order missing or incorrect: " + command);
    previous = index;
  }
  assert.match(workflow, /image:\s*postgres:17\.12/);
  assert.match(workflow, /al_task_a4_scratch/);
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.doesNotMatch(workflow, /secrets\.|SUPABASE_SERVICE_ROLE_KEY:|CRON_SECRET:|SMTP_PASSWORD:/i);
  assert.doesNotMatch(workflow, /supabase db push|supabase migration up|vercel deploy|next deploy/i);
});

test("A6.2 runner is fixed to the local PostgreSQL scratch database and rejects hosted credentials", () => {
  const runner = read("scripts/qa/phase-a6.2-db-rls-storage-scratch-replay.mjs");
  assert.match(runner, /validateScratchDatabaseUrl/);
  assert.match(runner, /REQUIRED_DATABASE = "al_task_a4_scratch"/);
  assert.match(runner, /REQUIRED_VERSION = "170012"/);
  assert.match(runner, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(runner, /SUPABASE_ACCESS_TOKEN/);
  assert.match(runner, /NEXT_PUBLIC_SUPABASE_URL/);
  assert.match(runner, /phase_a6_2_integrated_rls_storage_regression\.sql/);
  assert.match(runner, /rlsAutoEnableEventTrigger: "deferred-not-applied-in-A4-A5-safe-replay-scope"/);
  assert.match(runner, /migrationsAppliedOnlyToDisposableScratch: true/);
  assert.match(runner, /stagingTouched: false/);
  assert.match(runner, /productionTouched: false/);
  assert.match(runner, /walletPaymentDepositWithdrawalOrSettlementOperations: false/);
});

test("A6.2 SQL verifies all public tables have RLS, policy inventory, Admin catalogue and default-deny grants", () => {
  const sql = read("supabase/tests/phase_a6_2_integrated_rls_storage_regression.sql");
  for (const marker of [
    "al_task_a4_scratch",
    "170012",
    "v_tables <> 39 or v_rls_tables <> 39 or v_public_policies <> 36",
    "v_anon_policies <> 0",
    "v_admin_roles <> 4 or v_admin_permissions < 43 or v_admin_role_links < 77",
    "v_admin_assignments <> 0",
    "v_admin_api_functions <> 0",
    "public.reserve_task(uuid)",
    "public.submit_task(uuid,text,text)",
    "public.report_task_issue(uuid,public.task_issue_category,text)",
    "close_campaign",
    "public.profiles",
    "account_status",
    "storage.objects",
    "network-evidence",
    "task-proofs",
    "support-attachments",
    "al_support_read_own",
    "al_support_read_admin",
    "v_public_definers_without_search_path <> 0",
    "rollback;",
  ]) assert.ok(sql.toLowerCase().includes(marker.toLowerCase()), "missing A6.2 assertion: " + marker);
  assert.doesNotMatch(sql, /\b(insert\s+into|update|delete\s+from|truncate\s+table|create|alter|drop)\s+(?:public|private|storage)\./i);
  assert.doesNotMatch(sql, /\b(insert\s+into|update|delete\s+from|truncate\s+table)\s+(?:public|private)\.(?:wallets|wallet_transactions|deposit_requests|withdrawal_requests)\b/i);
  assert.doesNotMatch(sql, /\bselect\s+(?:private\.)?apply_wallet_transaction\s*\(/i);
});

test("A6.2 checks the forward A5.4 migration without rewriting Phase02 historical SQL", () => {
  const forward = read("supabase/migrations/20261227120000_phase_a5_4_worker_proof_path_binding.sql");
  const history = read("supabase/migrations/20261105120800_business_functions.sql");
  assert.match(forward, /proof_screenshot_path_invalid/);
  assert.match(forward, /split_part\(v_path, '\/', 1\) <> v_uid::text/);
  assert.match(forward, /split_part\(v_path, '\/', 2\) <> p_reservation_id::text/);
  assert.doesNotMatch(history, /proof_screenshot_path_invalid|split_part\(v_path/);
});

test("A6.2 npm script invokes only the integrated scratch regression runner", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(
    pkg.scripts["qa:phase-a6.2-db-rls-storage-scratch"],
    "node scripts/qa/phase-a6.2-db-rls-storage-scratch-replay.mjs"
  );
});
