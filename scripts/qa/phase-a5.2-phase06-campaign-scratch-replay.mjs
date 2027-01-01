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
  if (result.error) throw new Error("A5.2 " + label + " could not start psql: " + result.error.message);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "psql exited unsuccessfully").trim();
    throw new Error("A5.2 " + label + " failed (exit " + result.status + "):\n" + detail.slice(-8000));
  }
  return (result.stdout || "").trim();
}
function ensureNoHostedCredentials() {
  const forbidden = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ACCESS_TOKEN", "NEXT_PUBLIC_SUPABASE_URL"];
  const present = forbidden.filter((name) => Boolean(process.env[name]));
  if (present.length > 0) throw new Error("A5.2 scratch process refuses hosted Supabase credentials/environment values: " + present.join(", "));
}
function requireOnce(source, oldText, newText, label) {
  const count = source.split(oldText).length - 1;
  if (count !== 1) throw new Error("A5.2 expected exactly one source contract for " + label + "; found " + count + ".");
  return source.replace(oldText, newText);
}
function removeSection(source, startMarker, endMarker, label, requiredText) {
  const start = source.indexOf(startMarker);
  const end = start < 0 ? -1 : source.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end <= start) throw new Error("A5.2 could not locate " + label + ".");
  const removed = source.slice(start, end);
  if (requiredText && !requiredText.every((needle) => removed.includes(needle))) {
    throw new Error("A5.2 refused an unexpected " + label + " source contract.");
  }
  return source.slice(0, start) + source.slice(end);
}

export function adaptPhase02CampaignSchemaForFinanceExcludedScratch(sql) {
  if (typeof sql !== "string") throw new TypeError("Phase02 campaigns/tasks SQL must be a string.");
  let adapted = requireOnce(
    sql,
    "charge_transaction_id         uuid not null references public.wallet_transactions (id) on delete restrict,",
    "charge_transaction_id         uuid not null, -- scratch-only opaque legacy reference; no ledger table or transaction is imported",
    "campaigns charge reference",
  );
  adapted = requireOnce(
    adapted,
    "reward_transaction_id  uuid references public.wallet_transactions (id) on delete restrict,",
    "reward_transaction_id  uuid, -- scratch-only opaque legacy reference; reward settlement remains disabled",
    "task submission reward reference",
  );
  if (/references\s+public\.wallet_transactions/i.test(adapted)) {
    throw new Error("A5.2 campaign/task schema still contains a wallet ledger foreign key.");
  }
  if (!adapted.includes("constraint ts_paid_has_credit")
      || !adapted.includes("constraint campaigns_budget_exact")
      || !adapted.includes("private.enforce_reservation_capacity")) {
    throw new Error("A5.2 refuses an unexpected Phase02 campaign/task schema contract.");
  }
  return adapted;
}

export function extractPhase02CampaignPolicies(sql) {
  if (typeof sql !== "string") throw new TypeError("Phase02 RLS/grants SQL must be a string.");
  const startMarker = "-- 7. Campaigns & tasks";
  const endMarker = "-- 8. Support";
  const start = sql.indexOf(startMarker);
  const end = start < 0 ? -1 : sql.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end <= start) throw new Error("A5.2 could not locate the exact Phase02 campaigns/tasks policy section.");
  const section = sql.slice(start, end);
  const required = [
    "campaigns_select_own",
    "campaigns_select_admin",
    "ct_select",
    "pcd_select",
    "pcd_update",
    "tr_select_own",
    "tr_select_admin",
    "ts_select_own",
    "ts_select_admin",
    "trv_select",
    "tir_select_own",
    "tir_select_admin",
    "tir_update_admin",
  ];
  if (!required.every((name) => section.includes(name))) {
    throw new Error("A5.2 Phase02 campaign policy matrix changed; refusing replay.");
  }
  return section;
}

