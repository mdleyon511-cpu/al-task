import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEPENDENCY_GATED_PLAN, DEPENDENCY_GATED_TESTS, MIGRATION_PLAN, REGRESSION_PLAN,
  adaptA32MigrationForFinanceExcludedScratch, adaptA32RegressionTestForFinanceExcludedScratch,
  extractSqlFunction,
} from "./phase-a4-nonfinancial-scratch-replay.mjs";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const REQUIRED_DATABASE = "al_task_a5_scratch";
const REQUIRED_VERSION = "170012";
const A4_TRIGGER_SOURCE = "supabase/migrations/20261105120800_business_functions.sql";
const A4_TRIGGER_NAME = "private.verification_attempt_before_insert";
const A4_TRIGGER_SQL = "\ncreate trigger navat_before_insert\nbefore insert on public.network_account_verification_attempts\nfor each row execute function private.verification_attempt_before_insert();\n";

export const A5_MIGRATION_FILES = Object.freeze([
  "supabase/migrations/20261105120600_campaigns_tasks.sql",
  "supabase/migrations/20261105120700_support_content_audit.sql",
  "supabase/migrations/20261105120900_rls_policies_grants.sql :: extracted section 7 only",
  "supabase/migrations/20261105120800_business_functions.sql :: exact safe task lifecycle function extracts only",
  "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql :: finance-excluded adaptation",
  "supabase/migrations/20261124120100_phase06_canonical_identifier.sql",
  "supabase/migrations/20261201120000_phase07_support_status_enum.sql",
  "supabase/migrations/20261201120100_phase07_support_helpdesk.sql",
]);

export const A5_SKIPPED_MIGRATIONS = Object.freeze([
  "supabase/migrations/20261124120200_phase06_storage.sql :: contains deposit-proofs and duplicates A3.4 network-evidence/task-proofs policies",
  "supabase/migrations/20261201120200_phase07_support_storage.sql :: A3.4 already created support-attachments and equivalent owner/Admin read boundary",
  "supabase/migrations/20261105120800_business_functions.sql :: all-in-one mixed migration is skipped; exact reviewed non-financial task lifecycle function extracts are imported separately",
  "supabase/migrations/20261105121000_analytics_views.sql :: aggregate references finance tables and later campaign/task objects",
  "supabase/migrations/20261105120900_rls_policies_grants.sql :: only the exact non-financial campaign/task section is extracted; broad finance and support grants are not run",
  "supabase/seed.sql and all Phase06/07 seeds",
]);

export const A5_FINANCIAL_FUNCTION_EXCLUSIONS = Object.freeze([
  "public.admin_review_queue_submission",
  "public.admin_review_pro_campaign_request",
  "public.admin_dashboard_stats",
]);

const BASE_CAMPAIGN_PATH = "supabase/migrations/20261105120600_campaigns_tasks.sql";
const BASE_CONTENT_PATH = "supabase/migrations/20261105120700_support_content_audit.sql";
const BASE_ACL_PATH = "supabase/migrations/20261105120900_rls_policies_grants.sql";
const BASE_BUSINESS_PATH = "supabase/migrations/20261105120800_business_functions.sql";
const PHASE06_PATH = "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql";
const A5_RLS_PATH = "tests/fixtures/phase-a5/nonfinancial-app-rls-enable.sql";
const A5_INVARIANTS_PATH = "tests/fixtures/phase-a5/phase06-07-final-invariants.sql";

function readRepoFile(path) {
  return readFileSync(resolve(ROOT, path), "utf8");
}

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function validateA5ScratchDatabaseUrl(value) {
  if (typeof value !== "string" || value.trim() === "") throw new Error("A5 requires A5_SCRATCH_DATABASE_URL.");
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error("A5 scratch database URL is invalid."); }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error("A5 scratch target must use PostgreSQL.");
  if (decodeURIComponent(parsed.username) !== "postgres" || !parsed.password) {
    throw new Error("A5 scratch target must use a local postgres owner account.");
  }
  if (parsed.hostname !== "127.0.0.1" || parsed.port !== "5432") {
    throw new Error("A5 refuses non-loopback database hosts or non-standard scratch ports.");
  }
  if (parsed.pathname !== "/" + REQUIRED_DATABASE) throw new Error("A5 refuses any database other than " + REQUIRED_DATABASE + ".");
  if (parsed.search || parsed.hash) throw new Error("A5 scratch URL must not include query parameters or fragments.");
  return parsed;
}

