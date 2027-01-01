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
  if (result.error) throw new Error("A5 " + label + " could not start psql: " + result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "psql exited unsuccessfully").trim();
    throw new Error("A5 " + label + " failed (exit " + result.status + "):\n" + detail.slice(-8000));
  }
  return (result.stdout || "").trim();
}
function ensureNoHostedCredentials() {
  const forbidden = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN", "NEXT_PUBLIC_SUPABASE_URL"];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length > 0) throw new Error("A5 scratch process refuses hosted Supabase credentials/environment values: " + present.join(", "));
}

export function adaptBase07ForFinanceExcludedScratch(sql) {
  if (typeof sql !== "string") throw new TypeError("Base Phase 02/07 migration SQL must be a string.");
  const triggerList = [
    "  foreach t in array array[",
    "    'networks', 'services', 'service_instruction_templates', 'payment_methods',",
    "    'announcements', 'guide_categories', 'guides', 'platform_rules', 'platform_rule_versions',",
    "    'site_settings', 'achievement_definitions', 'admin_roles', 'admin_role_permissions',",
    "    'pro_campaign_details', 'task_issue_reports'",
    "  ] loop",
  ].join("\n");
  const safeTriggerList = [
    "  foreach t in array array[",
    "    'networks', 'services', 'service_instruction_templates',",
    "    'announcements', 'guide_categories', 'guides', 'platform_rules', 'platform_rule_versions',",
    "    'site_settings', 'achievement_definitions', 'admin_roles', 'admin_role_permissions'",
    "  ] loop",
  ].join("\n");
  if (sql.split(triggerList).length !== 2) throw new Error("A5 refuses an unexpected base Phase 07 admin-audit trigger list.");
  let adapted = sql.replace(triggerList, safeTriggerList);

  const seedStart = adapted.indexOf("-- Reference data: approved tiers");
  const settingsMarker = adapted.indexOf("-- Website settings (Admin section 21)", seedStart);
  if (seedStart < 0 || settingsMarker < 0 || settingsMarker <= seedStart) {
    throw new Error("A5 could not locate the Phase 02 achievement reference-data block.");
  }
  const seedBlock = adapted.slice(seedStart, settingsMarker);
  if (!seedBlock.includes("insert into public.achievement_definitions") || !seedBlock.includes("earnings_500")) {
    throw new Error("A5 refuses an unexpected achievement seed block.");
  }
  adapted = adapted.slice(0, seedStart)
    + "-- A5 scratch adaptation: achievement catalogue inserts are omitted; no seed/reference rows are required for the support replay.\n\n"
    + adapted.slice(settingsMarker);
  const auditTail = adapted.slice(adapted.lastIndexOf("do $$"));
  if (["payment_methods", "pro_campaign_details", "task_issue_reports"].some((name) => auditTail.includes("'" + name + "'"))) {
    throw new Error("A5 base Phase 07 trigger adaptation retained a missing Phase06/finance table.");
  }
  return adapted;
}

export function adaptPhase07HelpdeskForAdminRpcClosedScratch(sql) {
  if (typeof sql !== "string") throw new TypeError("Phase 07 helpdesk SQL must be a string.");
  const marker = "\ngrant execute on function\n  public.support_create_ticket";
  const start = sql.lastIndexOf(marker);
  if (start < 0) throw new Error("A5 could not locate the final Phase 07 public RPC grant block.");
  const originalGrant = sql.slice(start);
  const requiredNames = [
    "public.support_create_ticket", "public.support_reply", "public.support_close_ticket",
    "public.support_my_tickets", "public.support_my_ticket", "public.support_attachment_access",
    "public.admin_support_list", "public.admin_support_assign",
  ];
  if (!requiredNames.every((name) => originalGrant.includes(name))) {
    throw new Error("A5 refuses an unexpected Phase 07 public/Admin RPC grant contract.");
  }
  const safeGrant = [
    "",
    "-- A5 scratch adaptation: retain owner Support RPCs only. All admin_support_* RPCs",
    "-- remain EXECUTE-revoked in keeping with the A3.6 default-deny Admin RPC boundary.",
    "grant execute on function",
    "  public.support_create_ticket(uuid, text, public.app_role, text, text, text, jsonb),",
    "  public.support_reply(uuid, text, text, jsonb),",
    "  public.support_close_ticket(uuid),",
    "  public.support_my_tickets(text, text, text, text, integer, integer),",
    "  public.support_my_ticket(uuid),",
    "  public.support_attachment_access(uuid, uuid)",
    "  to authenticated;",
    "",
  ].join("\n");
  return sql.slice(0, start) + safeGrant;
}

export const ENABLE_RLS_FOR_ALL_PUBLIC_TABLES = [
  "-- A5 scratch-only equivalent of Phase02 migration 9's RLS pass.",
  "do $a5_rls$",
  "declare v_table record;",
  "begin",
  "  for v_table in",
  "    select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace",
  "    where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity",
  "  loop",
  "    execute format('alter table public.%I enable row level security', v_table.relname);",
  "  end loop;",
  "end;",
  "$a5_rls$;",
  "",
].join("\n");

