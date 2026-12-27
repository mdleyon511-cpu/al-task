import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateScratchDatabaseUrl } from "./phase-a4-nonfinancial-scratch-replay.mjs";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const REQUIRED_DATABASE = "al_task_a4_scratch";
const REQUIRED_VERSION = "170012";

function readRepoFile(path) {
  return readFileSync(resolve(ROOT, path), "utf8");
}
function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function psqlArgs(databaseUrl) {
  return ["-X", "--no-psqlrc", "--set=ON_ERROR_STOP=1", "--quiet", "--tuples-only", "--no-align", "--dbname", databaseUrl.href];
}
function runPsql(databaseUrl, sql, label) {
  const result = spawnSync("psql", psqlArgs(databaseUrl), {
    input: sql, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  });
  if (result.error) throw new Error("A5.3 " + label + " could not start psql: " + result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "psql exited unsuccessfully").trim();
    throw new Error("A5.3 " + label + " failed (exit " + result.status + "):\n" + detail.slice(-8000));
  }
  return (result.stdout || "").trim();
}
function ensureNoHostedCredentials() {
  const forbidden = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN", "NEXT_PUBLIC_SUPABASE_URL"];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length > 0) throw new Error("A5.3 scratch process refuses hosted Supabase credentials/environment values: " + present.join(", "));
}
function extractDollarFunction(sql, functionName, label) {
  const marker = "create or replace function " + functionName + "(";
  const start = sql.indexOf(marker);
  if (start < 0 || sql.indexOf(marker, start + marker.length) >= 0) {
    throw new Error("A5.3 expected exactly one source function for " + label + ".");
  }
  const bodyStart = sql.indexOf("as $$", start);
  const end = bodyStart < 0 ? -1 : sql.indexOf("\n$$;", bodyStart);
  if (bodyStart < 0 || end < 0) throw new Error("A5.3 could not find the dollar-quoted body for " + label + ".");
  const extracted = sql.slice(start, end + 4);
  if (!/set search_path\s*=\s*''/i.test(extracted) && !/set search_path\s*=\s*''/i.test(sql.slice(start, bodyStart))) {
    throw new Error("A5.3 refuses " + label + " without an empty pinned search_path.");
  }
  return extracted;
}

export function buildPhase02NonFinancialTaskRpcSlice(sql) {
  if (typeof sql !== "string") throw new TypeError("Phase02 business-functions SQL must be a string.");
  const signatures = [
    ["private.close_campaign", "non-financial campaign closure helper"],
    ["public.reserve_task", "worker reservation RPC"],
    ["public.submit_task", "worker proof submission RPC"],
    ["public.report_task_issue", "worker task issue report RPC"],
  ];
  const functions = signatures.map(([signature, label]) => extractDollarFunction(sql, signature, label));

  const closeIndex = functions[0].indexOf("unspent_amount_at_close = (c.quantity_total - c.submitted_count) * c.advertiser_price_snapshot / 1000");
  if (closeIndex < 0 || functions[0].split("unspent_amount_at_close =").length !== 2) {
    throw new Error("A5.3 refuses an unexpected campaign closure financial-metadata assignment.");
  }
  functions[0] = functions[0].replace(
    "unspent_amount_at_close = (c.quantity_total - c.submitted_count) * c.advertiser_price_snapshot / 1000",
    "unspent_amount_at_close = null -- A5.3 scratch boundary: do not calculate or persist monetary close analytics",
  );

  if (functions.some((fn) => /private\.apply_wallet_transaction|wallet_transactions|wallets|deposit_requests|withdrawal_requests|worker_reward_credit|campaign_charge|withdrawal_payout/i.test(fn))) {
    throw new Error("A5.3 extracted worker-task slice unexpectedly references a wallet/finance operation.");
  }
  if (!functions[1].includes("private.campaign_held_slots")
      || !functions[1].includes("campaign_capacity_exhausted")
      || !functions[2].includes("proof_screenshot_required")
      || !functions[2].includes("proof_screenshot_path_invalid")
      || !functions[2].includes("split_part(v_path, '/', 1) <> v_uid::text")
      || !functions[2].includes("split_part(v_path, '/', 2) <> p_reservation_id::text")
      || !functions[2].includes("ts_screenshot_path_key")
      || !functions[3].includes("v_count >= 10")
      || !functions[3].includes("private.close_campaign")) {
    throw new Error("A5.3 refuses an unexpected worker task lifecycle source contract.");
  }

  const grants = [
    "",
    "-- A5.3 scratch-only RPC boundary: user task lifecycle only.",
    "revoke all on function private.require_active_user() from public, anon, authenticated, service_role;",
    "revoke all on function private.close_campaign(uuid, public.campaign_status, text) from public, anon, authenticated, service_role;",
    "revoke all on function public.reserve_task(uuid) from public, anon, authenticated, service_role;",
    "grant execute on function public.reserve_task(uuid) to authenticated;",
    "revoke all on function public.submit_task(uuid, text, text) from public, anon, authenticated, service_role;",
    "grant execute on function public.submit_task(uuid, text, text) to authenticated;",
    "revoke all on function public.report_task_issue(uuid, public.task_issue_category, text) from public, anon, authenticated, service_role;",
    "grant execute on function public.report_task_issue(uuid, public.task_issue_category, text) to authenticated;",
    "",
  ].join("\n");
  return functions.join("\n\n") + grants;
}