function psqlArgs(databaseUrl) {
  return [
    "-X", "--no-psqlrc", "--set", "ON_ERROR_STOP=1", "--no-align", "--tuples-only",
    "--host", databaseUrl.hostname, "--port", databaseUrl.port,
    "--username", decodeURIComponent(databaseUrl.username),
    "--dbname", decodeURIComponent(databaseUrl.pathname.slice(1)),
  ];
}

function runPsql(databaseUrl, sql, label) {
  const result = spawnSync("psql", psqlArgs(databaseUrl), {
    input: sql, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, PGPASSWORD: decodeURIComponent(databaseUrl.password) },
  });
  if (result.error) throw new Error("A5 " + label + " could not start psql: " + result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "psql exited unsuccessfully").trim();
    throw new Error("A5 " + label + " failed (exit " + result.status + "):\n" + detail.slice(-10000));
  }
  return (result.stdout || "").trim();
}

function ensureNoHostedCredentials() {
  const forbidden = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN", "NEXT_PUBLIC_SUPABASE_URL", "A4_SCRATCH_DATABASE_URL"];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length) throw new Error("A5 refuses hosted Supabase/A4 environment values: " + present.join(", "));
}

function replaceExactlyOnce(source, needle, replacement, label) {
  const first = source.indexOf(needle);
  if (first < 0 || source.indexOf(needle, first + needle.length) >= 0) {
    throw new Error("A5 refuses an unexpected " + label + " source shape.");
  }
  return source.slice(0, first) + replacement + source.slice(first + needle.length);
}

export function adaptPhase02CampaignSchemaForFinanceExcludedScratch(sql) {
  let adapted = replaceExactlyOnce(
    sql,
    "charge_transaction_id         uuid not null references public.wallet_transactions (id) on delete restrict,",
    "charge_transaction_id         uuid,",
    "Phase02 campaign ledger FK",
  );
  adapted = replaceExactlyOnce(
    adapted,
    "reward_transaction_id  uuid references public.wallet_transactions (id) on delete restrict,",
    "reward_transaction_id  uuid,",
    "Phase02 submission reward ledger FK",
  );
  if (/public\.wallet_transactions/i.test(adapted)) throw new Error("A5 campaign schema still references the excluded wallet ledger.");
  if (!/ts_paid_has_credit check\s*\(\s*status\s*<>\s*'paid'\s+or\s*\(reward_transaction_id\s+is\s+not\s+null\s+and\s+reviewed_at\s+is\s+not\s+null\)\s*\)/i.test(adapted)) {
    throw new Error("A5 refuses to weaken the paid-submission transaction invariant.");
  }
  return adapted;
}

export function adaptPhase02ContentAuditForFinanceExcludedScratch(sql) {
  const adapted = replaceExactlyOnce(
    sql,
    "'networks', 'services', 'service_instruction_templates', 'payment_methods',\n    'announcements'",
    "'networks', 'services', 'service_instruction_templates',\n    'announcements'",
    "Phase02 payment-method audit trigger target",
  );
  if (/create trigger payment_methods_audit/i.test(adapted)) throw new Error("A5 retained a trigger for excluded payment_methods.");
  return adapted;
}

export function extractCampaignTaskPolicySection(sql) {
  const startMarker = "-- 7. Campaigns & tasks";
  const endMarker = "-- 8. Support";
  const start = sql.indexOf(startMarker);
  const end = start < 0 ? -1 : sql.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end < 0 || sql.indexOf(startMarker, start + startMarker.length) >= 0) {
    throw new Error("A5 could not locate the exact base Phase02 campaigns/tasks policy section.");
  }
  const extracted = sql.slice(start, end);
  const count = (extracted.match(/create policy\b/gi) || []).length;
  if (count !== 13) throw new Error("A5 expected 13 base campaign/task policies, found " + count + ".");
  if (/wallets|wallet_transactions|payment_methods|deposit_requests|withdrawal_requests|support_tickets/i.test(extracted)) {
    throw new Error("A5 policy extraction unexpectedly includes finance or support objects.");
  }
  for (const marker of ["campaigns_select_own", "campaigns_select_admin", "tr_select_own", "ts_select_own", "tir_update_admin"]) {
    if (!extracted.includes(marker)) throw new Error("A5 policy section is missing " + marker + ".");
  }
  return extracted;
}

export function adaptA4FinalInvariantsForA5Scratch(sql) {
  return replaceExactlyOnce(
    sql,
    "current_database() <> 'al_task_a4_scratch'",
    "current_database() <> 'al_task_a5_scratch'",
    "A4 final-invariant scratch database identity",
  );
}

