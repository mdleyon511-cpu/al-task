import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261220123000_phase13_advertiser_analytics.sql");
const sql = migration.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");

test("advertiser RPC is a three-argument SECURITY INVOKER wrapper with a fixed search_path", () => {
  assert.match(sql, /create or replace function public\.get_my_advertiser_analytics\(\s*p_from date,\s*p_to date,\s*p_granularity text\s*\)/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /private\.get_my_advertiser_analytics_internal\(p_from, p_to, p_granularity\)/i);
  assert.doesNotMatch(sql.slice(0, sql.indexOf("create or replace function private.")), /security definer/i);
});

test("private aggregate helper uses SECURITY DEFINER only behind private schema and pins search_path", () => {
  assert.match(sql, /create or replace function private\.get_my_advertiser_analytics_internal\(/i);
  assert.match(sql, /security definer/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /auth\.uid\(\)/i);
  assert.doesNotMatch(sql, /p_user_id|p_advertiser_id|p_owner_id|p_uid/i);
});

test("helper strictly scopes selected campaigns and submissions to the signed-in advertiser", () => {
  assert.match(sql, /where c\.advertiser_id = v_user_id/i);
  assert.match(sql, /join selected_campaigns c on c\.id = s\.campaign_id/i);
  assert.match(sql, /c\.launched_at >= b\.starts_at/i);
  assert.match(sql, /c\.launched_at < b\.ends_at/i);
  assert.doesNotMatch(sql, /select \* from public\.task_submissions/i);
});

test("RPC grants authenticated only and private helper has no anon/service_role execute", () => {
  assert.match(sql, /revoke all on function public\.get_my_advertiser_analytics\(date, date, text\)\s*from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function public\.get_my_advertiser_analytics\(date, date, text\)\s*to authenticated/i);
  assert.match(sql, /revoke all on function private\.get_my_advertiser_analytics_internal\(date, date, text\)\s*from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function private\.get_my_advertiser_analytics_internal\(date, date, text\)\s*to authenticated/i);
});

test("campaign charge uses launch-time budget; raw worker/proof data is not returned", () => {
  assert.match(sql, /c\.budget_total/);
  assert.match(sql, /'total_spend', cs\.total_spend::text/i);
  assert.match(sql, /'recent_campaigns'/i);
  assert.doesNotMatch(sql, /proof_screenshot_path|proof_note|worker_id|target_url|email/i);
});

test("daily, weekly, monthly trends and network breakdown contain aggregate-only fields", () => {
  assert.match(sql, /generate_series/i);
  assert.match(sql, /date_trunc\(p_granularity, c\.launched_at at time zone 'UTC'\)/i);
  assert.match(sql, /'network_breakdown'/i);
  assert.match(sql, /'campaign_count'/i);
  assert.match(sql, /'tasks_submitted'/i);
  assert.match(sql, /'approved'/i);
  assert.match(sql, /'rejected'/i);
  assert.match(sql, /'awaiting_review'/i);
  assert.match(sql, /'total_spend'/i);
});

test("advertiser page is server-gated, calls the scoped loader, and does not query task rows directly", () => {
  const page = read("src/app/(dashboard)/advertiser/analytics/page.tsx");
  const loader = read("src/lib/analytics/core/advertiser-analytics-data.ts");
  assert.match(page, /requireMode\("advertiser", "\/advertiser\/analytics"\)/);
  assert.match(page, /parseAdvertiserAnalyticsQuery\(from, to, selectedGranularity\)/);
  assert.match(page, /loadAdvertiserAnalytics\(db, query\)/);
  assert.match(loader, /get_my_advertiser_analytics/);
  assert.match(loader, /p_from/);
  assert.match(loader, /p_to/);
  assert.match(loader, /p_granularity/);
  assert.doesNotMatch(loader, /service_role|SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE_KEY/i);
  assert.doesNotMatch(loader, /from\("campaigns"\)|from\("task_submissions"\)|from\("wallet_transactions"\)/);
});

test("advertiser UI shows spend, delivery, approval, network and launch-date filters", () => {
  const ui = read("src/components/dashboard/AdvertiserAnalytics.tsx");
  assert.match(ui, /name="from" type="date"/);
  assert.match(ui, /name="to" type="date"/);
  assert.match(ui, /option value="day"/);
  assert.match(ui, /option value="week"/);
  assert.match(ui, /option value="month"/);
  assert.match(ui, /Campaign spend trend/);
  assert.match(ui, /Campaign activity trend/);
  assert.match(ui, /Network performance/);
  assert.match(ui, /Recently launched campaigns/);
  assert.match(ui, /Campaign spend charged/);
});

test("advertiser navigation and overview expose the analytics route", () => {
  const nav = read("src/lib/dashboard/core/nav.ts");
  const home = read("src/app/(dashboard)/advertiser/page.tsx");
  assert.match(nav, /id: "analytics", label: "Analytics", href: "\/advertiser\/analytics", icon: "trend"/);
  assert.match(home, /href="\/advertiser\/analytics"/);
});
