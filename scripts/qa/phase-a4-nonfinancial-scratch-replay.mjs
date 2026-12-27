import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const REQUIRED_DATABASE = "al_task_a4_scratch";
const REQUIRED_VERSION = "170012";

export const MIGRATION_PLAN = Object.freeze([
  "supabase/migrations/20261105120100_foundation_schemas_enums.sql",
  "supabase/migrations/20261226144301_phase_a3_global_function_default_acl.sql",
  "supabase/migrations/20261105120200_profiles_roles_admin.sql",
  "supabase/migrations/20261105120300_networks_services.sql",
  "supabase/migrations/20261105120400_network_accounts.sql",
  "tests/fixtures/phase-a4/nonfinancial-acl-baseline.sql",
  "supabase/migrations/20261226150000_phase_a3_nonfinancial_rls_policies.sql",
  "supabase/migrations/20261226150500_phase_a3_policy_consolidation.sql",
  "supabase/migrations/20261226152000_phase_a3_admin_account_status_enforcement.sql",
  "supabase/migrations/20261226153000_phase_a3_storage_ownership_policies.sql",
  "supabase/migrations/20261226155000_phase_a3_service_profile_status_rpc.sql",
  "supabase/migrations/20261117120000_phase05_network_account_management.sql",
]);

export const REGRESSION_PLAN = Object.freeze([
  "supabase/tests/phase_a3_nonfinancial_rls_test.sql",
  "supabase/tests/phase_a3_admin_authorization_test.sql",
  "supabase/tests/phase_a3_storage_ownership_test.sql",
  "supabase/tests/phase_a3_service_profile_status_rpc_test.sql",
]);

export const DEPENDENCY_GATED_PLAN = Object.freeze([
  "supabase/migrations/20261226156000_phase_a3_service_verification_rpcs.sql",
  "supabase/migrations/20261226157000_phase_a3_network_event_read_policy.sql",
  "supabase/migrations/20261227035229_phase_a3_admin_assigner_fk_index.sql",
]);

export const DEPENDENCY_GATED_TESTS = Object.freeze([
  "supabase/tests/phase_a3_service_verification_rpcs_test.sql",
  "supabase/tests/phase_a3_network_event_read_policy_test.sql",
  "supabase/tests/phase_a3_admin_assigner_fk_index_test.sql",
]);

export const FINANCIAL_EXCLUSIONS = Object.freeze([
  "supabase/migrations/20261105120500_wallet_payments.sql",
  "supabase/migrations/20261105120800_business_functions.sql",
  "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql",
  "supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql",
  "supabase/migrations/20261226143850_phase_a3_privilege_hardening.sql",
  "supabase/migrations/20261226154000_phase_a3_admin_rpc_authorization.sql",
  "supabase/seed.sql",
]);

const TRIGGER_SOURCE = "supabase/migrations/20261105120800_business_functions.sql";
const TRIGGER_NAME = "private.verification_attempt_before_insert";
const TRIGGER_TABLE = "public.network_account_verification_attempts";
const TRIGGER_SQL = `
create trigger navat_before_insert
before insert on public.network_account_verification_attempts
for each row execute function private.verification_attempt_before_insert();
`;

function readRepoFile(path) {
  return readFileSync(resolve(ROOT, path), "utf8");
}

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function validateScratchDatabaseUrl(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("A4 requires A4_SCRATCH_DATABASE_URL.");
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("A4 scratch database URL is invalid.");
  }

  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
    throw new Error("A4 scratch target must use the PostgreSQL protocol.");
  }
  if (decodeURIComponent(parsed.username) !== "postgres") {
    throw new Error("A4 scratch target must use the isolated postgres owner account.");
  }
  if (parsed.hostname !== "127.0.0.1" || parsed.port !== "5432") {
    throw new Error("A4 refuses non-loopback database hosts or non-standard scratch ports.");
  }
  if (parsed.pathname !== "/" + REQUIRED_DATABASE) {
    throw new Error("A4 refuses any database other than " + REQUIRED_DATABASE + ".");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("A4 scratch connection URL must not include query parameters or fragments.");
  }

  return parsed;
}

export function extractSqlFunction(sql, qualifiedName) {
  if (typeof sql !== "string" || typeof qualifiedName !== "string") {
    throw new TypeError("SQL source and function name must be strings.");
  }
  if (!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/i.test(qualifiedName)) {
    throw new Error("A4 function extraction requires one exact schema-qualified function name.");
  }

  const escapedName = qualifiedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headerPattern = new RegExp(
    "create\\s+(?:or\\s+replace\\s+)?function\\s+" + escapedName + "\\s*\\(",
    "ig",
  );
  const match = headerPattern.exec(sql);
  if (!match) throw new Error("Required dependency function is missing: " + qualifiedName + ".");

  const tail = sql.slice(match.index);
  const delimiterMatch = tail.match(/\bas\s+(\$[a-z_][a-z0-9_]*\$|\$\$)/i);
  if (!delimiterMatch) throw new Error("Function body delimiter is missing for " + qualifiedName + ".");

  const delimiterOffset = tail.search(/\bas\s+(\$[a-z_][a-z0-9_]*\$|\$\$)/i);
  const bodyStart = delimiterOffset + delimiterMatch[0].length;
  const delimiter = delimiterMatch[1];
  const bodyEnd = tail.indexOf(delimiter + ";", bodyStart);
  if (bodyEnd < 0) throw new Error("Function body terminator is missing for " + qualifiedName + ".");

  return tail.slice(0, bodyEnd + delimiter.length + 1).trim();
}