export function adaptPhase06CampaignExtensionForFinanceExcludedScratch(sql) {
  if (typeof sql !== "string") throw new TypeError("Phase06 extension SQL must be a string.");
  let adapted = sql;

  adapted = removeSection(
    adapted,
    "-- Permission codes. The Phase 02 catalogue is REUSED; only what Phase 06 truly adds is inserted.",
    "-- -----------------------------------------------------------------------------\n-- 2. Rate limiting.",
    "Phase06 Pro-review permission seed",
    ["pro_campaigns.review", "insert into public.admin_role_permissions"],
  );

  adapted = removeSection(
    adapted,
    "-- 5c. Advertiser statistics for ONE own campaign. Counts only; no worker identities, no per-worker reward.",
    "-- 5d. Admin readers (campaigns.view or pro_campaigns.view). Full rows incl. snapshots.",
    "Phase06 campaign financial aggregate RPC",
    ["public.get_my_campaign_stats", "worker_pool_total", "platform_revenue_total"],
  );

  adapted = removeSection(
    adapted,
    "create or replace function public.admin_review_queue_submission(",
    "create or replace function public.admin_list_submissions(",
    "Phase06 queue-review reward-settlement RPC",
    ["private.finalize_submission", "task_reviews.review"],
  );

  adapted = removeSection(
    adapted,
    "create or replace function public.admin_dashboard_stats()",
    "-- -----------------------------------------------------------------------------\n-- 8. Pro campaign requests.",
    "Phase06 finance dashboard aggregate RPC",
    ["public.deposit_requests", "public.withdrawal_requests", "public.wallets"],
  );

  adapted = removeSection(
    adapted,
    "-- -----------------------------------------------------------------------------\n-- 8. Pro campaign requests.",
    "-- ---- SELECT access for the trusted server on the tables it reads (reports / jobs) -------------------",
    "Phase06 Pro campaign request and charge workflow",
    ["public.create_pro_campaign_request", "public.admin_review_pro_campaign_request", "private.apply_wallet_transaction", "'campaign_charge'"],
  );

  adapted = removeSection(
    adapted,
    "-- ---- SELECT access for the trusted server on the tables it reads (reports / jobs) -------------------",
    "-- ---- Documentation of every new SECURITY DEFINER function",
    "Phase06 direct service-role table grants",
    ["public.network_account_screenshots", "public.campaign_events", "public.pro_campaign_requests"],
  );

  adapted = requireOnce(
    adapted,
    "grant select on public.network_account_screenshots to authenticated, service_role;",
    "grant select on public.network_account_screenshots to authenticated;",
    "network screenshot direct service-role grant",
  );
  adapted = requireOnce(
    adapted,
    "grant select on public.campaign_events to authenticated, service_role;",
    "grant select on public.campaign_events to authenticated;",
    "campaign event direct service-role grant",
  );

  const oldCampaignGrant = [
    "revoke select on table public.campaigns from authenticated;",
    "grant select (id, campaign_code, advertiser_id, service_id, instruction_template_id, instructions_version, campaign_type,",
    "              review_mode, target_url, quantity_total, submitted_count, budget_total, advertiser_price_snapshot,",
    "              instructions_snapshot, status, charge_transaction_id, unspent_amount_at_close, created_at, launched_at,",
    "              completed_at, cancelled_at, removed_at, updated_at)",
    "  on public.campaigns to authenticated;",
  ].join("\n");
  const safeCampaignGrant = [
    "revoke select on table public.campaigns from authenticated;",
    "grant select (id, campaign_code, advertiser_id, service_id, instruction_template_id, instructions_version, campaign_type,",
    "              review_mode, target_url, quantity_total, submitted_count, instructions_snapshot, status,",
    "              created_at, launched_at, completed_at, cancelled_at, removed_at, updated_at)",
    "  on public.campaigns to authenticated;",
  ].join("\n");
  adapted = requireOnce(adapted, oldCampaignGrant, safeCampaignGrant, "campaign non-financial column allow-list");

  adapted = requireOnce(
    adapted,
    "when v_type = 'cancelled' then jsonb_build_object('refund', false, 'unspent_amount', new.unspent_amount_at_close)",
    "when v_type = 'cancelled' then jsonb_build_object('refund', false)",
    "campaign event financial details",
  );

  const adminReviewComment = "comment on function public.admin_review_queue_submission(uuid, boolean, text) is 'RPC (admin: task_reviews.review): approve / reject an In Queue submission; reward credited exactly once.';\n";
  const campaignStatsComment = "comment on function public.get_my_campaign_stats(uuid) is 'RPC (authenticated): counts for ONE own campaign; pool/revenue only for regular campaigns.';\n";
  const dashboardComment = "comment on function public.admin_dashboard_stats() is 'RPC (admin: dashboard.view): live counts for the admin dashboard.';\n";
  const proCreateComment = "comment on function public.create_pro_campaign_request(public.pro_campaign_category, text, text, text, text, integer, uuid) is 'RPC (authenticated advertiser): request a Pro campaign; idempotent by request id; nothing is charged until an Admin approves.';\n";
  const proReviewComment = "comment on function public.admin_review_pro_campaign_request(uuid, boolean, text) is 'RPC (admin: pro_campaigns.review): approve (atomic fixed-price charge + campaign) or reject (no money moved).';\n";
  for (const [text, label] of [
    [adminReviewComment, "queue-review function comment"],
    [campaignStatsComment, "campaign financial aggregate comment"],
    [dashboardComment, "finance dashboard function comment"],
    [proCreateComment, "excluded Pro request function comment"],
    [proReviewComment, "excluded Pro review charge function comment"],
  ]) {
    adapted = requireOnce(adapted, text, "", label);
  }

  const adminRevoke = [
    "",
    "-- A5.2 scratch boundary: all Admin RPCs stay API-inaccessible, preserving the A3.6 fail-closed posture.",
    "do $a52_revoke_admin_rpc$",
    "declare v_proc record;",
    "begin",
    "  for v_proc in",
    "    select p.oid::regprocedure::text as signature",
    "      from pg_proc p join pg_namespace n on n.oid=p.pronamespace",
    "     where n.nspname in ('public','private') and p.prokind='f'",
    "       and p.proname like 'admin\\_%' escape '\\'",
    "  loop",
    "    execute format('revoke all on function %s from public, anon, authenticated, service_role', v_proc.signature);",
    "  end loop;",
    "end;",
    "$a52_revoke_admin_rpc$;",
    "",
  ].join("\n");
  return adapted + adminRevoke;
}

