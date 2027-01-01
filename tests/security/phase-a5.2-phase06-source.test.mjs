import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  adaptPhase02CampaignSchemaForFinanceExcludedScratch,
  extractPhase02CampaignPolicies,
  adaptPhase06CampaignExtensionForFinanceExcludedScratch,
  ENABLE_RLS_FOR_ALL_PUBLIC_TABLES,
  ADD_PHASE06_ADMIN_AUDIT_TRIGGERS,
} from "../../scripts/qa/phase-a5.2-phase06-campaign-scratch-replay.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("A5.2 Phase02 campaign/task schema keeps opaque UUID references but removes both wallet FKs", () => {
  const source = read("../../supabase/migrations/20261105120600_campaigns_tasks.sql");
  const adapted = adaptPhase02CampaignSchemaForFinanceExcludedScratch(source);

  assert.match(adapted, /charge_transaction_id\s+uuid not null, -- scratch-only opaque legacy reference/);
  assert.match(adapted, /reward_transaction_id\s+uuid, -- scratch-only opaque legacy reference/);
  assert.doesNotMatch(adapted, /references\s+public\.wallet_transactions/i);
  assert.match(adapted, /create table public\.campaigns/);
  assert.match(adapted, /create table public\.task_reservations/);
  assert.match(adapted, /create table public\.task_submissions/);
  assert.match(adapted, /private\.enforce_reservation_capacity/);
});

test("A5.2 refuses unexpected Phase02 wallet reference contracts", () => {
  const source = read("../../supabase/migrations/20261105120600_campaigns_tasks.sql");
  assert.throws(
    () => adaptPhase02CampaignSchemaForFinanceExcludedScratch(source.replace("wallet_transactions (id)", "ledger_entries (id)")),
    /expected exactly one source contract/,
  );
});

test("A5.2 extracts only the exact non-financial Phase02 campaign/task RLS section", () => {
  const source = read("../../supabase/migrations/20261105120900_rls_policies_grants.sql");
  const policies = extractPhase02CampaignPolicies(source);
  for (const name of [
    "campaigns_select_own","campaigns_select_admin","ct_select","pcd_select","pcd_update",
    "tr_select_own","tr_select_admin","ts_select_own","ts_select_admin","trv_select",
    "tir_select_own","tir_select_admin","tir_update_admin",
  ]) assert.match(policies, new RegExp(name));
  assert.doesNotMatch(policies, /wallets_select|deposit_requests|withdrawal_requests|payment_methods/);
});

test("A5.2 Phase06 adapter removes Pro charge, finance dashboard, campaign financial aggregate and reward settlement", () => {
  const source = read("../../supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql");
  const adapted = adaptPhase06CampaignExtensionForFinanceExcludedScratch(source);

  assert.doesNotMatch(adapted, /pro_campaigns\.review/);
  assert.doesNotMatch(adapted, /public\.pro_campaign_requests/);
  assert.doesNotMatch(adapted, /create_pro_campaign_request/);
  assert.doesNotMatch(adapted, /admin_review_pro_campaign_request/);
  assert.doesNotMatch(adapted, /campaign_charge/);
  assert.doesNotMatch(adapted, /private\.apply_wallet_transaction/);
  assert.doesNotMatch(adapted, /public\.admin_dashboard_stats/);
  assert.doesNotMatch(adapted, /public\.get_my_campaign_stats/);
  assert.doesNotMatch(adapted, /private\.finalize_submission/);
});

test("A5.2 Phase06 adapter hides campaign money/ledger columns and unspent values", () => {
  const source = read("../../supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql");
  const adapted = adaptPhase06CampaignExtensionForFinanceExcludedScratch(source);
  const grantStart = adapted.indexOf("revoke select on table public.campaigns");
  const grantEnd = adapted.indexOf("-- 5b. Campaign events", grantStart);
  const grant = adapted.slice(grantStart, grantEnd);

  assert.match(grant, /target_url/);
  assert.doesNotMatch(grant, /budget_total|advertiser_price_snapshot|worker_reward_snapshot|platform_commission_snapshot|charge_transaction_id|unspent_amount_at_close/);
  assert.match(adapted, /jsonb_build_object\('refund', false\)/);
  assert.doesNotMatch(adapted, /'unspent_amount', new\.unspent_amount_at_close/);
});

test("A5.2 Phase06 has no direct service-role campaign/evidence table grants and closes all Admin RPCs", () => {
  const source = read("../../supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql");
  const adapted = adaptPhase06CampaignExtensionForFinanceExcludedScratch(source);
  assert.doesNotMatch(adapted, /grant select on public\.network_account_screenshots to authenticated, service_role/);
  assert.doesNotMatch(adapted, /grant select on public\.campaign_events to authenticated, service_role/);
  assert.doesNotMatch(adapted, /grant select on public\.network_account_screenshots, public\.campaign_events/);
  assert.match(adapted, /revoke all on function %s from public, anon, authenticated, service_role/);
  assert.match(adapted, /admin\\_%/);
});

test("A5.2 keeps all public schema tables RLS-enabled and extends the base audit hooks to Phase06 content tables", () => {
  assert.match(ENABLE_RLS_FOR_ALL_PUBLIC_TABLES, /not c\.relrowsecurity/);
  assert.match(ENABLE_RLS_FOR_ALL_PUBLIC_TABLES, /alter table public\.%I enable row level security/);
  assert.match(ADD_PHASE06_ADMIN_AUDIT_TRIGGERS, /pro_campaign_details_audit/);
  assert.match(ADD_PHASE06_ADMIN_AUDIT_TRIGGERS, /task_issue_reports_audit/);
});

test("A5.2 refuses a Phase06 source where the Pro review permission seed has changed", () => {
  const source = read("../../supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql");
  assert.throws(
    () => adaptPhase06CampaignExtensionForFinanceExcludedScratch(source.replaceAll("pro_campaigns.review", "pro_campaigns.approve")),
    /expected exactly one source contract|unexpected Phase06 Pro-review permission seed/,
  );
});

test("A5.2 refuses a Phase06 source where the finance dashboard contract has changed", () => {
  const source = read("../../supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql");
  assert.throws(
    () => adaptPhase06CampaignExtensionForFinanceExcludedScratch(source.replace("public.deposit_requests", "public.deposit_queue")),
    /unexpected Phase06 finance dashboard aggregate RPC/,
  );
});
