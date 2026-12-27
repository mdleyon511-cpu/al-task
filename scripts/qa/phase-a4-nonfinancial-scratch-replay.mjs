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

const A32_PATH = "supabase/migrations/20261226150000_phase_a3_nonfinancial_rls_policies.sql";

const A4_NONFINANCIAL_VERIFICATION = `
do $verify$
declare
  v_table text;
  v_column record;
  v_target_tables text[] := array[
    'profiles','user_roles','admin_roles','admin_permissions',
    'admin_role_permissions','admin_user_roles','networks','services',
    'service_instruction_templates','user_network_accounts',
    'network_account_verification_requests',
    'network_account_verification_attempts','network_account_evidence'
  ];
  v_policy_count integer;
begin
  select count(*) into v_policy_count
  from pg_policies
  where schemaname='public' and tablename=any(v_target_tables);
  if v_policy_count <> 21 then
    raise exception 'A4 scratch A3.2 verification: expected 21 non-financial policies, found %',v_policy_count;
  end if;

  foreach v_table in array v_target_tables loop
    if not (select c.relrowsecurity from pg_class c
            where c.oid=to_regclass(format('public.%I',v_table))) then
      raise exception 'A4 scratch A3.2 verification: RLS is disabled on public.%',v_table;
    end if;
    if has_table_privilege('anon',format('public.%I',v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_table_privilege('service_role',format('public.%I',v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A4 scratch A3.2 verification: anon/service_role has direct privileges on public.%',v_table;
    end if;
    if has_table_privilege('authenticated',format('public.%I',v_table),
       'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A4 scratch A3.2 verification: authenticated has unexpected table write access on public.%',v_table;
    end if;
  end loop;

  if not has_column_privilege('authenticated','public.profiles','username','UPDATE')
     or has_column_privilege('authenticated','public.profiles','account_status','UPDATE')
     or has_column_privilege('authenticated','public.profiles','id','UPDATE')
     or has_column_privilege('authenticated','public.profiles','created_at','UPDATE')
     or has_column_privilege('authenticated','public.profiles','updated_at','UPDATE') then
    raise exception 'A4 scratch A3.2 verification: profile UPDATE allow-list is incorrect';
  end if;

  for v_column in
    select a.attname as column_name from pg_attribute a
    where a.attrelid='public.profiles'::regclass and a.attnum>0 and not a.attisdropped
  loop
    if has_column_privilege('authenticated','public.profiles',v_column.column_name,'UPDATE')
       and v_column.column_name <> all(array[
         'username','country','country_code','city','gender','postcode',
         'primary_device','hobby','date_of_birth','occupation',
         'preferred_language','avatar_url'
       ]) then
      raise exception 'A4 scratch A3.2 verification: unexpected profile UPDATE on column %',v_column.column_name;
    end if;
  end loop;

  if not has_column_privilege('authenticated','public.services','service_name','SELECT')
     or has_column_privilege('authenticated','public.services','advertiser_price_per_1000','SELECT')
     or has_column_privilege('authenticated','public.services','worker_reward_per_1000','SELECT')
     or has_column_privilege('authenticated','public.services','platform_commission_per_1000','SELECT') then
    raise exception 'A4 scratch A3.2 verification: service pricing columns are not excluded';
  end if;

  if not has_column_privilege('authenticated','public.service_instruction_templates','instructions','SELECT')
     or has_column_privilege('authenticated','public.service_instruction_templates','created_by','SELECT') then
    raise exception 'A4 scratch A3.2 verification: service template column allow-list is incorrect';
  end if;

  if not has_column_privilege('authenticated','public.network_account_verification_requests','status','SELECT')
     or has_column_privilege('authenticated','public.network_account_verification_requests','code_hash','SELECT') then
    raise exception 'A4 scratch A3.2 verification: verification code hash is exposed';
  end if;

  if exists (
    select 1 from unnest(array[
      'wallets','wallet_transactions','payment_methods',
      'exchange_rate_quotes','deposit_requests','withdrawal_requests'
    ]) as excluded(name)
    where to_regclass(format('public.%I',excluded.name)) is not null
  ) then
    raise exception 'A4 scratch A3.2 verification: an excluded finance table was imported';
  end if;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public'
      and p.proname=any(array[
        'launch_campaign','create_deposit_request','request_withdrawal',
        'admin_review_deposit','admin_complete_withdrawal',
        'admin_reject_withdrawal','admin_adjust_wallet',
        'submit_network_account','unlink_network_account',
        'record_network_account_evidence','admin_assign_role','admin_revoke_role'
      ])
      and (
        has_function_privilege('anon',p.oid,'EXECUTE')
        or has_function_privilege('authenticated',p.oid,'EXECUTE')
        or has_function_privilege('service_role',p.oid,'EXECUTE')
      )
  ) then
    raise exception 'A4 scratch A3.2 verification: an account/finance mutation RPC is API-executable';
  end if;
end;
$verify$;
`;

