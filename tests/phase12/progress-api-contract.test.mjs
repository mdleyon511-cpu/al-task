import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const sql = read("supabase/migrations/20261219130531_phase12_worker_progress_api.sql");
const model = read("src/lib/tasks/core/progress.ts");

test("worker progress RPC is a zero-argument SECURITY INVOKER function using an empty search_path", () => {
  assert.match(sql, /create or replace function public\.get_my_worker_progress\(\)/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /auth\.uid\(\)/i);
  assert.match(sql, /if v_user_id is null then[\s\S]*?not_authenticated/i);
  assert.doesNotMatch(sql, /p_user_id|p_worker_id|p_uid/i);
  assert.doesNotMatch(sql, /security definer/i);
});

test("the RPC exposes only a read-only authenticated execute grant", () => {
  assert.match(sql, /revoke all on function public\.get_my_worker_progress\(\) from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function public\.get_my_worker_progress\(\) to authenticated/i);
  assert.doesNotMatch(sql, /\b(insert into|update public\.|delete from|truncate)\b/i);
});

test("approved task progress comes only from paid submissions; approval rate uses all submitted rows", () => {
  assert.match(sql, /count\(\*\) filter \(where s\.status = 'paid'\)/i);
  assert.match(sql, /count\(\*\) filter \(where s\.status = 'rejected'\)/i);
  assert.match(sql, /count\(\*\) filter \(where s\.status in \('in_queue', 'pending'\)\)/i);
  assert.match(sql, /round\(100\.0 \* t\.approved_tasks \/ t\.total_submitted, 2\)/i);
  assert.match(sql, /where s\.worker_id = v_user_id/i);
});

test("lifetime earnings use wallets.total_earned and no balance/deposit/withdrawal fields", () => {
  assert.match(sql, /select w\.total_earned from public\.wallets w where w\.user_id = v_user_id/i);
  assert.doesNotMatch(sql, /available_balance|total_deposited|total_withdrawn|total_spent/i);
});

test("milestone progress is read from active definitions and exposes exact decimal strings", () => {
  assert.match(sql, /from public\.achievement_definitions d/i);
  assert.match(sql, /where d\.is_active/i);
  assert.match(sql, /'current_value', p\.current_value::text/i);
  assert.match(sql, /'threshold', p\.threshold::text/i);
  assert.match(sql, /'remaining', greatest\(p\.threshold - p\.current_value, 0::numeric\)::text/i);
  assert.match(sql, /'progress_percent'/i);
  assert.match(sql, /order by p\.sort_order, p\.code/i);
  assert.match(sql, /task_milestones jsonb/i);
  assert.match(sql, /earnings_milestones jsonb/i);
});

test("the parser keeps money in BigInt units and never decides earned/unlocked status", () => {
  assert.match(model, /import \{ toUnits \}/);
  assert.match(model, /currentUnits: bigint/);
  assert.match(model, /lifetimeEarningsUnits: bigint/);
  assert.doesNotMatch(model, /isUnlocked|isEarned|status:\s*["']earned/i);
  assert.match(model, /export function toWorkerProgress\(value: unknown\)/);
});
