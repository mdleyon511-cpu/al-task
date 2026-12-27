import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPhase02NonFinancialTaskRpcSlice } from "../../scripts/qa/phase-a5.3-task-rpc-scratch-replay.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("A5.3 extracts the campaign close helper and three worker task RPCs while reusing the A3.5 active-account guard", () => {
  const source = read("../../supabase/migrations/20261105120800_business_functions.sql");
  const adapted = buildPhase02NonFinancialTaskRpcSlice(source);
  for (const marker of [
    "create or replace function private.close_campaign(",
    "create or replace function public.reserve_task(",
    "create or replace function public.submit_task(",
    "create or replace function public.report_task_issue(",
  ]) assert.ok(adapted.includes(marker), "missing " + marker);
  assert.equal((adapted.match(/create or replace function /g) ?? []).length, 4);
  assert.doesNotMatch(adapted, /create or replace function private\.require_active_user/);
  const a35 = read("../../supabase/migrations/20261226152000_phase_a3_admin_account_status_enforcement.sql");
  assert.match(a35, /create or replace function private\.require_active_user\(\)[\s\S]*?private\.is_account_active\(v_uid\)/);
  assert.match(a35, /revoke execute on function private\.require_active_user\(\) from public, anon, authenticated, service_role/);
});

test("A5.3 worker lifecycle SQL contains no wallet, payout, deposit or settlement dependency", () => {
  const source = read("../../supabase/migrations/20261105120800_business_functions.sql");
  const adapted = buildPhase02NonFinancialTaskRpcSlice(source);
  assert.doesNotMatch(adapted, /private\.apply_wallet_transaction|wallet_transactions|public\.wallets/);
  assert.doesNotMatch(adapted, /deposit_requests|withdrawal_requests|campaign_charge|worker_reward_credit|withdrawal_payout/);
  assert.doesNotMatch(adapted, /private\.finalize_submission|private\.award_achievements/);
});

test("A5.3 campaign threshold closure stores no unspent monetary analytics", () => {
  const source = read("../../supabase/migrations/20261105120800_business_functions.sql");
  const adapted = buildPhase02NonFinancialTaskRpcSlice(source);
  assert.match(adapted, /unspent_amount_at_close = null -- A5\.3 scratch boundary/);
  assert.doesNotMatch(adapted, /unspent_amount_at_close = \(c\.quantity_total/);
});

test("A5.3 exposes only the three worker RPCs to authenticated, not anonymous or service role", () => {
  const source = read("../../supabase/migrations/20261105120800_business_functions.sql");
  const adapted = buildPhase02NonFinancialTaskRpcSlice(source);
  for (const marker of [
    "grant execute on function public.reserve_task(uuid) to authenticated;",
    "grant execute on function public.submit_task(uuid, text, text) to authenticated;",
    "grant execute on function public.report_task_issue(uuid, public.task_issue_category, text) to authenticated;",
    "revoke all on function private.require_active_user() from public, anon, authenticated, service_role;",
    "revoke all on function private.close_campaign(uuid, public.campaign_status, text) from public, anon, authenticated, service_role;",
  ]) assert.ok(adapted.includes(marker), "missing ACL boundary " + marker);
});

test("A5.3 refuses a source change that introduces a wallet operation into submit_task", () => {
  const source = read("../../supabase/migrations/20261105120800_business_functions.sql");
  const submitStart = source.indexOf("create or replace function public.submit_task(");
  const reportStart = source.indexOf("create or replace function public.report_task_issue(", submitStart);
  const submitSection = source.slice(submitStart, reportStart);
  const changedSubmit = submitSection.replace(
    "return v_id;\nexception\n  when unique_violation then",
    "perform private.apply_wallet_transaction(v_uid, 'worker_reward_credit', 1, 0, 'invalid', 'task', v_id, 'invalid');\n  return v_id;\nexception\n  when unique_violation then",
  );
  const changed = source.slice(0, submitStart) + changedSubmit + source.slice(reportStart);
  assert.notEqual(changed, source);
  assert.throws(() => buildPhase02NonFinancialTaskRpcSlice(changed), /wallet\/finance operation/);
});

test("A5.3 refuses removal of the ten-distinct-reports campaign removal behavior", () => {
  const source = read("../../supabase/migrations/20261105120800_business_functions.sql");
  const changed = source.replace("if v_count >= 10 then", "if v_count >= 11 then");
  assert.notEqual(changed, source);
  assert.throws(() => buildPhase02NonFinancialTaskRpcSlice(changed), /unexpected worker task lifecycle source contract/);
});

test("A5.3 existing worker flows call the exact database RPCs and enforce active session before proof upload", () => {
  const flows = read("../../src/lib/tasks/core/flows.ts");
  const actions = read("../../src/lib/tasks/actions.ts");
  const server = read("../../src/lib/phase06/server.ts");
  assert.match(flows, /rpc\("reserve_task"/);
  assert.match(flows, /rpc\("submit_task"/);
  assert.match(flows, /rpc\("report_task_issue"/);
  assert.match(flows, /d\.user\?\.accountActive !== true/);
  assert.match(flows, /\$\{d\.user!\.id\}\/\$\{raw\.reservationId\}\//);
  assert.match(actions, /submitTaskFlow/);
  assert.match(server, /service_is_account_active/);
});

test("A5.3 public task RPC source functions keep SECURITY DEFINER and empty search_path", () => {
  const source = read("../../supabase/migrations/20261105120800_business_functions.sql");
  const adapted = buildPhase02NonFinancialTaskRpcSlice(source);
  for (const name of ["public.reserve_task","public.submit_task","public.report_task_issue"]) {
    const start = adapted.indexOf("create or replace function " + name + "(");
    const next = adapted.indexOf("create or replace function ", start + 10);
    const functionSql = adapted.slice(start, next < 0 ? adapted.length : next);
    assert.match(functionSql, /security definer/i);
    assert.match(functionSql, /set search_path\s*=\s*''/i);
  }
});


test("A5.3 submit_task binds proof storage paths to the authenticated owner and exact reservation", () => {
  const source = read("../../supabase/migrations/20261105120800_business_functions.sql");
  const adapted = buildPhase02NonFinancialTaskRpcSlice(source);
  const start = adapted.indexOf("create or replace function public.submit_task(");
  const next = adapted.indexOf("create or replace function public.report_task_issue(", start + 10);
  const submit = adapted.slice(start, next);
  assert.match(submit, /split_part\(v_path, '\/', 1\) <> v_uid::text/);
  assert.match(submit, /split_part\(v_path, '\/', 2\) <> p_reservation_id::text/);
  assert.match(submit, /proof_screenshot_path_invalid/);
  assert.match(submit, /\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{12\}/);
  assert.doesNotMatch(submit, /wallet_transactions|apply_wallet_transaction/);
});