export const ENABLE_RLS_FOR_ALL_PUBLIC_TABLES = [
  "-- A5.2 scratch-only Phase02 migration 9 RLS equivalent.",
  "do $a52_rls$",
  "declare v_table record;",
  "begin",
  "  for v_table in",
  "    select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace",
  "     where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity",
  "  loop",
  "    execute format('alter table public.%I enable row level security', v_table.relname);",
  "  end loop;",
  "end;",
  "$a52_rls$;",
  "",
].join("\n");

export const ADD_PHASE06_ADMIN_AUDIT_TRIGGERS = [
  "-- A5.2 scratch-only extension of Phase02 admin audit triggers to Phase06 tables.",
  "create trigger pro_campaign_details_audit after insert or update or delete on public.pro_campaign_details",
  "  for each row execute function private.audit_admin_change();",
  "create trigger task_issue_reports_audit after insert or update or delete on public.task_issue_reports",
  "  for each row execute function private.audit_admin_change();",
  "",
].join("\n");

function assertA51Baseline(databaseUrl) {
  const identity = runPsql(databaseUrl, [
    "select current_database() || '|' || current_setting('server_version_num') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')) || '|'",
    "  || (select count(*) from pg_policies where schemaname='public') || '|'",
    "  || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity);",
  ].join("\n"), "A5.1 baseline preflight");
  if (identity !== REQUIRED_DATABASE + "|" + REQUIRED_VERSION + "|30|19|30") {
    throw new Error("A5.2 refuses an unverified A5.1 baseline. Received: " + identity);
  }
  const finance = runPsql(databaseUrl, [
    "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace",
    "where n.nspname='public' and c.relkind in ('r','p')",
    "  and c.relname = any(array['wallets','wallet_transactions','payment_methods','exchange_rate_quotes','deposit_requests','withdrawal_requests']);",
  ].join("\n"), "finance exclusion preflight");
  if (finance !== "0") throw new Error("A5.2 refuses a scratch database containing finance tables.");
}

