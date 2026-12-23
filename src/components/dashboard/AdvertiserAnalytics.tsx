import Link from "next/link";
import { AnalyticsReportActions } from "@/components/dashboard/AnalyticsReportActions";
import { buildAdvertiserAnalyticsReport } from "@/lib/analytics/core/analytics-report-builders";
import { SectionError } from "@/components/dashboard/parts";
import { formatWhen } from "@/lib/dashboard/core/format";
import { formatUsd } from "@/lib/dashboard/core/money";
import type { Section } from "@/lib/dashboard/core/data";
import type {
  AdvertiserAnalytics,
  AdvertiserAnalyticsGranularity,
  AdvertiserAnalyticsQuery,
} from "@/lib/analytics/core/advertiser-analytics";

const card = "analytics-print-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";

function percent(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function bucketLabel(value: string, granularity: AdvertiserAnalyticsGranularity): string {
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

function CampaignTrend({ analytics }: { analytics: AdvertiserAnalytics }) {
  const maxTasks = Math.max(1, ...analytics.trend.map((item) => item.tasksSubmitted));
  const noTasks = analytics.trend.every((item) => item.tasksSubmitted === 0);

  return (
    <section className={card} aria-labelledby="campaign-trend-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="campaign-trend-title" className="font-semibold text-slate-900">Campaign activity trend</h2>
          <p className="mt-1 text-sm text-slate-600">Campaigns are grouped by launch date. Submission and review totals reflect their current lifetime status.</p>
        </div>
        <div className="text-xs text-slate-500">Tasks submitted</div>
      </div>

      {noTasks ? (
        <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No campaign submissions were recorded for campaigns launched in this period.</p>
      ) : (
        <div role="region" aria-label="Campaign activity chart. Scroll horizontally to view all periods." tabIndex={0} className="mt-5 max-w-full overflow-x-auto overscroll-x-contain pb-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <div className="flex min-w-max items-end gap-2">
            {analytics.trend.map((item) => {
              const height = (item.tasksSubmitted / maxTasks) * 100;
              return (
                <div key={item.bucketStart} className="flex w-12 flex-col items-center gap-2">
                  <span className="text-[10px] font-semibold tabular-nums text-slate-700">{item.tasksSubmitted.toLocaleString("en-US")}</span>
                  <div className="flex h-28 w-7 items-end overflow-hidden rounded-md bg-slate-100" role="img" aria-label={bucketLabel(item.bucketStart, analytics.granularity) + ": " + item.campaignCount + " campaigns and " + item.tasksSubmitted + " tasks submitted"}>
                    <div className="w-full rounded-t-sm bg-indigo-500" style={{ height: height + "%" }} />
                  </div>
                  <span className="text-[10px] text-slate-500">{bucketLabel(item.bucketStart, analytics.granularity)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div role="region" aria-label="Analytics table. Scroll horizontally to view all columns." tabIndex={0} className="mt-4 max-w-full overflow-x-auto overscroll-x-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
        <table className="min-w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2 pr-4 font-medium">Launch period</th>
              <th className="py-2 pr-4 text-right font-medium">Campaigns</th>
              <th className="py-2 pr-4 text-right font-medium">Submitted</th>
              <th className="py-2 pr-4 text-right font-medium">Approved</th>
              <th className="py-2 pr-4 text-right font-medium">Rejected</th>
              <th className="py-2 text-right font-medium">Awaiting</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-700">
            {analytics.trend.map((item) => (
              <tr key={item.bucketStart}>
                <td className="whitespace-nowrap py-2 pr-4">{bucketLabel(item.bucketStart, analytics.granularity)}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{item.campaignCount.toLocaleString("en-US")}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{item.tasksSubmitted.toLocaleString("en-US")}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{item.approved.toLocaleString("en-US")}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{item.rejected.toLocaleString("en-US")}</td>
                <td className="py-2 text-right tabular-nums">{item.awaitingReview.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SpendTrend({ analytics }: { analytics: AdvertiserAnalytics }) {
  const maxSpend = analytics.trend.reduce(
    (maximum, item) => item.totalSpendUnits > maximum ? item.totalSpendUnits : maximum,
    0n,
  );

  return (
    <section className={card} aria-labelledby="spend-trend-title">
      <div>
        <h2 id="spend-trend-title" className="font-semibold text-slate-900">Campaign spend trend</h2>
        <p className="mt-1 text-sm text-slate-600">Full campaign budgets charged when campaigns launched. Closed campaigns are not refunded under the current campaign rules.</p>
      </div>

      {maxSpend === 0n ? (
        <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No campaign charges were recorded for this launch period.</p>
      ) : (
        <div role="region" aria-label="Campaign activity chart. Scroll horizontally to view all periods." tabIndex={0} className="mt-5 max-w-full overflow-x-auto overscroll-x-contain pb-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <div className="flex min-w-max items-end gap-2">
            {analytics.trend.map((item) => {
              const height = Number((item.totalSpendUnits * 10_000n) / maxSpend) / 100;
              return (
                <div key={item.bucketStart} className="flex w-14 flex-col items-center gap-2">
                  <span className="max-w-14 truncate text-[10px] font-semibold tabular-nums text-slate-700" title={formatUsd(item.totalSpendUnits)}>
                    {item.totalSpendUnits > 0n ? formatUsd(item.totalSpendUnits) : "—"}
                  </span>
                  <div className="flex h-28 w-7 items-end overflow-hidden rounded-md bg-slate-100" role="img" aria-label={bucketLabel(item.bucketStart, analytics.granularity) + ": " + formatUsd(item.totalSpendUnits) + " charged"}>
                    <div className="w-full rounded-t-sm bg-emerald-500" style={{ height: height + "%" }} />
                  </div>
                  <span className="text-[10px] text-slate-500">{bucketLabel(item.bucketStart, analytics.granularity)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function NetworkBreakdown({ analytics }: { analytics: AdvertiserAnalytics }) {
  return (
    <section className={card} aria-labelledby="network-breakdown-title">
      <div>
        <h2 id="network-breakdown-title" className="font-semibold text-slate-900">Network performance</h2>
        <p className="mt-1 text-sm text-slate-600">Results grouped by the networks used by campaigns launched in the selected period.</p>
      </div>
      {analytics.networkBreakdown.length === 0 ? (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No network performance data is available for this period.</p>
      ) : (
        <div role="region" aria-label="Analytics table. Scroll horizontally to view all columns." tabIndex={0} className="mt-4 max-w-full overflow-x-auto overscroll-x-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Network</th>
                <th className="py-2 pr-4 text-right font-medium">Campaigns</th>
                <th className="py-2 pr-4 text-right font-medium">Submitted</th>
                <th className="py-2 pr-4 text-right font-medium">Fulfillment</th>
                <th className="py-2 text-right font-medium">Charged</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {analytics.networkBreakdown.map((item) => (
                <tr key={item.networkName}>
                  <td className="whitespace-nowrap py-2 pr-4 font-medium text-slate-900">{item.networkName}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{item.campaignCount.toLocaleString("en-US")}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{item.tasksSubmitted.toLocaleString("en-US")}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{item.fulfillmentRatePercent === null ? "—" : percent(item.fulfillmentRatePercent) + "%"}</td>
                  <td className="py-2 text-right tabular-nums">{formatUsd(item.totalSpendUnits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function statusLabel(status: string): string {
  switch (status) {
    case "active": return "Active";
    case "completed": return "Completed";
    case "cancelled": return "Cancelled";
    case "removed_multiple_reports": return "Removed";
    default: return status;
  }
}

function RecentCampaigns({ analytics }: { analytics: AdvertiserAnalytics }) {
  return (
    <section className={card} aria-labelledby="recent-campaigns-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="recent-campaigns-title" className="font-semibold text-slate-900">Recently launched campaigns</h2>
          <p className="mt-1 text-sm text-slate-600">Latest 10 campaigns launched within the selected date range.</p>
        </div>
        <Link href="/advertiser/campaigns" className="text-sm font-semibold text-indigo-700 underline-offset-2 hover:underline">View all campaigns</Link>
      </div>

      {analytics.recentCampaigns.length === 0 ? (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">You have not launched a campaign in this period.</p>
      ) : (
        <div role="region" aria-label="Analytics table. Scroll horizontally to view all columns." tabIndex={0} className="mt-4 max-w-full overflow-x-auto overscroll-x-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Campaign</th>
                <th className="py-2 pr-4 font-medium">Network / service</th>
                <th className="py-2 pr-4 font-medium">Status</th>
                <th className="py-2 pr-4 text-right font-medium">Submitted</th>
                <th className="py-2 pr-4 text-right font-medium">Fulfillment</th>
                <th className="py-2 pr-4 text-right font-medium">Charged</th>
                <th className="py-2 text-right font-medium">Launched</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {analytics.recentCampaigns.map((campaign) => (
                <tr key={campaign.id}>
                  <td className="whitespace-nowrap py-2 pr-4 font-semibold text-indigo-700">{campaign.campaignCode}</td>
                  <td className="min-w-36 py-2 pr-4">
                    <p className="font-medium text-slate-900">{campaign.networkName}</p>
                    <p className="text-xs text-slate-500">{campaign.serviceName}</p>
                  </td>
                  <td className="whitespace-nowrap py-2 pr-4">{statusLabel(campaign.status)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{campaign.tasksSubmitted.toLocaleString("en-US")} / {campaign.quantityTotal.toLocaleString("en-US")}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{campaign.fulfillmentRatePercent === null ? "—" : percent(campaign.fulfillmentRatePercent) + "%"}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{formatUsd(campaign.budgetUnits)}</td>
                  <td className="whitespace-nowrap py-2 text-right text-xs text-slate-500">{formatWhen(campaign.launchedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AdvertiserAnalyticsPageView({
  query,
  analytics,
  queryError,
}: {
  query: AdvertiserAnalyticsQuery;
  analytics: Section<AdvertiserAnalytics>;
  queryError: string | null;
}) {
  const data = analytics.status === "ok" ? analytics.data : null;
  const summary = data?.summary;
  const exportReport = data ? buildAdvertiserAnalyticsReport(data, new Date().toISOString()) : null;

  return (
    <div className="space-y-6 analytics-print-root analytics-motion-in">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Advertiser analytics</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">Measure campaign delivery, review outcomes, network performance and campaign charges.</p>
        </div>
        <Link href="/advertiser/campaigns" className="analytics-print-hide rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          Manage campaigns
        </Link>
      </header>

      {exportReport ? <p className="analytics-print-only text-xs text-slate-600">Campaign launch period: {query.from} to {query.to} UTC · Grouped by {query.granularity} · Generated {exportReport.generatedAt}</p> : null}

      <form method="get" action="/advertiser/analytics" className={card + " analytics-print-hide grid gap-4 sm:grid-cols-2 lg:grid-cols-4"}>
        <div>
          <label htmlFor="advertiser-analytics-from" className="mb-1 block text-sm font-medium text-slate-700">Campaigns launched from (UTC)</label>
          <input id="advertiser-analytics-from" name="from" type="date" required defaultValue={query.from} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" />
        </div>
        <div>
          <label htmlFor="advertiser-analytics-to" className="mb-1 block text-sm font-medium text-slate-700">Campaigns launched to (UTC)</label>
          <input id="advertiser-analytics-to" name="to" type="date" required defaultValue={query.to} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900" />
        </div>
        <div>
          <label htmlFor="advertiser-analytics-granularity" className="mb-1 block text-sm font-medium text-slate-700">Group by</label>
          <select id="advertiser-analytics-granularity" name="granularity" defaultValue={query.granularity} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900">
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
        <p className="text-xs text-slate-500 sm:col-span-2 lg:col-span-4">Choose up to 366 calendar days. The date range selects campaigns by launch date; submission, review and delivery figures show each selected campaign’s current lifetime totals.</p>
      </form>

      {exportReport ? <AnalyticsReportActions report={exportReport} /> : null}

      {queryError ? <SectionError message={queryError} /> : analytics.status === "error" ? <SectionError message={analytics.message} /> : null}

      {summary ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6" aria-label="Advertiser analytics summary">
            <SummaryCard label="Campaigns launched" value={summary.campaignCount.toLocaleString("en-US")} />
            <SummaryCard label="Campaign spend charged" value={formatUsd(summary.totalSpendUnits)} note="Full budget charged at launch" />
            <SummaryCard label="Tasks submitted" value={summary.tasksSubmitted.toLocaleString("en-US")} note={"Capacity: " + summary.totalQuantity.toLocaleString("en-US")} />
            <SummaryCard label="Approved tasks" value={summary.approved.toLocaleString("en-US")} />
            <SummaryCard label="Awaiting review" value={summary.awaitingReview.toLocaleString("en-US")} />
            <SummaryCard label="Fulfillment rate" value={summary.fulfillmentRatePercent === null ? "—" : percent(summary.fulfillmentRatePercent) + "%"} note="Submitted tasks ÷ campaign capacity" />
          </section>

          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Campaign status and approval summary">
            <SummaryCard label="Active campaigns" value={summary.activeCampaigns.toLocaleString("en-US")} />
            <SummaryCard label="Completed campaigns" value={summary.completedCampaigns.toLocaleString("en-US")} />
            <SummaryCard label="Rejected tasks" value={summary.rejected.toLocaleString("en-US")} />
            <SummaryCard label="Review approval rate" value={summary.approvalRatePercent === null ? "—" : percent(summary.approvalRatePercent) + "%"} note="Approved ÷ reviewed decisions" />
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            <CampaignTrend analytics={data!} />
            <SpendTrend analytics={data!} />
          </div>

          <NetworkBreakdown analytics={data!} />
          <RecentCampaigns analytics={data!} />
        </>
      ) : !queryError && analytics.status === "ok" ? (
        <p className={card + " text-sm text-slate-600"}>No advertiser analytics data is available for this period.</p>
      ) : null}
    </div>
  );
}