function assertA4Baseline(databaseUrl) {
  const identity = runPsql(databaseUrl, [
    "select current_database() || '|' || current_setting('server_version_num') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace",
    "      where n.nspname='public' and c.relkind in ('r','p')) || '|'",
    "  || (select count(*) from pg_policies where schemaname='public');",
    "",
  ].join("\n"), "A4 baseline preflight");
  if (identity !== REQUIRED_DATABASE + "|" + REQUIRED_VERSION + "|14|15") {
    throw new Error("A5 refuses an unverified A4 baseline. Received: " + identity);
  }
  const finance = runPsql(databaseUrl, [
    "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace",
    "where n.nspname='public' and c.relkind in ('r','p')",
    "  and c.relname = any(array['wallets','wallet_transactions','payment_methods',",
    "    'exchange_rate_quotes','deposit_requests','withdrawal_requests']);",
  ].join("\n"), "finance exclusion preflight");
  if (finance !== "0") throw new Error("A5 refuses a scratch database containing finance tables.");
}

function main() {
  ensureNoHostedCredentials();
  const databaseUrl = validateScratchDatabaseUrl(process.env.A4_SCRATCH_DATABASE_URL);
  assertA4Baseline(databaseUrl);
  const applied = [];

  const base07Path = "supabase/migrations/20261105120700_support_content_audit.sql";
  const base07Source = readRepoFile(base07Path);
  const base07Sql = adaptBase07ForFinanceExcludedScratch(base07Source);
  runPsql(databaseUrl, base07Sql, base07Path + " (finance-excluded audit-trigger adaptation)");
  applied.push({
    path: base07Path, sourceSha256: sha256(base07Source), appliedSqlSha256: sha256(base07Sql), status: "passed",
    adaptations: [
      "Admin-audit trigger creation excludes only payment_methods, pro_campaign_details and task_issue_reports because those finance/Phase06 tables are intentionally absent.",
      "Achievement reference-data inserts are omitted; no seed rows are needed for this support replay.",
    ],
  });

  runPsql(databaseUrl, ENABLE_RLS_FOR_ALL_PUBLIC_TABLES, "enable RLS on all base content/support tables");
  applied.push({ path: "A5 scratch-only Phase02 migration 9 RLS equivalent", status: "passed" });

  const statusPath = "supabase/migrations/20261201120000_phase07_support_status_enum.sql";
  const statusSql = readRepoFile(statusPath);
  runPsql(databaseUrl, statusSql, statusPath);
  applied.push({ path: statusPath, sourceSha256: sha256(statusSql), status: "passed" });

  const helpdeskPath = "supabase/migrations/20261201120100_phase07_support_helpdesk.sql";
  const helpdeskSource = readRepoFile(helpdeskPath);
  const helpdeskSql = adaptPhase07HelpdeskForAdminRpcClosedScratch(helpdeskSource);
  runPsql(databaseUrl, helpdeskSql, helpdeskPath + " (Admin RPC closed adaptation)");
  applied.push({
    path: helpdeskPath, sourceSha256: sha256(helpdeskSource), appliedSqlSha256: sha256(helpdeskSql), status: "passed",
    note: "Support owner RPCs remain authenticated-executable; all admin_support_* EXECUTE grants are omitted and remain revoked.",
  });

  const storagePath = "supabase/migrations/20261201120200_phase07_support_storage.sql";
  const storageSql = readRepoFile(storagePath);
  runPsql(databaseUrl, storageSql, storagePath);
  applied.push({ path: storagePath, sourceSha256: sha256(storageSql), status: "passed" });

  const testPath = "supabase/tests/phase_a5_phase07_support_scratch_test.sql";
  runPsql(databaseUrl, readRepoFile(testPath), testPath);
  const invariantPath = "tests/fixtures/phase-a5/phase07-final-invariants.sql";
  runPsql(databaseUrl, readRepoFile(invariantPath), invariantPath);

  console.log(JSON.stringify({
    suite: "AL Task A5.1 Phase07 finance-excluded PostgreSQL scratch integration",
    database: REQUIRED_DATABASE,
    postgresServerVersion: "17.12",
    appliedMigrations: applied,
    regressionTests: [
      { path: testPath, status: "passed", fixturesRolledBack: true },
      { path: invariantPath, status: "passed" },
    ],
    phase06: "not replayed; core campaigns/task schema has a hard wallet_transactions FK and the same migration includes wallet dashboard metrics and a campaign-charge Pro approval RPC",
    financeExcluded: true,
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
    console.error(error instanceof Error ? error.message : "A5 support scratch replay failed.");
    process.exitCode = 1;
  }
}