function psqlArgs(databaseUrl) {
  return [
    "-X",
    "--no-psqlrc",
    "--set=ON_ERROR_STOP=1",
    "--quiet",
    "--tuples-only",
    "--no-align",
    "--dbname",
    databaseUrl.href,
  ];
}

function runPsql(databaseUrl, sql, label) {
  const result = spawnSync("psql", psqlArgs(databaseUrl), {
    input: sql,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });

  if (result.error) {
    throw new Error("A4 " + label + " could not start psql: " + result.error.message);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "psql exited unsuccessfully").trim();
    throw new Error("A4 " + label + " failed (exit " + result.status + "):\n" + detail.slice(-8000));
  }
  return (result.stdout || "").trim();
}

function ensureNoHostedCredentials() {
  const forbidden = [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_ACCESS_TOKEN",
    "NEXT_PUBLIC_SUPABASE_URL",
  ];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length > 0) {
    throw new Error("A4 scratch process refuses hosted Supabase credentials/environment values: " + present.join(", "));
  }
}

function loadReplayFiles() {
  const businessFunctions = readRepoFile(TRIGGER_SOURCE);
  const verificationTrigger = extractSqlFunction(businessFunctions, TRIGGER_NAME);
  const migrationFiles = [...MIGRATION_PLAN];
  const testFiles = [...REGRESSION_PLAN];

  const dependencyMigrations = [...DEPENDENCY_GATED_PLAN];
  const dependencyTests = [...DEPENDENCY_GATED_TESTS];
  const forbiddenSet = new Set(FINANCIAL_EXCLUSIONS);
  const requested = [...migrationFiles, ...dependencyMigrations, ...testFiles, ...dependencyTests];
  const accidental = requested.filter((path) => forbiddenSet.has(path));
  if (accidental.length) {
    throw new Error("A4 finance-exclusion plan is invalid: " + accidental.join(", "));
  }

  return { verificationTrigger, migrationFiles, testFiles, dependencyMigrations, dependencyTests };
}

function buildMigrationRecord(path) {
  const sql = readRepoFile(path);
  return { path, sha256: sha256(sql), sql };
}

function main() {
  ensureNoHostedCredentials();
  const databaseUrl = validateScratchDatabaseUrl(process.env.A4_SCRATCH_DATABASE_URL);
  const plan = loadReplayFiles();

  const identity = runPsql(
    databaseUrl,
    "select current_database() || '|' || current_setting('server_version_num');",
    "target preflight",
  );
  if (identity !== REQUIRED_DATABASE + "|" + REQUIRED_VERSION) {
    throw new Error("A4 refuses unexpected scratch target/version. Received: " + identity);
  }

  const bootstrapPath = "tests/fixtures/phase-a4/postgres-bootstrap.sql";
  const bootstrapSql = readRepoFile(bootstrapPath);
  runPsql(databaseUrl, bootstrapSql, bootstrapPath);

  const applied = [{ path: bootstrapPath, sha256: sha256(bootstrapSql), status: "passed" }];
  for (const path of plan.migrationFiles) {
    const migration = buildMigrationRecord(path);
    runPsql(databaseUrl, migration.sql, path);
    applied.push({ path, sha256: migration.sha256, status: "passed" });
  }

  const authzTest = readRepoFile("supabase/tests/phase_a3_admin_authorization_test.sql");
  runPsql(databaseUrl, authzTest, "A3 active-account Admin regression");
  const tests = [{ path: "supabase/tests/phase_a3_admin_authorization_test.sql", status: "passed" }];

  for (const path of plan.testFiles) {
    const sql = readRepoFile(path);
    runPsql(databaseUrl, sql, path);
    tests.push({ path, status: "passed" });
  }

  const verificationTriggerSql = plan.verificationTrigger + "\n" + TRIGGER_SQL;
  runPsql(databaseUrl, verificationTriggerSql, "Phase02 verification-attempt trigger dependency");
  applied.push({
    path: TRIGGER_SOURCE + " :: extracted " + TRIGGER_NAME + " + navat_before_insert",
    sha256: sha256(plan.verificationTrigger),
    status: "passed",
    note: "Only the exact trigger function was loaded; the all-in-one business migration was not executed.",
  });

  for (const path of plan.dependencyMigrations) {
    const migration = buildMigrationRecord(path);
    runPsql(databaseUrl, migration.sql, path);
    applied.push({ path, sha256: migration.sha256, status: "passed" });
  }

  for (const path of plan.dependencyTests) {
    runPsql(databaseUrl, readRepoFile(path), path);
    tests.push({ path, status: "passed" });
  }

  const invariantPath = "tests/fixtures/phase-a4/final-invariants.sql";
  runPsql(databaseUrl, readRepoFile(invariantPath), invariantPath);
  tests.push({ path: invariantPath, status: "passed" });

  const report = {
    suite: "AL Task A.4 finance-excluded PostgreSQL scratch replay",
    database: REQUIRED_DATABASE,
    postgresServerVersion: "17.12",
    migrationsAndDependencies: applied,
    regressionTests: tests,
    financialExclusions: [...FINANCIAL_EXCLUSIONS],
    financeExcluded: true,
    seedExecuted: false,
    hostedSupabaseCredentialsUsed: false,
    stagingTouched: false,
    productionTouched: false,
    realMoneyOrWalletOperations: false,
  };
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "A4 scratch replay failed.");
    process.exitCode = 1;
  }
}