function removeFunctionAndAclStatements(source, name, requiredBodyMarker) {
  const declaration = "create or replace function public." + name + "(";
  const start = source.indexOf(declaration);
  if (start < 0 || source.indexOf(declaration, start + declaration.length) >= 0) {
    throw new Error("A5 expected exactly one definition for excluded function " + name + ".");
  }
  const end = source.indexOf("\n$$;", start);
  if (end < 0) throw new Error("A5 could not locate the body terminator for " + name + ".");
  const bodyEnd = end + "\n$$;".length;
  const body = source.slice(start, bodyEnd);
  if (!body.includes(requiredBodyMarker)) throw new Error("A5 refuses unexpected body for " + name + ".");
  let adapted = source.slice(0, start) + source.slice(bodyEnd);

  for (const action of ["revoke all on function", "grant execute on function"]) {
    const pattern = new RegExp(
      "^[\\t ]*" + action.split(" ").join("\\s+") + "\\s+public\\." + name + "\\([^;\\r\\n]*;[\\t ]*(?:\\r?\\n)?",
      "gim",
    );
    let count = 0;
    adapted = adapted.replace(pattern, () => { count += 1; return ""; });
    if (count !== 1) throw new Error("A5 expected one " + action + " statement for " + name + ", found " + count + ".");
  }

  // SQL COMMENT text may contain semicolons inside a quoted string. The reviewed
  // Phase06 source stores each COMMENT ON FUNCTION in one physical line, so remove
  // the complete matching line rather than treating the first semicolon as terminator.
  const commentPattern = new RegExp(
    "^[\\t ]*comment\\s+on\\s+function\\s+public\\." + name + "\\([^\\r\\n]*\\r?\\n?",
    "gim",
  );
  let commentCount = 0;
  adapted = adapted.replace(commentPattern, () => { commentCount += 1; return ""; });
  if (commentCount !== 1) {
    throw new Error("A5 expected one complete COMMENT ON FUNCTION line for " + name + ", found " + commentCount + ".");
  }
  return { sql: adapted, removed: { name, bodySha256: sha256(body), reason: requiredBodyMarker } };
}

export const A5_SAFE_PHASE02_FUNCTIONS = Object.freeze([
  "private.close_campaign",
  "public.cancel_campaign",
  "public.admin_cancel_campaign",
  "public.get_available_tasks",
  "public.reserve_task",
  "public.submit_task",
  "public.report_task_issue",
  "public.get_my_tasks",
]);

export const A5_PHASE02_FINANCIAL_FUNCTION_EXCLUSIONS = Object.freeze([
  "public.launch_campaign",
  "private.finalize_submission",
  "public.complete_automatic_review",
  "public.admin_review_submission",
  "public.create_deposit_request",
  "public.admin_review_deposit",
  "public.request_withdrawal",
  "public.admin_complete_withdrawal",
  "public.admin_reject_withdrawal",
  "public.admin_adjust_wallet",
]);

export function extractSafePhase02NonfinancialBusinessFunctions(sql) {
  const functions = A5_SAFE_PHASE02_FUNCTIONS.map((name) => extractSqlFunction(sql, name));
  const forbidden = [
    "private.apply_wallet_transaction", "private.finalize_submission", "public.launch_campaign",
    "public.complete_automatic_review", "public.admin_review_submission",
    "public.create_deposit_request", "public.request_withdrawal",
    "public.admin_adjust_wallet", "public.wallets", "public.wallet_transactions",
  ];
  const extracted = functions.join("\n\n") + "\n\n" + `
grant execute on function
  public.cancel_campaign(uuid),
  public.get_available_tasks(integer, integer),
  public.get_my_tasks(),
  public.reserve_task(uuid),
  public.submit_task(uuid, text, text),
  public.report_task_issue(uuid, public.task_issue_category, text)
  to authenticated;
grant execute on function public.admin_cancel_campaign(uuid, text) to authenticated;
`;
  for (const marker of forbidden) {
    if (extracted.toLowerCase().includes(marker.toLowerCase())) {
      throw new Error("A5 safe Phase02 function extraction contains excluded path " + marker + ".");
    }
  }
  return { sql: extracted, functions: [...A5_SAFE_PHASE02_FUNCTIONS] };
}

