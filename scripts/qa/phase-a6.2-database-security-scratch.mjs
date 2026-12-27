import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateScratchDatabaseUrl } from "./phase-a4-nonfinancial-scratch-replay.mjs";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TEST_PATH = "supabase/tests/phase_a6_2_database_security_regression.sql";
const EXPECTED_DATABASE = "al_task_a4_scratch";
const EXPECTED_VERSION = "170012";

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function readRepoFile(path) {
  return readFileSync(resolve(ROOT, path), "utf8");
}

function ensureNoHostedTargetsOrCredentials() {
  const forbidden = [
    "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN",
    "NEXT_PUBLIC_SUPABASE_URL", "DATABASE_URL", "POSTGRES_URL",
    "SUPABASE_DB_URL", "DIRECT_URL",
  ];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length > 0) {
    throw new Error("A6.2 refuses hosted database targets or Supabase credentials: " + present.join(", "));
  }
}

function psqlEnvironment() {
  const env = { ...process.env, PGCONNECT_TIMEOUT: "5" };
  for (const name of [
    "PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD",
    "PGSERVICE", "PGSERVICEFILE", "PGOPTIONS", "PGSSLMODE",
  ]) delete env[name];
  return env;
}

function runPsql(databaseUrl, sql, label) {
  const args = [
    "-X", "--no-psqlrc", "--set=ON_ERROR_STOP=1",
    "--quiet", "--tuples-only", "--no-align",
    "--dbname", databaseUrl.href,
  ];
  const result = spawnSync("psql", args, {
    input: sql, encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
    windowsHide: true, env: psqlEnvironment(),
  });
  if (result.error) throw new Error("A6.2 " + label + " could not start psql: " + result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "psql exited unsuccessfully")
      .replace(/(postgres(?:ql)?:\/\/[^:/@]+:)[^@]+@/gi, "$1[redacted]@")
      .trim();
    throw new Error("A6.2 " + label + " failed (exit " + result.status + "):\n" + detail.slice(-6000));
  }
  return (result.stdout || "").trim();
}

function main() {
  ensureNoHostedTargetsOrCredentials();
  const databaseUrl = validateScratchDatabaseUrl(process.env.A4_SCRATCH_DATABASE_URL);
  const identity = runPsql(databaseUrl, [
    "select current_database() || '|' || current_setting('server_version_num') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace",
    "      where n.nspname='public' and c.relkind in ('r','p')) || '|'",
    "  || (select count(*) from pg_policies where schemaname='public') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace",
    "      where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) || '|'",
    "  || (select count(*) from storage.buckets",
    "      where id=any(array['network-evidence','task-proofs','support-attachments'])",
    "        and public=false and file_size_limit=5242880);",
  ].join("\n"), "exact A5.4 scratch baseline preflight");

  const expected = EXPECTED_DATABASE + "|" + EXPECTED_VERSION + "|39|36|39|3";
  if (identity !== expected) {
    throw new Error("A6.2 refuses an unverified A5.4 baseline. Expected " + expected + "; received " + identity);
  }

  const sql = readRepoFile(TEST_PATH);
  if (!/^begin read only;/i.test(sql.trim()) || !/\brollback;\s*$/i.test(sql.trim())) {
    throw new Error("A6.2 regression SQL must use a read-only transaction and always roll it back.");
  }
  runPsql(databaseUrl, sql, TEST_PATH);

  const finalState = runPsql(databaseUrl, [
    "select current_database() || '|' || current_setting('server_version_num') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace",
    "      where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity) || '|'",
    "  || (select count(*) from public.admin_user_roles) || '|'",
    "  || (select count(*) from auth.users) || '|'",
    "  || (select count(*) from storage.objects);",
  ].join("\n"), "post-test read-only invariant");

  const expectedFinal = EXPECTED_DATABASE + "|" + EXPECTED_VERSION + "|39|0|0|0";
  if (finalState !== expectedFinal) {
    throw new Error("A6.2 post-test state mismatch. Expected " + expectedFinal + "; received " + finalState);
  }

  console.log(JSON.stringify({
    suite: "AL Task A.6.2 cross-phase database security regression",
    database: EXPECTED_DATABASE,
    postgresServerVersion: "17.12",
    baseline: identity,
    finalState,
    regressionPath: TEST_PATH,
    regressionSha256: sha256(sql),
    checks: [
      "39/39 public application tables have RLS enabled",
      "36-policy finance-excluded public policy baseline retained",
      "Admin reference catalogue intact and no default Admin/Super Admin assignment",
      "authenticated-only Worker task lifecycle RPC execution",
      "private active-account and campaign-close helpers remain API-inaccessible",
      "Admin-prefixed routines remain API-inaccessible",
      "finance schema and settlement routines remain excluded",
      "three private Storage buckets and five expected authenticated read policies retained",
      "task-proofs has no anonymous read or browser write policy",
      "synthetic Auth, profile, task, Admin and Storage fixtures rolled back",
    ],
    hostedSupabaseCredentialsUsed: false,
    stagingTouched: false,
    productionTouched: false,
    storageBytesUploaded: false,
    seedExecuted: false,
    realMoneyOrWalletOperations: false,
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : "A6.2 database security scratch replay failed.");
    process.exitCode = 1;
  }
}
