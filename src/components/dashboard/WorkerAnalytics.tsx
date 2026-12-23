import Link from "next/link";
import { AnalyticsReportActions } from "@/components/dashboard/AnalyticsReportActions";
import { buildWorkerAnalyticsReport } from "@/lib/analytics/core/analytics-report-builders";
import { SectionError } from "@/components/dashboard/parts";
import { formatWhen } from "@/lib/dashboard/core/format";
import { formatUsd } from "@/lib/dashboard/core/money";
import type { Section } from "@/lib/dashboard/core/data";
import type {
  WorkerAnalytics,
  WorkerAnalyticsGranularity,
  WorkerAnalyticsQuery,
} from "@/lib/analytics/core/worker-analytics";

const card = "analytics-print-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";

function percent(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function bucketLabel(value: string, granularity: WorkerAnalyticsGranularity): string {
  const date = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", granularity === "month"
    ? { month: "short", year: "2-digit", timeZone: "UTC" }
    : { month: "short", day: "numeric", timeZone: "UTC" },
  ).format(date);
}

function SummaryCard({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <article className={card}>
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">{value}</p>
      {note ? <p className="mt-1 text-xs text-slate-500">{note}</p> : null}
    </article>
  );
}

function CompletionTrend({ analytics }: { analytics: WorkerAnalytics }) {
  const maxReviewed = Math.max(
    1,
    ...analytics.trend.map((row) => row.approved + row.rejected),
  );

  return (
    <section className={card} aria-labelledby="completion-trend-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="completion-trend-title" className="font-semibold text-slate-900">Task completion trend</h2>
          <p className="mt-1 text-sm text-slate-600">Approved and rejected reviews by review date. Submission dates are listed separately below.</p>
        </div>
        <div className="flex flex-wrap gap-3 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />Approved</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />Rejected</span>
        </div>
      </div>

      {analytics.trend.every((row) => row.approved + row.rejected === 0) ? (
        <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No task reviews were recorded in this date range.</p>
      ) : (
        <div role="region" aria-label="Worker analytics chart. Scroll horizontally to view all periods." tabIndex={0} className="mt-5 max-w-full overflow-x-auto overscroll-x-contain pb-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <div className="flex min-w-max items-end gap-2">
            {analytics.trend.map((row) => {
              const total = row.approved + row.rejected;
              const approvedHeight = (row.approved / maxReviewed) * 100;
              const rejectedHeight = (row.rejected / maxReviewed) * 100;
              return (
                <div key={row.bucketStart} className="flex w-11 flex-col items-center gap-2">
                  <span className="text-[11px] font-semibold tabular-nums text-slate-700">{total}</span>
                  <div
                    className="flex h-28 w-7 flex-col-reverse justify-start overflow-hidden rounded-md bg-slate-100"
                    role="img"
                    aria-label={bucketLabel(row.bucketStart, analytics.granularity) + ": " + row.approved + " approved, " + row.rejected + " rejected"}
                  >
                    <div className="w-full bg-emerald-500" style={{ height: approvedHeight + "%" }} />
                    <div className="w-full bg-rose-500" style={{ height: rejectedHeight + "%" }} />
                  </div>
                  <span className="text-[10px] text-slate-500">{bucketLabel(row.bucketStart, analytics.granularity)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div role="region" aria-label="Worker analytics table. Scroll horizontally to view all columns." tabIndex={0} className="mt-4 max-w-full overflow-x-auto overscroll-x-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
        <table className="min-w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2 pr-4 font-medium">Period</th>
              <th className="py-2 pr-4 text-right font-medium">Submitted</th>
              <th className="py-2 pr-4 text-right font-medium">Approved</th>
              <th className="py-2 pr-4 text-right font-medium">Rejected</th>
              <th className="py-2 text-right font-medium">Awaiting review</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-700">
            {analytics.trend.map((row) => (
              <tr key={row.bucketStart}>
                <td className="whitespace-nowrap py-2 pr-4">{bucketLabel(row.bucketStart, analytics.granularity)}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{row.submitted.toLocaleString("en-US")}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{row.approved.toLocaleString("en-US")}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{row.rejected.toLocaleString("en-US")}</td>
                <td className="py-2 text-right tabular-nums">{row.awaitingReview.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function EarningsTrend({ analytics }: { analytics: WorkerAnalytics }) {
  const maxUnits = analytics.trend.reduce(
    (maximum, row) => row.earnedUnits > maximum ? row.earnedUnits : maximum,
    0n,
  );

  return (
    <section className={card} aria-labelledby="earnings-trend-title">
      <div>
        <h2 id="earnings-trend-title" className="font-semibold text-slate-900">Credited earnings trend</h2>
        <p className="mt-1 text-sm text-slate-600">Only worker task-reward credits from your wallet ledger are included. Deposits and adjustments are excluded.</p>
      </div>

      {maxUnits === 0n ? (
        <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No task rewards were credited in this date range.</p>
      ) : (
        <div role="region" aria-label="Worker analytics chart. Scroll horizontally to view all periods." tabIndex={0} className="mt-5 max-w-full overflow-x-auto overscroll-x-contain pb-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <div className="flex min-w-max items-end gap-2">
            {analytics.trend.map((row) => {
              const height = Number((row.earnedUnits * 10_000n) / maxUnits) / 100;
              return (
                <div key={row.bucketStart} className="flex w-12 flex-col items-center gap-2">
                  <span className="max-w-12 truncate text-[10px] font-semibold tabular-nums text-slate-700" title={formatUsd(row.earnedUnits)}>
                    {row.earnedUnits > 0n ? formatUsd(row.earnedUnits) : "—"}
                  </span>
                  <div className="flex h-28 w-7 items-end overflow-hidden rounded-md bg-slate-100" role="img" aria-label={bucketLabel(row.bucketStart, analytics.granularity) + ": " + formatUsd(row.earnedUnits)}>
                    <div className="w-full rounded-t-sm bg-indigo-500" style={{ height: height + "%" }} />
                  </div>
                  <span className="text-[10px] text-slate-500">{bucketLabel(row.bucketStart, analytics.granularity)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function EarningsHistory({ analytics }: { analytics: WorkerAnalytics }) {
  return (
    <section className={card} aria-labelledby="earnings-history-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="earnings-history-title" className="font-semibold text-slate-900">Recent credited task rewards</h2>
          <p className="mt-1 text-sm text-slate-600">Latest 20 rewards inside the selected date range.</p>
        </div>
        <span className="text-sm font-semibold tabular-nums text-slate-700">{analytics.summary.rewardTransactions.toLocaleString("en-US")} total credits</span>
      </div>

      {analytics.earningsHistory.length === 0 ? (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No credited task rewards found for these dates.</p>
      ) : (
        <ul className="mt-4 divide-y divide-slate-100">
          {analytics.earningsHistory.map((item) => (
            <li key={item.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-900">{item.description?.trim() || "Task reward"}</p>
                <p className="mt-1 text-xs text-slate-500">{formatWhen(item.createdAt)}</p>
              </div>
              <p className="shrink-0 text-sm font-semibold tabular-nums text-emerald-700">+{formatUsd(item.amountUnits)}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WorkerAnalyticsPageView({
  query,
  analytics,
  queryError,
}: {
  query: WorkerAnalyticsQuery;
  analytics: Section<WorkerAnalytics>;
  queryError: string | null;
}) {
  const data = analytics.status === "ok" ? analytics.data : null;
  const summary = data?.summary;
  const exportReport = data ? buildWorkerAnalyticsReport(data, new Date().toISOString()) : null;

  return (
    <div className="space-y-6 analytics-print-root analytics-motion-in">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Worker analytics</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">Review task outcomes and credited task rewards over time. All dates and chart buckets use UTC.</p>
        </div>
        <Link href="/worker/progress" className="analytics-print-hide rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          View progress
        </Link>
      </header>

      {exportReport ? <p className="analytics-print-only text-xs text-slate-600">Reporting period: {query.from} to {query.to} UTC · Grouped by {query.granularity} · Generated {exportReport.generatedAt}</p> : null}

      <form method="get" action="/worker/analytics" className={card + " analytics-print-hide grid gap-4 sm:grid-cols-2 lg:grid-cols-4"}>
        <div>
          <label htmlFor="analytics-from" className="mb-1 block text-sm font-medium text-slate-700">From (UTC)</label>
          <input id="analytics-from" name="from" type="date" required defaultValue={query.from} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" />
        </div>
        <div>
          <label htmlFor="analytics-to" className="mb-1 block text-sm font-medium text-slate-700">To (UTC)</label>
          <input id="analytics-to" name="to" type="date" required defaultValue={query.to} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" />
        </div>
        <div>
          <label htmlFor="analytics-granularity" className="mb-1 block text-sm font-medium text-slate-700">Group by</label>
          <select id="analytics-granularity" name="granularity" defaultValue={query.granularity} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900">
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
        </div>
        <div className="flex items-end">
          <button type="submit" className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
            Apply filters
          </button>
        </div>
        <p className="text-xs text-slate-500 sm:col-span-2 lg:col-span-4">Choose up to 366 calendar days. Approval rate uses reviewed tasks only; tasks still waiting for review are shown separately.</p>
      </form>

      {exportReport ? <AnalyticsReportActions report={exportReport} /> : null}

      {queryError ? <SectionError message={queryError} /> : analytics.status === "error" ? <SectionError message={analytics.message} /> : null}

      {summary ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6" aria-label="Worker analytics summary">
            <SummaryCard label="Tasks submitted" value={summary.submitted.toLocaleString("en-US")} />
            <SummaryCard label="Approved reviews" value={summary.approved.toLocaleString("en-US")} />
            <SummaryCard label="Rejected reviews" value={summary.rejected.toLocaleString("en-US")} />
            <SummaryCard label="Awaiting review" value={summary.awaitingReview.toLocaleString("en-US")} />
            <SummaryCard label="Approval rate" value={summary.approvalRatePercent === null ? "—" : percent(summary.approvalRatePercent) + "%"} note="Approved ÷ reviewed decisions" />
            <SummaryCard label="Task rewards earned" value={formatUsd(summary.earnedUnits)} note="For selected dates" />
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            <CompletionTrend analytics={data!} />
            <EarningsTrend analytics={data!} />
          </div>

          <EarningsHistory analytics={data!} />
        </>
      ) : !queryError && analytics.status === "ok" ? (
        <p className={card + " text-sm text-slate-600"}>No analytics data is available for this period.</p>
      ) : null}
    </div>
  );
}