const A4_NONFINANCIAL_ACL_TEST_BLOCK = `
do $acl_assertions$
declare
  v_table text;
  v_col record;
  v_target text[] := array[
    'profiles','user_roles','admin_roles','admin_permissions',
    'admin_role_permissions','admin_user_roles','networks','services',
    'service_instruction_templates','user_network_accounts',
    'network_account_verification_requests',
    'network_account_verification_attempts','network_account_evidence'
  ];
  v_policy_count integer;
begin
  foreach v_table in array v_target loop
    if has_table_privilege('anon',format('public.%I',v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_table_privilege('service_role',format('public.%I',v_table),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A4 scratch A3.2 test: anon/service_role has a table grant on public.%',v_table;
    end if;
    if not (select relrowsecurity from pg_class
            where oid=to_regclass(format('public.%I',v_table))) then
      raise exception 'A4 scratch A3.2 test: RLS is disabled on public.%',v_table;
    end if;
  end loop;

  foreach v_table in array v_target loop
    if has_table_privilege('authenticated',format('public.%I',v_table),
       'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'A4 scratch A3.2 test: authenticated has a direct table write grant on public.%',v_table;
    end if;
  end loop;

  if not has_column_privilege('authenticated','public.profiles','username','UPDATE')
     or has_column_privilege('authenticated','public.profiles','account_status','UPDATE')
     or has_column_privilege('authenticated','public.services','advertiser_price_per_1000','SELECT')
     or has_column_privilege('authenticated','public.services','worker_reward_per_1000','SELECT')
     or has_column_privilege('authenticated','public.services','platform_commission_per_1000','SELECT')
     or has_column_privilege('authenticated','public.service_instruction_templates','created_by','SELECT')
     or has_column_privilege('authenticated','public.network_account_verification_requests','code_hash','SELECT') then
    raise exception 'A4 scratch A3.2 test: a sensitive non-financial column has an unexpected grant';
  end if;

  select count(*) into v_policy_count
  from pg_policies
  where schemaname='public' and tablename=any(v_target);
  if v_policy_count <> 14 then
    raise exception 'A4 scratch A3.2 test: expected 14 consolidated non-financial policies, found %',v_policy_count;
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='public'
      and tablename=any(array[
        'wallets','wallet_transactions','payment_methods',
        'exchange_rate_quotes','deposit_requests','withdrawal_requests'
      ])
  ) then
    raise exception 'A4 scratch A3.2 test: a finance table has an RLS policy';
  end if;

  if exists (
    select 1 from unnest(array[
      'wallets','wallet_transactions','payment_methods',
      'exchange_rate_quotes','deposit_requests','withdrawal_requests'
    ]) as excluded(name)
    where to_regclass(format('public.%I',excluded.name)) is not null
  ) then
    raise exception 'A4 scratch A3.2 test: an excluded finance table exists';
  end if;
end;
$acl_assertions$;
`;

