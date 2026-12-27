import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  adaptBase07ForFinanceExcludedScratch,
  adaptPhase07HelpdeskForAdminRpcClosedScratch,
  ENABLE_RLS_FOR_ALL_PUBLIC_TABLES,
} from "../../scripts/qa/phase-a5-phase07-support-scratch-replay.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("A5 base Phase02/07 adapter keeps Support/content schema but excludes missing finance/Phase06 trigger targets", () => {
  const source = read("../../supabase/migrations/20261105120700_support_content_audit.sql");
  const adapted = adaptBase07ForFinanceExcludedScratch(source);
  const triggerTail = adapted.slice(adapted.lastIndexOf("do $$"));

  assert.match(adapted, /create table public\.support_tickets/);
  assert.match(adapted, /create table public\.support_messages/);
  assert.match(adapted, /create table public\.notifications/);
  assert.match(adapted, /create table public\.admin_activity_logs/);
  assert.match(adapted, /create or replace function private\.create_notification/);
  assert.match(adapted, /create or replace function private\.log_admin_activity/);
  assert.doesNotMatch(triggerTail, /'payment_methods'|'pro_campaign_details'|'task_issue_reports'/);
  assert.doesNotMatch(adapted, /insert into public\.achievement_definitions/);
  assert.match(adapted, /A5 scratch adaptation: achievement catalogue inserts are omitted/);
});

test("A5 rejects a changed base Phase02/07 audit trigger contract", () => {
  const source = read("../../supabase/migrations/20261105120700_support_content_audit.sql");
  assert.throws(
    () => adaptBase07ForFinanceExcludedScratch(source.replace("'payment_methods'", "'payments_new'")),
    /unexpected base Phase 07 admin-audit trigger list/,
  );
});

test("A5 Phase07 adapter retains owner RPC grants and does not grant Admin RPCs", () => {
  const source = read("../../supabase/migrations/20261201120100_phase07_support_helpdesk.sql");
  const adapted = adaptPhase07HelpdeskForAdminRpcClosedScratch(source);
  const finalGrant = adapted.slice(adapted.lastIndexOf("grant execute on function"));
  const revokeBlock = adapted.slice(adapted.lastIndexOf("revoke all on function"));

  assert.match(finalGrant, /public\.support_create_ticket/);
  assert.match(finalGrant, /public\.support_reply/);
  assert.match(finalGrant, /public\.support_attachment_access/);
  assert.doesNotMatch(finalGrant, /public\.admin_support_/);
  assert.match(revokeBlock, /public\.admin_support_list/);
  assert.match(revokeBlock, /public\.admin_support_assign/);
});

test("A5 adapter rejects an unexpected Phase07 privilege block", () => {
  const source = read("../../supabase/migrations/20261201120100_phase07_support_helpdesk.sql");
  assert.throws(
    () => adaptPhase07HelpdeskForAdminRpcClosedScratch(source.replaceAll("public.admin_support_assign", "public.admin_assignment")),
    /unexpected Phase 07 public\/Admin RPC grant contract/,
  );
});

test("A5 enables RLS on every new public base table before relying on default-deny ACL", () => {
  assert.match(ENABLE_RLS_FOR_ALL_PUBLIC_TABLES, /not c\.relrowsecurity/);
  assert.match(ENABLE_RLS_FOR_ALL_PUBLIC_TABLES, /alter table public\.%I enable row level security/);
});

test("Phase07 support permission helper requires the target Admin profile to be active", () => {
  const source = read("../../supabase/migrations/20261201120100_phase07_support_helpdesk.sql");
  const start = source.indexOf("create or replace function private.support_user_can");
  const end = source.indexOf("$$;", source.indexOf("as $$", start));
  assert.ok(start >= 0 && end > start);
  const helper = source.slice(start, end + 3);
  assert.match(helper, /join public\.profiles p on p\.id = aur\.user_id and p\.account_status = 'active'/);
});

test("Phase06 full campaign migration remains excluded while hard wallet/campaign-charge dependencies remain", () => {
  const baseCampaigns = read("../../supabase/migrations/20261105120600_campaigns_tasks.sql");
  const phase06 = read("../../supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql");
  assert.match(baseCampaigns, /charge_transaction_id\s+uuid not null references public\.wallet_transactions/);
  assert.match(phase06, /private\.apply_wallet_transaction/);
  assert.match(phase06, /'campaign_charge'/);
  assert.match(phase06, /public\.deposit_requests/);
  assert.match(phase06, /public\.withdrawal_requests/);
});
