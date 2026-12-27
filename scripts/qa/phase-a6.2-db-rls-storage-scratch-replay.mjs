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
function ensureNoHostedCredentials() {
  const forbidden = [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_ACCESS_TOKEN",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  ];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length) {
    throw new Error("A6.2 scratch process refuses hosted Supabase environment values: " + present.join(", "));
  }
}
function psqlArgs(databaseUrl) {
  return [
    "-X", "--no-psqlrc", "--set=ON_ERROR_STOP=1", "--quiet",
    "--tuples-only", "--no-align", "--dbname", databaseUrl.href,
  ];
}
function runPsql(databaseUrl, sql, label) {
  const result = spawnSync("psql", psqlArgs(databaseUrl), {
    input: sql,
    encoding: "utf8",
    maxBuffer: 12 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw new Error("A6.2 " + label + " could not start psql: " + result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "psql exited unsuccessfully").trim();
    throw new Error("A6.2 " + label + " failed (exit " + result.status + "):\n" + detail.slice(-9000));
  }
  return (result.stdout || "").trim();
}
function main() {
  ensureNoHostedCredentials();
  const databaseUrl = validateScratchDatabaseUrl(process.env.A4_SCRATCH_DATABASE_URL);
  const identity = runPsql(databaseUrl, [
    "select current_database() || '|' || current_setting('server_version_num') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')) || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) || '|'",
    "  || (select count(*) from pg_policies where schemaname='public') || '|'",
    "  || (select count(*) from public.admin_roles) || '|'",
    "  || (select count(*) from public.admin_permissions) || '|'",
    "  || (select count(*) from public.admin_role_permissions) || '|'",
    "  || (select count(*) from public.admin_user_roles) || '|'",
    "  || (select count(*) from storage.buckets where id=any(array['network-evidence','task-proofs','support-attachments']) and public=false and file_size_limit=5242880) || '|'",
    "  || (select count(*) from pg_policies where schemaname='storage' and tablename='objects' and cmd='SELECT' and policyname=any(array['a34_network_evidence_read','a34_task_proofs_read','a34_support_attachments_read','al_support_read_own','al_support_read_admin'])) || '|'",
    "  || (select count(*) from storage.objects) || '|'",
    "  || case when exists (select 1 from pg_event_trigger e join pg_proc p on p.oid=e.evtfoid join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='rls_auto_enable' and e.evtenabled='O') then 'rls-trigger-enabled' else 'rls-trigger-missing' end;",
  ].join("\n"), "integrated baseline preflight");
  const fields = identity.split("|");
  const validBaseline = fields.length === 13
    && fields[0] === REQUIRED_DATABASE
    && fields[1] === REQUIRED_VERSION
    && fields[2] === "39"
    && fields[3] === "39"
    && fields[4] === "36"
    && fields[5] === "4"
    && Number(fields[6]) >= 43
    && Number(fields[7]) >= 77
    && fields[8] === "0"
    && fields[9] === "3"
    && fields[10] === "5"
    && fields[11] === "0"
    && fields[12] === "rls-trigger-enabled";
  if (!validBaseline) {
    throw new Error("A6.2 refuses an unexpected A4-A5 integrated baseline; received " + identity);
  }

  const testPath = "supabase/tests/phase_a6_2_integrated_rls_storage_regression.sql";
  const testSql = readRepoFile(testPath);
  runPsql(databaseUrl, testSql, testPath);

  const final = runPsql(databaseUrl, [
    "select",
    "  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) || '|' ||",
    "  (select count(*) from pg_policies where schemaname='public') || '|' ||",
    "  (select count(*) from public.admin_user_roles) || '|' ||",
    "  (select count(*) from storage.objects) || '|' ||",
    "  (select count(*) from auth.users) || '|' ||",
    "  (select count(*) from public.task_submissions);",
  ].join("\n"), "post-rollback invariants");
  if (final !== "39|36|0|0|0|0") {
    throw new Error("A6.2 rollback invariant mismatch; expected 39|36|0|0|0|0, received " + final);
  }

  console.log(JSON.stringify({
    suite: "AL Task A6.2 integrated database RLS, Admin ACL and private Storage regression",
    database: REQUIRED_DATABASE,
    postgresServerVersion: "17.12",
    publicTables: 39,
    rlsEnabledPublicTables: 39,
    publicRlsPolicies: 36,
    anonPublicPolicies: 0,
    adminRoles: 4,
    adminPermissions: Number(fields[6]),
    adminRolePermissionLinks: Number(fields[7]),
    defaultAdminAssignments: 0,
    adminApiExecutableFunctions: 0,
    authenticatedWorkerTaskRpcs: 3,
    workerRpcAnonOrServiceRoleExecution: false,
    rlsAutoEnableEventTrigger: "enabled",
    privateEvidenceBuckets: 3,
    authenticatedStorageReadPolicies: 5,
    evidenceStorageWritePolicies: 0,
    anonStorageReadPolicies: 0,
    financeTablesAndRpcs: "excluded",
    securityDefinerSearchPath: "pinned for public schema functions",
    syntheticFixturesCommitted: false,
    testPath,
    testSqlSha256: sha256(testSql),
    finalInvariants: final,
    hostedSupabaseCredentialsUsed: false,
    stagingTouched: false,
    productionTouched: false,
    migrationsAppliedOnlyToDisposableScratch: true,
    walletPaymentDepositWithdrawalOrSettlementOperations: false,
  }, null, 2));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : "A6.2 integrated database regression failed.");
    process.exitCode = 1;
  }
}