export function adaptPhase06MigrationForFinanceExcludedScratch(sql) {
  let adapted = sql;
  const removed = [];
  for (const [name, marker] of [
    ["admin_review_queue_submission", "private.finalize_submission"],
    ["admin_review_pro_campaign_request", "private.apply_wallet_transaction"],
    ["admin_dashboard_stats", "public.wallets"],
  ]) {
    const result = removeFunctionAndAclStatements(adapted, name, marker);
    adapted = result.sql;
    removed.push(result.removed);
  }
  for (const forbidden of [
    "private.apply_wallet_transaction", "private.finalize_submission", "public.wallets",
    "public.wallet_transactions", "public.deposit_requests", "public.withdrawal_requests",
    "public.admin_review_queue_submission", "public.admin_review_pro_campaign_request", "public.admin_dashboard_stats",
  ]) {
    if (new RegExp(forbidden.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), "i").test(adapted)) {
      throw new Error("A5 finance-excluded Phase06 migration still contains " + forbidden + ".");
    }
  }
  for (const safeFunction of [
    "public.create_pro_campaign_request", "public.admin_list_campaigns", "public.search_available_tasks",
    "public.get_task_details", "public.cancel_task_reservation", "public.admin_list_submissions", "public.admin_resolve_task_report",
  ]) {
    if (!adapted.includes("create or replace function " + safeFunction + "(")) {
      throw new Error("A5 finance-excluded Phase06 migration lost safe RPC " + safeFunction + ".");
    }
  }
  return { sql: adapted, removed };
}

function applyFile(databaseUrl, path, sql, applied, note, sourcePath = path) {
  runPsql(databaseUrl, sql, path);
  applied.push({
    path, sourceSha256: sha256(readRepoFile(sourcePath)), appliedSqlSha256: sha256(sql), status: "passed",
    ...(note ? { note } : {}),
  });
}

