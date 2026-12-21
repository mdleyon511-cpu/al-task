import test from "node:test";
import assert from "node:assert/strict";
import {
  analyticsReportFilename,
  analyticsReportToCsv,
  analyticsReportToJson,
  createAnalyticsExportReport,
} from "../../src/lib/analytics/core/analytics-export.ts";

const report = createAnalyticsExportReport({
  scope: "Advertiser",
  title: "Advertiser analytics report",
  generatedAt: "2026-12-21T11:30:00.000Z",
  period: { from: "2026-12-01", to: "2026-12-21", granularity: "week", timezone: "UTC" },
  sections: [
    {
      title: "Summary",
      columns: ["Metric", "Value", "Definition"],
      rows: [
        ["Campaigns launched", 12, "Campaign launch timestamp"],
        ["Campaign spend", "$120.50", "Full budget charged at launch"],
      ],
    },
    {
      title: "Network breakdown",
      columns: ["Network", "Campaigns", "Charged"],
      rows: [["Instagram", 7, "$70.00"], ["YouTube", 5, "$50.50"]],
    },
  ],
  notes: ["Campaign spend reflects the full budget charged at launch."],
});

test("CSV exports every report section with UTF-8 BOM, CRLF and quoted cells", () => {
  const csv = analyticsReportToCsv(report);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv, /"Report","Advertiser analytics report"/);
  assert.match(csv, /"Summary"\r\n"Metric","Value","Definition"/);
  assert.match(csv, /"Network breakdown"\r\n"Network","Campaigns","Charged"/);
  assert.match(csv, /"Instagram","7","\$70\.00"/);
  assert.match(csv, /"Reporting notes"/);
});

test("CSV escapes quotes, commas, line breaks and spreadsheet formula starters", () => {
  const unsafe = createAnalyticsExportReport({
    ...report,
    sections: [{
      title: "Imported labels",
      columns: ["Label", "Count"],
      rows: [
        ['Campaign, "special"', 1],
        ["First line\nSecond line", 2],
        ['=HYPERLINK("https://example.invalid")', 3],
        ["  +SUM(1,1)", 4],
        ["@SUM(1,1)", 5],
      ],
    }],
  });
  const csv = analyticsReportToCsv(unsafe);
  assert.ok(csv.includes('"Campaign, ""special"""'));
  assert.ok(csv.includes('"First line\nSecond line"'));
  assert.ok(csv.includes('"\'=HYPERLINK(""https://example.invalid"")"'));
  assert.ok(csv.includes('"\'  +SUM(1,1)"'));
  assert.ok(csv.includes('"\'@SUM(1,1)"'));
});

test("JSON export preserves report metadata, sections and exact formatted monetary strings", () => {
  const json = JSON.parse(analyticsReportToJson(report));
  assert.equal(json.formatVersion, 1);
  assert.equal(json.scope, "Advertiser");
  assert.equal(json.period.timezone, "UTC");
  assert.equal(json.sections[0].rows[1][1], "$120.50");
  assert.equal(json.sections[1].rows.length, 2);
});

test("file names are deterministic, date-scoped and contain no unsafe path characters", () => {
  assert.equal(
    analyticsReportFilename(report, "csv"),
    "al-task-advertiser-analytics-2026-12-01-to-2026-12-21.csv",
  );
  const unsafe = createAnalyticsExportReport({
    ...report,
    scope: "Admin / Finance & Revenue",
  });
  assert.equal(
    analyticsReportFilename(unsafe, "json"),
    "al-task-admin-finance-revenue-analytics-2026-12-01-to-2026-12-21.json",
  );
});
