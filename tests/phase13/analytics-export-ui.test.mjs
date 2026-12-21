import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("export actions generate CSV and JSON locally and use the browser print dialog for PDF", () => {
  const actions = read("src/components/dashboard/AnalyticsReportActions.tsx");
  const exporter = read("src/lib/analytics/core/analytics-export.ts");
  assert.match(actions, /analyticsReportToCsv/);
  assert.match(actions, /analyticsReportToJson/);
  assert.match(actions, /window\.print\(\)/);
  assert.match(actions, /new Blob/);
  assert.match(actions, /URL\.createObjectURL/);
  assert.match(actions, /URL\.revokeObjectURL/);
  assert.match(actions, /role="status" aria-live="polite"/);
  assert.match(exporter, /\\uFEFF/);
  assert.match(exporter, /replace\(\/"\//);
  assert.match(exporter, /formatVersion: 1/);
});

test("all three existing analytics views expose only their own loaded report data", () => {
  const views = [
    ["src/components/dashboard/AdminAnalytics.tsx", "buildAdminAnalyticsReport", "Admin"],
    ["src/components/dashboard/WorkerAnalytics.tsx", "buildWorkerAnalyticsReport", "Worker"],
    ["src/components/dashboard/AdvertiserAnalytics.tsx", "buildAdvertiserAnalyticsReport", "Advertiser"],
  ];
  for (const [path, builder, scope] of views) {
    const view = read(path);
    assert.match(view, new RegExp(builder));
    assert.match(view, /AnalyticsReportActions/);
    assert.match(view, /analytics-print-root/);
    assert.match(view, /analytics-print-hide/);
    assert.match(view, /analytics-print-only/);
    assert.doesNotMatch(view, /service_role|SUPABASE_SERVICE_ROLE_KEY/i);
    assert.ok(view.includes("build" + scope + "AnalyticsReport"));
  }
});

test("report exports remain client-side and do not call database APIs or fetch more data", () => {
  const actions = read("src/components/dashboard/AnalyticsReportActions.tsx");
  const builders = read("src/lib/analytics/core/analytics-report-builders.ts");
  assert.doesNotMatch(actions, /\.rpc\(|\.from\(|\bfetch\s*\(/);
  assert.doesNotMatch(builders, /\.rpc\(|\.from\(|\bfetch\s*\(/);
  assert.doesNotMatch(actions + builders, /service_role|SUPABASE_SERVICE_ROLE_KEY/i);
});

test("print output hides controls, shows date context and respects reduced-motion preference", () => {
  const css = read("src/app/globals.css");
  assert.match(css, /@media print/);
  assert.match(css, /\.analytics-print-root/);
  assert.match(css, /\.analytics-print-hide/);
  assert.match(css, /\.analytics-print-only/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /analytics-report-arrive/);
});
