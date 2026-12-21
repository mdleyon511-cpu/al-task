import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("admin page is server-gated by the existing analytics.view section permission", () => {
  const page = read("src/app/admin/analytics-revenue/page.tsx");
  const server = read("src/lib/admin/server.ts");
  const access = read("src/lib/admin/core/access.ts");
  assert.match(page, /requireAdmin\("analytics-revenue", "\/admin\/analytics-revenue"\)/);
  assert.match(page, /loadAdminAnalytics/);
  assert.match(page, /AdminShell permissions=\{permissions\} current="analytics-revenue"/);
  assert.match(server, /loadAdminPermissions/);
  assert.match(access, /permissions\.has\(p\)/);
});

test("dashboard uses an aggregate RPC through the session database client only", () => {
  const loader = read("src/lib/analytics/core/admin-analytics-data.ts");
  const ui = read("src/components/dashboard/AdminAnalytics.tsx");
  assert.match(loader, /get_admin_platform_analytics/);
  assert.doesNotMatch(loader, /service_role|SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE_KEY/i);
  assert.doesNotMatch(loader, /\.from\(/);
  assert.match(ui, /Wallet ledger activity/);
  assert.match(ui, /Network performance/);
  assert.match(ui, /Commission allocation/);
  assert.match(ui, /not recognized profit/);
  assert.match(ui, /UTC/);
});

test("finance and task labels preserve the reporting semantics", () => {
  const ui = read("src/components/dashboard/AdminAnalytics.tsx");
  assert.match(ui, /Actual ledger entries created during the selected period/);
  assert.match(ui, /current lifetime totals/);
  assert.match(ui, /reviewed_at/);
  assert.match(ui, /Campaign budget charged/);
  assert.match(ui, /Worker reward allocation/);
});
