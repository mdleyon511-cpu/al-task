"use client";

import { useState } from "react";
import {
  analyticsReportFilename,
  analyticsReportToCsv,
  analyticsReportToJson,
  type AnalyticsExportReport,
} from "@/lib/analytics/core/analytics-export";

function download(content: string, type: string, filename: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function DownloadIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4">
      <path d="M10 2.5v9m0 0 3.25-3.25M10 11.5 6.75 8.25M3.5 13.5v2.25c0 .69.56 1.25 1.25 1.25h10.5c.69 0 1.25-.56 1.25-1.25V13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PrintIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4">
      <path d="M6 6V2.75h8V6M5 14H3.75A1.75 1.75 0 0 1 2 12.25v-3.5C2 7.78 2.78 7 3.75 7h12.5C17.22 7 18 7.78 18 8.75v3.5A1.75 1.75 0 0 1 16.25 14H15M5 11.5h10v6H5v-6Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 9.5h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function AnalyticsReportActions({ report }: { report: AnalyticsExportReport }) {
  const [message, setMessage] = useState("");
  const generated = new Date(report.generatedAt);
  const generatedLabel = Number.isFinite(generated.getTime())
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(generated) + " UTC"
    : report.generatedAt;

  function exportCsv() {
    download(
      analyticsReportToCsv(report),
      "text/csv;charset=utf-8",
      analyticsReportFilename(report, "csv"),
    );
    setMessage("CSV report prepared. Your download should begin shortly.");
  }

  function exportJson() {
    download(
      analyticsReportToJson(report),
      "application/json;charset=utf-8",
      analyticsReportFilename(report, "json"),
    );
    setMessage("JSON report prepared. Your download should begin shortly.");
  }

  function printReport() {
    setMessage("In the print window, choose Save as PDF to keep a PDF copy.");
    window.print();
  }

  return (
    <section className="analytics-report-tools analytics-print-hide analytics-motion-in analytics-motion-delay rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="analytics-export-title">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-5 w-5">
              <path d="M4 3.25h8l4 4v9.5A1.25 1.25 0 0 1 14.75 18h-9.5A1.25 1.25 0 0 1 4 16.75v-12.5A1.25 1.25 0 0 1 5.25 3H12M12 3v4.5h4.5M6.5 11h7M6.5 14h7" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <div>
            <h2 id="analytics-export-title" className="text-sm font-semibold text-slate-900">Take this report with you</h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Export the figures currently shown, including the selected {report.period.granularity} range. Generated {generatedLabel}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={exportCsv} className="analytics-export-button inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 focus-visible:ring-offset-2">
            <DownloadIcon />
            Export CSV
          </button>
          <button type="button" onClick={exportJson} className="analytics-export-button inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
            <DownloadIcon />
            Export JSON
          </button>
          <button type="button" onClick={printReport} className="analytics-export-button inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
            <PrintIcon />
            Print / Save PDF
          </button>
        </div>
      </div>
      <p role="status" aria-live="polite" className="mt-3 min-h-4 text-xs text-slate-500">{message}</p>
      <p className="text-[11px] leading-5 text-slate-400">Exports are generated in this browser from the data already loaded for this account. No extra account or wallet data is requested.</p>
    </section>
  );
}
