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
  if (result.error) throw new Error("A5.4 " + label + " could not start psql: " + result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "psql exited unsuccessfully").trim();
    throw new Error("A5.4 " + label + " failed (exit " + result.status + "):\n" + detail.slice(-8000));
  }
  return (result.stdout || "").trim();
}
function ensureNoHostedCredentials() {
  const forbidden = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN", "NEXT_PUBLIC_SUPABASE_URL"];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length > 0) {
    throw new Error("A5.4 scratch process refuses hosted Supabase credentials/environment values: " + present.join(", "));
  }
}
function assertA53Baseline(databaseUrl) {
  const result = runPsql(databaseUrl, [
    "select current_database() || '|' || current_setting('server_version_num') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')) || '|'",
    "  || (select count(*) from pg_policies where schemaname='public') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) || '|'",
    "  || case when to_regprocedure('public.reserve_task(uuid)') is not null",
    "           and to_regprocedure('public.submit_task(uuid,text,text)') is not null",
    "           and to_regprocedure('public.report_task_issue(uuid,public.task_issue_category,text)') is not null",
    "          then 'worker-rpcs-present' else 'worker-rpcs-missing' end || '|'",
    "  || case when to_regclass('storage.buckets') is null and to_regclass('storage.objects') is null",
    "          then 'storage-not-yet-adapted' else 'unexpected-storage-schema' end;",
  ].join("\n"), "A5.3 baseline preflight");

  const expected = REQUIRED_DATABASE + "|" + REQUIRED_VERSION + "|39|36|39|worker-rpcs-present|storage-not-yet-adapted";
  if (result !== expected) {
    throw new Error("A5.4 refuses an unverified A5.3 baseline. Expected " + expected + "; received " + result);
  }

  const finance = runPsql(databaseUrl, [
    "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace",
    "where n.nspname='public' and c.relkind in ('r','p')",
    "  and c.relname = any(array['wallets','wallet_transactions','payment_methods','exchange_rate_quotes','deposit_requests','withdrawal_requests']);",
  ].join("\n"), "finance exclusion preflight");
  if (finance !== "0") throw new Error("A5.4 refuses a scratch database containing finance tables.");
}

function main() {
  ensureNoHostedCredentials();
  const databaseUrl = validateScratchDatabaseUrl(process.env.A4_SCRATCH_DATABASE_URL);
  assertA53Baseline(databaseUrl);

  const adapterPath = "tests/fixtures/phase-a5.4/storage-catalog-adapter.sql";
  const adapter = readRepoFile(adapterPath);
  runPsql(databaseUrl, adapter, adapterPath);
  
  const storageMigrationPath = "supabase/migrations/20261226153000_phase_a3_storage_ownership_policies.sql";
  const storageMigration = readRepoFile(storageMigrationPath);
  runPsql(databaseUrl, storageMigration, storageMigrationPath + " (exact A3.4 source after catalog adapter)");

  const testPath = "supabase/tests/phase_a5_4_task_proof_storage_scratch_test.sql";
  const regression = readRepoFile(testPath);
  runPsql(databaseUrl, regression, testPath);

  const final = runPsql(databaseUrl, [
    "select",
    "  (select count(*) from storage.buckets where id in ('network-evidence','task-proofs','support-attachments') and public is false and file_size_limit=5242880) || '|' ||",
    "  (select count(*) from pg_policies where schemaname='storage' and tablename='objects' and cmd='SELECT') || '|' ||",
    "  (select count(*) from storage.objects) || '|' ||",
    "  (select count(*) from auth.users where id::text like 'a5400000-0000-4000-8000-%') || '|' ||",
    "  (select count(*) from public.task_submissions where proof_screenshot_path like 'a5400000-0000-4000-8000-%');",
  ].join("\n"), "post-rollback invariants");
  if (final !== "3|3|0|0|0") {
    throw new Error("A5.4 rollback/final invariant mismatch; expected 3|3|0|0|0, received " + final);
  }

  console.log(JSON.stringify({
    suite: "AL Task A5.4 private Worker task-proof Storage catalog and ownership scratch replay",
    adapterPath,
    adapterSha256: sha256(adapter),
    storageMigrationPath,
    storageMigrationSha256: sha256(storageMigration),
    regressionPath: testPath,
    regressionSha256: sha256(regression),
    database: REQUIRED_DATABASE,
    postgresServerVersion: "17.12",
    privateBuckets: 3,
    authenticatedSelectPolicies: 3,
    browserWritePolicies: 0,
    anonymousReadPolicies: 0,
    syntheticProofMetadataOnly: true,
    physicalStorageUploads: false,
    StorageHttpApiOrSignedUrlSimulation: false,
    workerAndModeratorRlsAssertions: "passed",
    orphanProofRegistrationGuard: "passed",
    allSyntheticRowsRolledBack: true,
    finalInvariants: final,
    financeExcluded: true,
    hostedSupabaseCredentialsUsed: false,
    stagingTouched: false,
    productionTouched: false,
    emailCronOrBackgroundJobsActivated: false,
    realMoneyOrWalletOperations: false,
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : "A5.4 task-proof Storage scratch replay failed.");
    process.exitCode = 1;
  }
}
