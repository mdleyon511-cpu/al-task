import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  A5_FINANCIAL_FUNCTION_EXCLUSIONS,
  A5_MIGRATION_FILES,
  A5_PHASE02_FINANCIAL_FUNCTION_EXCLUSIONS,
  A5_SAFE_PHASE02_FUNCTIONS,
  A5_SKIPPED_MIGRATIONS,
  adaptA4FinalInvariantsForA5Scratch,
  adaptPhase02CampaignSchemaForFinanceExcludedScratch,
  adaptPhase02ContentAuditForFinanceExcludedScratch,
  adaptPhase06MigrationForFinanceExcludedScratch,
  extractCampaignTaskPolicySection,
  extractSafePhase02NonfinancialBusinessFunctions,
  validateA5ScratchDatabaseUrl,
} from "../../scripts/qa/phase-a5-phase06-07-nonfinancial-scratch-replay.mjs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const escapeRegExp = (value) => value.replace(/[.*+?^$()|[\]\\]/g, "\\$&");

test("A5 accepts only its exact loopback PostgreSQL 17.12 scratch target", () => {
  const parsed = validateA5ScratchDatabaseUrl(
    "postgresql://postgres:local-only@127.0.0.1:5432/al_task_a5_scratch",
  );
  assert.equal(parsed.hostname, "127.0.0.1");
  assert.equal(parsed.pathname, "/al_task_a5_scratch");

  for (const value of [
    "https://127.0.0.1:5432/al_task_a5_scratch",
    "postgresql://postgres:secret@db.example.supabase.co:5432/al_task_a5_scratch",
    "postgresql://postgres:secret@127.0.0.1:5433/al_task_a5_scratch",
    "postgresql://postgres:secret@127.0.0.1:5432/postgres",
    "postgresql://service_role:secret@127.0.0.1:5432/al_task_a5_scratch",
    "postgresql://postgres@127.0.0.1:5432/al_task_a5_scratch",
    "postgresql://postgres:secret@127.0.0.1:5432/al_task_a5_scratch?sslmode=require",
  ]) {
    assert.throws(() => validateA5ScratchDatabaseUrl(value));
  }
});

test("A5 preserves A4 final invariants while adapting only the scratch database name", () => {
  const source = read("tests/fixtures/phase-a4/final-invariants.sql");
  const adapted = adaptA4FinalInvariantsForA5Scratch(source);

  assert.match(source, /current_database\(\) <> 'al_task_a4_scratch'/);
  assert.match(adapted, /current_database\(\) <> 'al_task_a5_scratch'/);
  assert.doesNotMatch(adapted, /al_task_a4_scratch/);
  assert.match(adapted, /expected 14 finance-excluded public tables/i);
  assert.match(adapted, /expected 15 public non-financial policies/i);
  assert.match(adapted, /expected exactly 3 private Storage SELECT policies/i);
  assert.match(adapted, /Admin RPCs remain API-executable/i);
});

test("A5 Phase02 campaign schema removes only the two wallet foreign keys", () => {
  const source = read("supabase/migrations/20261105120600_campaigns_tasks.sql");
  const adapted = adaptPhase02CampaignSchemaForFinanceExcludedScratch(source);

  assert.match(adapted, /charge_transaction_id\s+uuid,/);
  assert.match(adapted, /reward_transaction_id\s+uuid,/);
  assert.doesNotMatch(adapted, /public\.wallet_transactions/i);
  assert.match(adapted, /ts_paid_has_credit check/i);
  assert.match(adapted, /reward_transaction_id is not null/i);
  assert.match(adapted, /create table public\.campaigns/i);
  assert.match(adapted, /create table public\.task_reservations/i);
  assert.match(adapted, /create table public\.task_submissions/i);
  assert.match(adapted, /create trigger tr_enforce_capacity/i);
  assert.match(adapted, /create trigger ts_guard_final/i);
});

test("A5 Phase02 support/content migration omits only the absent finance audit-trigger target", () => {
  const source = read("supabase/migrations/20261105120700_support_content_audit.sql");
  const adapted = adaptPhase02ContentAuditForFinanceExcludedScratch(source);

  assert.doesNotMatch(adapted, /'payment_methods',/);
  assert.match(adapted, /create table public\.support_tickets/i);
  assert.match(adapted, /create table public\.support_messages/i);
  assert.match(adapted, /create table public\.notifications/i);
  assert.match(adapted, /create table public\.admin_activity_logs/i);
  assert.match(adapted, /create or replace function private\.create_notification/i);
  assert.match(adapted, /create or replace function private\.log_admin_activity/i);
  assert.match(adapted, /create or replace function private\.audit_admin_change/i);
});

test("A5 extracts exactly the non-financial base campaigns/tasks ACL section", () => {
  const source = read("supabase/migrations/20261105120900_rls_policies_grants.sql");
  const extracted = extractCampaignTaskPolicySection(source);

  assert.equal((extracted.match(/create policy\b/gi) || []).length, 13);
  assert.match(extracted, /campaigns_select_own/i);
  assert.match(extracted, /tr_select_own/i);
  assert.match(extracted, /ts_select_own/i);
  assert.match(extracted, /tir_update_admin/i);
  assert.doesNotMatch(extracted, /wallets|wallet_transactions|payment_methods|deposit_requests|withdrawal_requests|support_tickets/i);
  assert.doesNotMatch(extracted, /grant execute/i);
});