function main() {
  ensureNoHostedCredentials();
  const databaseUrl = validateScratchDatabaseUrl(process.env.A4_SCRATCH_DATABASE_URL);
  assertA51Baseline(databaseUrl);

  const applied = [];
  const baseCampaignPath = "supabase/migrations/20261105120600_campaigns_tasks.sql";
  const baseCampaignSource = readRepoFile(baseCampaignPath);
  const baseCampaignSql = adaptPhase02CampaignSchemaForFinanceExcludedScratch(baseCampaignSource);
  runPsql(databaseUrl, baseCampaignSql, baseCampaignPath + " (wallet FK-excluded scratch adapter)");
  applied.push({
    path: baseCampaignPath,
    sourceSha256: sha256(baseCampaignSource),
    appliedSqlSha256: sha256(baseCampaignSql),
    status: "passed",
    adaptations: [
      "The required campaigns.charge_transaction_id UUID remains an opaque non-null reference with no wallet_transactions FK.",
      "task_submissions.reward_transaction_id remains an optional opaque UUID with no wallet_transactions FK; no rewards are credited.",
    ],
  });

  runPsql(databaseUrl, ENABLE_RLS_FOR_ALL_PUBLIC_TABLES, "enable RLS on Phase06 base public tables");
  applied.push({ path: "A5.2 scratch-only Phase02 migration 9 RLS equivalent", status: "passed" });

  const policiesPath = "supabase/migrations/20261105120900_rls_policies_grants.sql";
  const policiesSource = readRepoFile(policiesPath);
  const policiesSql = extractPhase02CampaignPolicies(policiesSource);
  runPsql(databaseUrl, policiesSql, policiesPath + " (exact campaign/task grant and policy section)");
  applied.push({
    path: policiesPath + " :: Section 7 Campaigns & tasks",
    sourceSha256: sha256(policiesSource),
    appliedSqlSha256: sha256(policiesSql),
    status: "passed",
  });

  const extensionPath = "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql";
  const extensionSource = readRepoFile(extensionPath);
  const extensionSql = adaptPhase06CampaignExtensionForFinanceExcludedScratch(extensionSource);
  runPsql(databaseUrl, extensionSql, extensionPath + " (finance-excluded extension adapter)");
  applied.push({
    path: extensionPath,
    sourceSha256: sha256(extensionSource),
    appliedSqlSha256: sha256(extensionSql),
    status: "passed",
    adaptations: [
      "Pro-review permission seed, Pro request/charge section, wallet/deposit/withdrawal dashboard RPC and campaign financial aggregate RPC omitted.",
      "Queue reward-settlement Admin RPC omitted because private.finalize_submission belongs to the excluded all-in-one business-functions migration.",
      "Campaign budget/price/ledger-reference columns removed from authenticated column SELECT; worker task reward display RPC remains non-settlement metadata only.",
      "Direct service_role table SELECT grants removed; all Admin RPC EXECUTE grants revoked after migration source is applied.",
      "Cancelled campaign event drops unspent_amount from JSON details.",
    ],
  });

  runPsql(databaseUrl, ENABLE_RLS_FOR_ALL_PUBLIC_TABLES, "final RLS enablement for Phase06 extension tables");
  runPsql(databaseUrl, ADD_PHASE06_ADMIN_AUDIT_TRIGGERS, "Phase06 Admin audit triggers");
  runPsql(databaseUrl, [
    "do $a52_revoke$",
    "declare v_proc record;",
    "begin",
    "  for v_proc in select p.oid::regprocedure::text as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace",
    "    where n.nspname in ('public','private') and p.prokind='f' and p.proname like 'admin\\_%' escape '\\'",
    "  loop execute format('revoke all on function %s from public, anon, authenticated, service_role',v_proc.signature); end loop;",
    "end;",
    "$a52_revoke$;",
  ].join("\n"), "A3.6 Admin RPC default-deny postcondition");

  const testPath = "supabase/tests/phase_a5_2_phase06_campaign_scratch_test.sql";
  runPsql(databaseUrl, readRepoFile(testPath), testPath);
  const invariantPath = "tests/fixtures/phase-a5.2/phase06-final-invariants.sql";
  runPsql(databaseUrl, readRepoFile(invariantPath), invariantPath);

  console.log(JSON.stringify({
    suite: "AL Task A5.2 Phase06 non-financial campaign/task PostgreSQL scratch replay",
    database: REQUIRED_DATABASE,
    postgresServerVersion: "17.12",
    appliedMigrations: applied,
    regressionTests: [
      { path: testPath, status: "passed", fixturesRolledBack: true },
      { path: invariantPath, status: "passed" },
    ],
    financeExcluded: true,
    proCampaignChargeExcluded: true,
    adminRpcApiExecution: false,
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
    console.error(error instanceof Error ? error.message : "A5.2 Phase06 scratch replay failed.");
    process.exitCode = 1;
  }
}