function assertA52Baseline(databaseUrl) {
  const identity = runPsql(databaseUrl, [
    "select current_database() || '|' || current_setting('server_version_num') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')) || '|'",
    "  || (select count(*) from pg_policies where schemaname='public') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity);",
  ].join("\n"), "A5.2 baseline preflight");
  if (identity !== REQUIRED_DATABASE + "|" + REQUIRED_VERSION + "|39|36|39") {
    throw new Error("A5.3 refuses an unverified A5.2 baseline. Received: " + identity);
  }
  const accountGuard = runPsql(databaseUrl, [
    "select case when to_regprocedure('private.require_active_user()') is not null",
    "  and not has_function_privilege('authenticated','private.require_active_user()','EXECUTE')",
    "  and not has_function_privilege('service_role','private.require_active_user()','EXECUTE')",
    "  then '1' else '0' end;",
  ].join("\n"), "A3.5 active-account guard preflight");
  if (accountGuard !== "1") throw new Error("A5.3 requires the existing A3.5 private.require_active_user() guard with its API-denied ACL.");
  const finance = runPsql(databaseUrl, [
    "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace",
    "where n.nspname='public' and c.relkind in ('r','p')",
    "  and c.relname = any(array['wallets','wallet_transactions','payment_methods','exchange_rate_quotes','deposit_requests','withdrawal_requests']);",
  ].join("\n"), "finance exclusion preflight");
  if (finance !== "0") throw new Error("A5.3 refuses a scratch database containing finance tables.");
  const absent = runPsql(databaseUrl, [
    "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace",
    "where n.nspname in ('public','private') and p.proname=any(array['reserve_task','submit_task','report_task_issue','close_campaign']);",
  ].join("\n"), "task RPC preflight");
  if (absent !== "0") throw new Error("A5.3 refuses a scratch baseline where a task RPC/helper already exists.");
}

function main() {
  ensureNoHostedCredentials();
  const databaseUrl = validateScratchDatabaseUrl(process.env.A4_SCRATCH_DATABASE_URL);
  assertA52Baseline(databaseUrl);

  const sourcePath = "supabase/migrations/20261105120800_business_functions.sql";
  const source = readRepoFile(sourcePath);
  const appliedSql = buildPhase02NonFinancialTaskRpcSlice(source);
  runPsql(databaseUrl, appliedSql, sourcePath + " (exact-source worker-task RPC slice)");

  const testPath = "supabase/tests/phase_a5_3_task_rpc_scratch_test.sql";
  runPsql(databaseUrl, readRepoFile(testPath), testPath);
  const invariantPath = "tests/fixtures/phase-a5.3/task-rpc-final-invariants.sql";
  runPsql(databaseUrl, readRepoFile(invariantPath), invariantPath);

  console.log(JSON.stringify({
    suite: "AL Task A5.3 non-financial Worker task lifecycle RPC PostgreSQL scratch replay",
    sourcePath,
    sourceSha256: sha256(source),
    appliedSliceSha256: sha256(appliedSql),
    database: REQUIRED_DATABASE,
    postgresServerVersion: "17.12",
    extractedFunctions: [
      "private.close_campaign(uuid,public.campaign_status,text) [unspent financial metadata omitted; reuses A3.5 require_active_user guard]",
      "public.reserve_task(uuid)",
      "public.submit_task(uuid,text,text)",
      "public.report_task_issue(uuid,public.task_issue_category,text)",
    ],
    regressionTests: [
      { path: testPath, status: "passed", fixturesRolledBack: true },
      { path: invariantPath, status: "passed" },
    ],
    onlyAuthenticatedWorkerTaskRpcGrants: true,
    financeExcluded: true,
    walletChargeAndRewardSettlementExcluded: true,
    storageObjectsUploaded: false,
    seedExecuted: false,
    hostedSupabaseCredentialsUsed: false,
    stagingTouched: false,
    productionTouched: false,
    realMoneyOrWalletOperations: false,
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : "A5.3 task RPC scratch replay failed.");
    process.exitCode = 1;
  }
}