test("A5 removes the exact Phase06 wallet-credit/charge/dashboard RPCs but keeps safe read/request RPCs", () => {
  const source = read("supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql");
  const { sql, removed } = adaptPhase06MigrationForFinanceExcludedScratch(source);

  assert.deepEqual(removed.map((item) => item.name), A5_FINANCIAL_FUNCTION_EXCLUSIONS.map((item) => item.split(".").pop()));
  assert.deepEqual(removed.map((item) => item.reason), [
    "private.finalize_submission",
    "private.apply_wallet_transaction",
    "public.wallets",
  ]);
  assert.doesNotMatch(sql, /^reward credited exactly once\\.';$/m);
  assert.doesNotMatch(sql, /^RPC \\(admin: task_reviews.review\\): approve \\/ reject an In Queue submission; reward credited exactly once\\.';$/m);

  for (const forbidden of [
    "private.apply_wallet_transaction",
    "private.finalize_submission",
    "public.wallets",
    "public.wallet_transactions",
    "public.deposit_requests",
    "public.withdrawal_requests",
    "public.admin_review_queue_submission",
    "public.admin_review_pro_campaign_request",
    "public.admin_dashboard_stats",
  ]) {
    assert.doesNotMatch(sql, new RegExp(escapeRegExp(forbidden), "i"));
  }

  for (const safe of [
    "public.consume_rate_limit",
    "public.issue_verification_code",
    "public.admin_decide_verification",
    "public.create_pro_campaign_request",
    "public.admin_list_campaigns",
    "public.search_available_tasks",
    "public.get_task_details",
    "public.cancel_task_reservation",
    "public.admin_list_submissions",
    "public.admin_resolve_task_report",
  ]) {
    assert.match(sql, new RegExp("create or replace function " + escapeRegExp(safe) + "\\(", "i"));
  }
});

test("A5 extracts only safe Phase02 task lifecycle functions from the mixed business migration", () => {
  const source = read("supabase/migrations/20261105120800_business_functions.sql");
  const { sql, functions } = extractSafePhase02NonfinancialBusinessFunctions(source);

  assert.deepEqual(functions, [...A5_SAFE_PHASE02_FUNCTIONS]);
  assert.deepEqual(A5_PHASE02_FINANCIAL_FUNCTION_EXCLUSIONS, [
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

  for (const safe of A5_SAFE_PHASE02_FUNCTIONS) {
    assert.match(sql, new RegExp("create\\s+(?:or\\s+replace\\s+)?function\\s+" + escapeRegExp(safe) + "\\(", "i"));
  }
  for (const forbidden of [
    "private.apply_wallet_transaction",
    "private.finalize_submission",
    "public.launch_campaign",
    "public.complete_automatic_review",
    "public.admin_review_submission",
    "public.create_deposit_request",
    "public.request_withdrawal",
    "public.admin_adjust_wallet",
    "public.wallets",
    "public.wallet_transactions",
  ]) {
    assert.doesNotMatch(sql.toLowerCase(), new RegExp(escapeRegExp(forbidden), "i"));
  }

  assert.match(sql, /grant execute on function[\s\S]*public\.reserve_task\(uuid\)/i);
  assert.match(sql, /grant execute on function public\.admin_cancel_campaign\(uuid, text\) to authenticated/i);
});

test("A5 replay plan includes Phase06/07 non-financial SQL and explicitly excludes both Storage packages", () => {
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261105120600_campaigns_tasks.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261105120700_support_content_audit.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261124120100_phase06_canonical_identifier.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261201120000_phase07_support_status_enum.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261201120100_phase07_support_helpdesk.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("exact safe task lifecycle function extracts")));
  assert.ok(A5_SKIPPED_MIGRATIONS.some((path) => path.includes("20261124120200_phase06_storage.sql")));
  assert.ok(A5_SKIPPED_MIGRATIONS.some((path) => path.includes("20261201120200_phase07_support_storage.sql")));
  assert.equal(A5_MIGRATION_FILES.some((path) => /seed\.sql|phase06_storage|phase07_support_storage/.test(path)), false);
});

test("A5 final SQL invariant keeps the finance, RLS, Support RPC, storage and no-fixture boundaries", () => {
  const sql = read("tests/fixtures/phase-a5/phase06-07-final-invariants.sql");
  const rls = read("tests/fixtures/phase-a5/nonfinancial-app-rls-enable.sql");
  const phase07 = read("supabase/migrations/20261201120100_phase07_support_helpdesk.sql");
  const lifecycle = read("tests/fixtures/phase-a5/phase06-07-task-support-rollback-test.sql");

  assert.match(sql, /al_task_a5_scratch/);
  assert.match(sql, /170012/);
  assert.match(sql, /40 public base tables/);
  assert.match(sql, /38 finance-excluded public policies/);
  assert.match(sql, /finance exclusion failed/);
  assert.match(sql, /support_create_ticket/);
  assert.match(sql, /public\.reserve_task/);
  assert.match(sql, /public\.submit_task/);
  assert.match(sql, /private\.close_campaign/);
  assert.match(sql, /public\.admin_cancel_campaign/);
  assert.match(sql, /admin_activity_logs/);
  assert.match(sql, /physical object was created/);

  assert.match(lifecycle, /public\.reserve_task/);
  assert.match(lifecycle, /public\.submit_task/);
  assert.match(lifecycle, /reward_transaction_id is null/i);
  assert.match(lifecycle, /public\.report_task_issue/);
  assert.match(lifecycle, /public\.admin_cancel_campaign/);
  assert.match(lifecycle, /public\.support_create_ticket/);
  assert.match(lifecycle, /public\.support_reply/);
  assert.match(lifecycle, /rollback;/i);
  assert.match(rls, /alter table public\.\%I enable row level security/i);
  assert.match(phase07, /revoke all on public\.support_tickets, public\.support_messages/i);
  assert.match(phase07, /grant execute on function[\s\S]*to authenticated/i);
  assert.match(phase07, /support_internal_notes/);
  assert.match(phase07, /support_ticket_events/);
});
