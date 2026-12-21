export type AnalyticsExportCell = string | number | null;

export type AnalyticsExportSection = {
  title: string;
  columns: string[];
  rows: AnalyticsExportCell[][];
};

export type AnalyticsExportReport = {
  formatVersion: 1;
  scope: "Admin" | "Worker" | "Advertiser";
  title: string;
  generatedAt: string;
  period: {
    from: string;
    to: string;
    granularity: "day" | "week" | "month";
    timezone: "UTC";
  };
  sections: AnalyticsExportSection[];
  notes: string[];
};

function csvCell(value: AnalyticsExportCell): string {
  let text = value === null ? "" : String(value);
  // Prefix spreadsheet formula starters in text fields. Numeric cells remain numeric.
  if (typeof value === "string" && /^[\u0000-\u0020]*[=+\-@]/.test(text)) {
    text = "'" + text;
  }
  return '"' + text.replace(/"/g, '""') + '"';
}

function csvRow(values: AnalyticsExportCell[]): string {
  return values.map(csvCell).join(",");
}

/** Produces one Excel-friendly CSV containing clearly separated report tables. */
export function analyticsReportToCsv(report: AnalyticsExportReport): string {
  const rows: AnalyticsExportCell[][] = [
    ["Report", report.title],
    ["Scope", report.scope],
    ["Period (UTC)", report.period.from + " to " + report.period.to],
    ["Grouping", report.period.granularity],
    ["Generated at (UTC)", report.generatedAt],
  ];

  for (const section of report.sections) {
    rows.push([]);
    rows.push([section.title]);
    rows.push(section.columns);
    for (const row of section.rows) {
      rows.push(section.columns.map((_, index) => row[index] ?? null));
    }
  }

  if (report.notes.length > 0) {
    rows.push([]);
    rows.push(["Reporting notes"]);
    rows.push(["Note"]);
    for (const note of report.notes) rows.push([note]);
  }

  return "\uFEFF" + rows.map(csvRow).join("\r\n") + "\r\n";
}

export function analyticsReportToJson(report: AnalyticsExportReport): string {
  return JSON.stringify(report, null, 2) + "\n";
}

export function analyticsReportFilename(
  report: Pick<AnalyticsExportReport, "scope" | "period">,
  extension: "csv" | "json",
): string {
  const scope = report.scope.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return "al-task-" + scope + "-analytics-" + report.period.from + "-to-" + report.period.to + "." + extension;
}

export function createAnalyticsExportReport(input: Omit<AnalyticsExportReport, "formatVersion">): AnalyticsExportReport {
  return { formatVersion: 1, ...input };
}
