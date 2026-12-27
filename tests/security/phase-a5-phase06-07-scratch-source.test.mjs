import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  A5_FINANCIAL_FUNCTION_EXCLUSIONS,
  A5_MIGRATION_FILES,
  A5_SKIPPED_MIGRATIONS,
  adaptPhase02CampaignSchemaForFinanceExcludedScratch,
  adaptPhase02ContentAuditForFinanceExcludedScratch,
  adaptPhase06MigrationForFinanceExcludedScratch,
  extractCampaignTaskPolicySection,
  validateA5ScratchDatabaseUrl,
} from "../../scripts/qa/phase-a5-phase06-07-nonfinancial-scratch-replay.mjs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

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
  ]) assert.doesNotMatch(sql, new RegExp(forbidden.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), "i"));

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
  ]) assert.match(sql, new RegExp("create or replace function " + safe.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), "i"));
});

test("A5 replay plan includes Phase06/07 non-financial SQL and explicitly excludes both Storage packages", () => {
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261105120600_campaigns_tasks.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261105120700_support_content_audit.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261124120100_phase06_canonical_identifier.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261201120000_phase07_support_status_enum.sql")));
  assert.ok(A5_MIGRATION_FILES.some((path) => path.includes("20261201120100_phase07_support_helpdesk.sql")));
  assert.ok(A5_SKIPPED_MIGRATIONS.some((path) => path.includes("20261124120200_phase06_storage.sql")));
  assert.ok(A5_SKIPPED_MIGRATIONS.some((path) => path.includes("20261201120200_phase07_support_storage.sql")));
  assert.equal(A5_MIGRATION_FILES.some((path) => /seed\.sql|phase06_storage|phase07_support_storage/.test(path)), false);
});

test("A5 final SQL invariant keeps the finance, RLS, Support RPC, storage and no-fixture boundaries", () => {
  const sql = read("tests/fixtures/phase-a5/phase06-07-final-invariants.sql");
  const rls = read("tests/fixtures/phase-a5/nonfinancial-app-rls-enable.sql");
  const phase07 = read("supabase/migrations/20261201120100_phase07_support_helpdesk.sql");

  assert.match(sql, /al_task_a5_scratch/);
  assert.match(sql, /170012/);
  assert.match(sql, /40 public base tables/);
  assert.match(sql, /38 finance-excluded public policies/);
  assert.match(sql, /finance exclusion failed/);
  assert.match(sql, /support_create_ticket/);
  assert.match(sql, /physical object was created/);
  assert.match(rls, /alter table public\.\%I enable row level security/i);
  assert.match(phase07, /revoke all on public\.support_tickets, public\.support_messages/i);
  assert.match(phase07, /grant execute on function[\s\S]*to authenticated/i);
  assert.match(phase07, /support_internal_notes/);
  assert.match(phase07, /support_ticket_events/);
});