export function adaptA32RegressionTestForFinanceExcludedScratch(sql) {
  if (typeof sql !== "string") throw new TypeError("A3.2 regression SQL must be a string.");
  const start = sql.indexOf("do $acl_assertions$");
  const marker = "$acl_assertions$;";
  const end = start < 0 ? -1 : sql.indexOf(marker, start);
  if (start < 0 || end < 0) {
    throw new Error("A4 could not locate the A3.2 ACL regression block.");
  }
  const originalBlock = sql.slice(start, end + marker.length);
  if (!originalBlock.includes("select 1 from public.wallets")
      || !originalBlock.includes("v_finance")) {
    throw new Error("A4 refuses an unexpected A3.2 ACL regression contract.");
  }
  let adapted = sql.slice(0, start) + A4_NONFINANCIAL_ACL_TEST_BLOCK + sql.slice(end + marker.length);

  const ownerFinanceReads = `  v_denied := false;
  begin
    perform 1 from public.payment_methods;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: payment_methods is readable'; end if;

  v_denied := false;
  begin
    perform 1 from public.wallets;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A3.2 test: wallets is readable'; end if;`;
  if (!adapted.includes(ownerFinanceReads)) {
    throw new Error("A4 could not locate the A3.2 owner finance-read assertions.");
  }
  adapted = adapted.replace(ownerFinanceReads, `  if to_regclass('public.payment_methods') is not null
     or to_regclass('public.wallets') is not null then
    raise exception 'A4 scratch A3.2 test: a finance table is present in this finance-excluded database';
  end if;`);
  return adapted;
}

export function adaptA32MigrationForFinanceExcludedScratch(sql) {
  if (typeof sql !== "string") throw new TypeError("A3.2 migration SQL must be a string.");
  const start = sql.lastIndexOf("do $verify$");
  const marker = "$verify$;";
  const end = start < 0 ? -1 : sql.indexOf(marker, start);
  if (start < 0 || end < 0) {
    throw new Error("A4 could not locate the A3.2 final verification block.");
  }
  const originalVerification = sql.slice(start, end + marker.length);
  if (!originalVerification.includes("v_finance_tables")
      || !originalVerification.includes("finance column")) {
    throw new Error("A4 refuses an unexpected A3.2 finance verification contract.");
  }
  return sql.slice(0, start) + A4_NONFINANCIAL_VERIFICATION + sql.slice(end + marker.length);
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
    const sql = path === A32_PATH
      ? adaptA32MigrationForFinanceExcludedScratch(migration.sql)
      : migration.sql;
    runPsql(databaseUrl, sql, path);
    applied.push({
      path,
      sha256: migration.sha256,
      appliedSqlSha256: sha256(sql),
      status: "passed",
      ...(path === A32_PATH ? {
        note: "Original non-financial grants and 21 RLS policies were applied; only the final finance-object verification block was replaced with equivalent checks over the 13 finance-excluded tables. Finance tables/functions were not created.",
      } : {}),
    });
  }

  const authzTest = readRepoFile("supabase/tests/phase_a3_admin_authorization_test.sql");
  runPsql(databaseUrl, authzTest, "A3 active-account Admin regression");
  const tests = [{ path: "supabase/tests/phase_a3_admin_authorization_test.sql", status: "passed" }];

  for (const path of plan.testFiles) {
    const sourceSql = readRepoFile(path);
    const sql = path === "supabase/tests/phase_a3_nonfinancial_rls_test.sql"
      ? adaptA32RegressionTestForFinanceExcludedScratch(sourceSql)
      : sourceSql;
    runPsql(databaseUrl, sql, path);
    tests.push({
      path,
      status: "passed",
      ...(path === "supabase/tests/phase_a3_nonfinancial_rls_test.sql" ? {
        note: "Original owner/stranger/Moderator RLS assertions retained; only absent-finance-table direct-read checks were adapted to assert that those finance tables do not exist.",
      } : {}),
    });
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
