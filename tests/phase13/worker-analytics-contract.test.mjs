import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261220120000_phase13_worker_analytics.sql");
const sql = migration.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");

test("worker analytics RPC is a three-argument SECURITY INVOKER function with fixed search_path", () => {
  assert.match(sql, /create or replace function public\.get_my_worker_analytics\(\s*p_from date,\s*p_to date,\s*p_granularity text\s*\)/i);
  assert.match(sql, /returns jsonb/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /auth\.uid\(\)/i);
  assert.doesNotMatch(sql, /security definer/i);
  assert.doesNotMatch(sql, /p_user_id|p_worker_id|p_uid/i);
});

test("RPC grants only authenticated execute and validates date span and granularity", () => {
  assert.match(sql, /revoke all on function public\.get_my_worker_analytics\(date, date, text\)\s*from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function public\.get_my_worker_analytics\(date, date, text\)\s*to authenticated/i);
  assert.match(sql, /p_to - p_from\) > 365/i);
  assert.match(sql, /p_granularity not in \('day', 'week', 'month'\)/i);
});

test("submission and review metrics use separate UTC event timestamps and approved/rejected states", () => {
  assert.match(sql, /s\.submitted_at >= b\.starts_at/i);
  assert.match(sql, /s\.submitted_at < b\.ends_at/i);
  assert.match(sql, /s\.reviewed_at >= b\.starts_at/i);
  assert.match(sql, /s\.reviewed_at < b\.ends_at/i);
  assert.match(sql, /s\.status = 'paid'/i);
  assert.match(sql, /s\.status = 'rejected'/i);
  assert.match(sql, /s\.status in \('in_queue', 'pending'\)/i);
  assert.match(sql, /round\(100\.0 \* rs\.approved \/ \(rs\.approved \+ rs\.rejected\), 2\)/i);
});

test("earnings are restricted to worker reward ledger credits, never deposits or general balance changes", () => {
  assert.match(sql, /t\.transaction_type = 'worker_reward_credit'/i);
  assert.match(sql, /sum\(t\.available_delta\)/i);
  assert.match(sql, /t\.user_id = v_user_id/i);
  assert.match(sql, /limit 20/i);
  assert.doesNotMatch(sql, /total_deposited|deposit_credit|admin_adjustment/i);
});

test("daily, weekly and monthly time buckets are UTC and include empty periods", () => {
  assert.match(sql, /date_trunc\(p_granularity, p_from::timestamp without time zone\)/i);
  assert.match(sql, /generate_series/i);
  assert.match(sql, /at time zone 'UTC'/i);
  assert.match(sql, /left join submitted_buckets/i);
  assert.match(sql, /left join reviewed_buckets/i);
  assert.match(sql, /left join earned_buckets/i);
});

test("analytics route is worker-mode gated and uses only the scoped RPC loader", () => {
  const page = read("src/app/(dashboard)/worker/analytics/page.tsx");
  const loader = read("src/lib/analytics/core/worker-analytics-data.ts");
  assert.match(page, /requireMode\("worker", "\/worker\/analytics"\)/);
  assert.match(page, /loadWorkerAnalytics\(db, query\)/);
  assert.match(loader, /get_my_worker_analytics/);
  assert.match(loader, /p_from/);
  assert.match(loader, /p_to/);
  assert.match(loader, /p_granularity/);
  assert.doesNotMatch(loader, /service_role|SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE_KEY/i);
  assert.doesNotMatch(loader, /from\("task_submissions"\)|from\("wallet_transactions"\)/);
});

test("worker UI exposes UTC date controls, granularity choices, review metrics and reward history", () => {
  const ui = read("src/components/dashboard/WorkerAnalytics.tsx");
  assert.match(ui, /name="from" type="date"/);
  assert.match(ui, /name="to" type="date"/);
  assert.match(ui, /option value="day"/);
  assert.match(ui, /option value="week"/);
  assert.match(ui, /option value="month"/);
  assert.match(ui, /Task completion trend/);
  assert.match(ui, /Credited earnings trend/);
  assert.match(ui, /Recent credited task rewards/);
  assert.match(ui, /Approval rate/);
});

test("worker navigation and progress page link to analytics without changing advertiser routes", () => {
  const nav = read("src/lib/dashboard/core/nav.ts");
  const progress = read("src/components/dashboard/WorkerProgress.tsx");
  assert.match(nav, /id: "analytics", label: "Analytics", href: "\/worker\/analytics", icon: "trend"/);
  assert.match(progress, /href="\/worker\/analytics"/);
});