function main() {
  ensureNoHostedCredentials();
  const databaseUrl = validateA5ScratchDatabaseUrl(process.env.A5_SCRATCH_DATABASE_URL);
  const identity = runPsql(databaseUrl, "select current_database() || '|' || current_setting('server_version_num');", "target preflight");
  if (identity !== REQUIRED_DATABASE + "|" + REQUIRED_VERSION) throw new Error("A5 refuses unexpected scratch target/version. Received: " + identity);

  const applied = [];
  const tests = [];
  const bootstrapPath = "tests/fixtures/phase-a4/postgres-bootstrap.sql";
  applyFile(databaseUrl, bootstrapPath, readRepoFile(bootstrapPath), applied);

  // Replay the verified A4 base first. Its invariants assert exactly 14 public tables.
  for (const path of MIGRATION_PLAN) {
    const source = readRepoFile(path);
    const sql = path.endsWith("phase_a3_nonfinancial_rls_policies.sql")
      ? adaptA32MigrationForFinanceExcludedScratch(source)
      : source;
    applyFile(databaseUrl, path, sql, applied,
      path.endsWith("phase_a3_nonfinancial_rls_policies.sql")
        ? "A4 in-memory adapter preserves non-financial grants/policies and replaces only finance-object verification."
        : undefined);
  }

  const authzPath = "supabase/tests/phase_a3_admin_authorization_test.sql";
  runPsql(databaseUrl, readRepoFile(authzPath), authzPath);
  tests.push({ path: authzPath, status: "passed" });
  for (const path of REGRESSION_PLAN) {
    const source = readRepoFile(path);
    const sql = path.endsWith("phase_a3_nonfinancial_rls_test.sql")
      ? adaptA32RegressionTestForFinanceExcludedScratch(source)
      : source;
    runPsql(databaseUrl, sql, path);
    tests.push({ path, status: "passed" });
  }

  const businessFunctions = readRepoFile(A4_TRIGGER_SOURCE);
  const triggerFunction = extractSqlFunction(businessFunctions, A4_TRIGGER_NAME);
  applyFile(databaseUrl, A4_TRIGGER_SOURCE + " :: exact extraction " + A4_TRIGGER_NAME,
    triggerFunction + A4_TRIGGER_SQL, applied,
    "Only the exact Phase02 verification-attempt trigger is loaded; the all-in-one business migration is not executed.",
    A4_TRIGGER_SOURCE);

  for (const path of DEPENDENCY_GATED_PLAN) applyFile(databaseUrl, path, readRepoFile(path), applied);
  for (const path of DEPENDENCY_GATED_TESTS) {
    runPsql(databaseUrl, readRepoFile(path), path);
    tests.push({ path, status: "passed" });
  }

  const a4InvariantPath = "tests/fixtures/phase-a4/final-invariants.sql";
  const a4InvariantSql = adaptA4FinalInvariantsForA5Scratch(readRepoFile(a4InvariantPath));
  runPsql(databaseUrl, a4InvariantSql, a4InvariantPath + " :: exact A5 scratch database-name adaptation");
  tests.push({
    path: a4InvariantPath,
    status: "passed",
    note: "Only the exact database-name assertion is changed in memory from al_task_a4_scratch to al_task_a5_scratch; every A4 catalog, ACL, RLS, Storage and no-fixture invariant is unchanged.",
  });

  const baseCampaignSource = readRepoFile(BASE_CAMPAIGN_PATH);
  applyFile(databaseUrl, BASE_CAMPAIGN_PATH,
    adaptPhase02CampaignSchemaForFinanceExcludedScratch(baseCampaignSource), applied,
    "In-memory only: retain campaign/submission columns while removing their wallet-ledger foreign keys; paid submissions still require a reward transaction.");

  const baseContentSource = readRepoFile(BASE_CONTENT_PATH);
  applyFile(databaseUrl, BASE_CONTENT_PATH,
    adaptPhase02ContentAuditForFinanceExcludedScratch(baseContentSource), applied,
    "In-memory only: omit the payment_methods audit-trigger target; all non-financial support/content/notification/audit objects remain.");

  const campaignPolicySql = extractCampaignTaskPolicySection(readRepoFile(BASE_ACL_PATH));
  applyFile(databaseUrl, BASE_ACL_PATH + " :: extracted campaigns/tasks policy section only",
    campaignPolicySql, applied,
    "Exactly 13 base campaign/task grants and policies; broad finance/support grants and base public-RPC EXECUTE grants are excluded.",
    BASE_ACL_PATH);

  const phase06Adapted = adaptPhase06MigrationForFinanceExcludedScratch(readRepoFile(PHASE06_PATH));
  applyFile(databaseUrl, PHASE06_PATH, phase06Adapted.sql, applied,
    "In-memory only: omit reward-credit, Pro campaign-charge, and wallet/deposit/withdrawal dashboard RPCs; retain safe non-financial Phase06 tables and RPCs.");

  const safeBusinessSql = extractSafePhase02NonfinancialBusinessFunctions(readRepoFile(BASE_BUSINESS_PATH));
  applyFile(
    databaseUrl,
    BASE_BUSINESS_PATH + " :: exact safe task lifecycle function extracts",
    safeBusinessSql.sql,
    applied,
    "Only private.close_campaign plus owner-scoped cancel/get/reserve/submit/report task functions are extracted; launch, reward-credit, deposit and withdrawal RPCs remain excluded.",
    BASE_BUSINESS_PATH,
  );

  const canonicalPath = "supabase/migrations/20261124120100_phase06_canonical_identifier.sql";
  applyFile(databaseUrl, canonicalPath, readRepoFile(canonicalPath), applied);

  const phase07EnumPath = "supabase/migrations/20261201120000_phase07_support_status_enum.sql";
  applyFile(databaseUrl, phase07EnumPath, readRepoFile(phase07EnumPath), applied,
    "Separate psql invocation commits the new ticket enum labels before the helpdesk migration.");
  const phase07HelpdeskPath = "supabase/migrations/20261201120100_phase07_support_helpdesk.sql";
  applyFile(databaseUrl, phase07HelpdeskPath, readRepoFile(phase07HelpdeskPath), applied);

  runPsql(databaseUrl, readRepoFile(A5_RLS_PATH), A5_RLS_PATH);
  applied.push({ path: A5_RLS_PATH, sourceSha256: sha256(readRepoFile(A5_RLS_PATH)), status: "passed" });

  const lifecyclePath = "tests/fixtures/phase-a5/phase06-07-task-support-rollback-test.sql";
  runPsql(databaseUrl, readRepoFile(lifecyclePath), lifecyclePath);
  tests.push({ path: lifecyclePath, status: "passed" });

  runPsql(databaseUrl, readRepoFile(A5_INVARIANTS_PATH), A5_INVARIANTS_PATH);
  tests.push({ path: A5_INVARIANTS_PATH, status: "passed" });

  console.log(JSON.stringify({
    suite: "AL Task A.5 Phase06/07 finance-excluded PostgreSQL scratch replay",
    database: REQUIRED_DATABASE,
    postgresServerVersion: "17.12",
    a4BaseReplayPassed: true,
    migrationsAndAdaptations: applied,
    regressionTests: tests,
    financialFunctionExclusions: [...A5_FINANCIAL_FUNCTION_EXCLUSIONS, ...A5_PHASE02_FINANCIAL_FUNCTION_EXCLUSIONS],
    safePhase02FunctionsIncluded: [...A5_SAFE_PHASE02_FUNCTIONS],
    skippedMigrations: [...A5_SKIPPED_MIGRATIONS],
    financeExcluded: true,
    seedExecuted: false,
    hostedSupabaseCredentialsUsed: false,
    stagingTouched: false,
    productionTouched: false,
    realMoneyOrWalletOperations: false,
    physicalStorageObjectsUploaded: false,
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : "A5 scratch replay failed.");
    process.exitCode = 1;
  }
}
