import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

const statsMigration = read("supabase/migrations/20261219125038_phase12_worker_stats_foundation.sql");
const definitionsMigration = read("supabase/migrations/20261105120700_support_content_audit.sql");
const businessFunctions = read("supabase/migrations/20261105120800_business_functions.sql");
const grantsMigration = read("supabase/migrations/20261105120900_rls_policies_grants.sql");
const walletMigration = read("supabase/migrations/20261105120500_wallet_payments.sql");
const myTasksPage = read("src/app/(dashboard)/worker/my-tasks/page.tsx");

test("worker stats RPC is invoker-only, identity-bound and read-only", () => {
  assert.match(statsMigration, /create or replace function public\.get_my_worker_stats\(\)/i);
  assert.match(statsMigration, /security invoker/i);
  assert.match(statsMigration, /set search_path = ''/i);
  assert.match(statsMigration, /where s\.worker_id = \(select auth\.uid\(\)\)/i);
  assert.match(statsMigration, /revoke all on function public\.get_my_worker_stats\(\) from public, anon, authenticated/i);
  assert.match(statsMigration, /grant execute on function public\.get_my_worker_stats\(\) to authenticated/i);
  assert.doesNotMatch(statsMigration, /security definer/i);
  assert.doesNotMatch(statsMigration, /create\s+table/i);
});

test("worker statistics distinguish paid, rejected and awaiting-review submissions", () => {
  assert.match(statsMigration, /count\(\*\) filter \(where s\.status = 'paid'\)/i);
  assert.match(statsMigration, /count\(\*\) filter \(where s\.status = 'rejected'\)/i);
  assert.match(statsMigration, /count\(\*\) filter \(where s\.status in \('in_queue', 'pending'\)\)/i);
  assert.match(statsMigration, /when count\(\*\) = 0 then null::numeric/i);
  assert.match(myTasksPage, /db\.rpc\("get_my_worker_stats"\)/);
});

test("the existing achievement catalog is reused rather than duplicated", () => {
  for (const code of [
    "tasks_1", "tasks_100", "tasks_500", "tasks_2000", "tasks_5000", "tasks_10000",
    "earnings_1", "earnings_5", "earnings_20", "earnings_50", "earnings_100", "earnings_500",
  ]) assert.ok(definitionsMigration.includes(code), `existing milestone missing: ${code}`);
  assert.doesNotMatch(statsMigration, /achievement_definitions|user_achievements/i);
});

test("achievement awards count paid tasks only and use the wallet's worker-reward lifetime total", () => {
  const award = businessFunctions.match(/create or replace function private\.award_achievements\([\s\S]*?\n\$\$;/i)?.[0] ?? "";
  assert.ok(award, "private.award_achievements exists in the baseline migration");
  assert.match(award, /s\.status = 'paid'/i);
  assert.match(award, /w\.total_earned/i);
  assert.match(award, /on conflict \(user_id, achievement_id\) do nothing/i);

  const finalize = businessFunctions.match(/create or replace function private\.finalize_submission\([\s\S]*?\n\$\$;/i)?.[0] ?? "";
  const awardAt = finalize.indexOf("perform private.award_achievements");
  const paidAt = finalize.indexOf("set status = 'paid'");
  const rejectBranch = finalize.indexOf("\n  else", paidAt);
  assert.ok(awardAt > paidAt && awardAt < rejectBranch, "award runs inside the approval branch after the submission is paid");

  const wallet = walletMigration.match(/create or replace function private\.apply_wallet_transaction\([\s\S]*?\n\$\$;/i)?.[0] ?? "";
  assert.match(wallet, /total_earned[\s\S]*?p_type = 'worker_reward_credit'[\s\S]*?p_available_delta/i);
});

test("existing RLS and grants keep achievement history user-scoped and writes privileged", () => {
  assert.match(grantsMigration, /create policy ua_select_own on public\.user_achievements[\s\S]*?user_id = \(select auth\.uid\(\)\)/i);
  assert.match(grantsMigration, /grant select on public\.user_achievements to authenticated/i);
  assert.match(grantsMigration, /create policy ad_select on public\.achievement_definitions[\s\S]*?is_active/i);
});
