import { formatUsd } from "@/lib/dashboard/core/money";
import { AnalyticsReportActions } from "@/components/dashboard/AnalyticsReportActions";
import { buildAdminAnalyticsReport } from "@/lib/analytics/core/analytics-report-builders";
import type { Section } from "@/lib/dashboard/core/data";
import type {
  AdminAnalytics,
  AdminAnalyticsBucket,
  AdminAnalyticsGranularity,
  AdminAnalyticsQuery,
} from "@/lib/analytics/core/admin-analytics";

const card = "analytics-print-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";

function MetricCard({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <article className={card}>
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">{value}</p>
      {note ? <p className="mt-1 text-xs leading-5 text-slate-500">{note}</p> : null}
    </article>
  );
}
function number(value: number): string { return value.toLocaleString("en-US"); }
function bucketLabel(value: string, granularity: AdminAnalyticsGranularity): string {
  const date = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", granularity === "month"
    ? { month: "short", year: "2-digit", timeZone: "UTC" }
    : { month: "short", day: "numeric", timeZone: "UTC" },
  ).format(date);
}

type CountKey = keyof Pick<AdminAnalyticsBucket,
  "registeredUsers" | "newWorkers" | "newAdvertisers" | "campaignsLaunched" |
  "tasksSubmitted" | "approvedReviews" | "rejectedReviews" |
  "supportCreated" | "supportResolved">;
type MoneyKey = keyof Pick<AdminAnalyticsBucket,
  "depositsCreditedUnits" | "campaignChargesUnits" | "workerRewardsCreditedUnits" |
  "withdrawalPayoutsUnits" | "campaignBudgetUnits" | "workerRewardAllocationUnits" |
  "platformCommissionAllocationUnits">;

function CountTrend({ analytics, series }: {
  analytics: AdminAnalytics;
  series: { key: CountKey; label: string }[];
}) {
  return (
    <div role="region" aria-label="Admin analytics chart. Scroll horizontally to view all periods." tabIndex={0} className="mt-5 max-w-full space-y-5 overflow-x-auto overscroll-x-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
      <div className="min-w-max space-y-5">
        {series.map((item) => {
          const max = Math.max(1, ...analytics.trend.map((row) => row[item.key]));
          return (
            <div key={item.key}>
              <div className="mb-2 flex items-center justify-between gap-4">
                <p className="text-xs font-semibold text-slate-700">{item.label}</p>
                <p className="text-xs tabular-nums text-slate-500">Total: {number(analytics.trend.reduce((sum, row) => sum + row[item.key], 0))}</p>
              </div>
              <div className="flex h-20 items-end gap-1 border-b border-slate-200 px-1">
                {analytics.trend.map((row) => {
                  const value = row[item.key];
                  const height = value === 0 ? 0 : Math.max(3, (value / max) * 100);
                  return (
                    <div
                      key={row.bucketStart}
                      className="group relative flex h-full w-7 shrink-0 items-end"
                      title={bucketLabel(row.bucketStart, analytics.granularity) + ": " + number(value)}
                      aria-label={bucketLabel(row.bucketStart, analytics.granularity) + ": " + number(value) + " " + item.label}
                    >
                      <div className="w-full rounded-t-sm bg-indigo-500" style={{ height: height + "%" }} />
                    </div>
                  );
                })}
              </div>
              <div className="mt-1 flex gap-1 text-[10px] text-slate-500">
                {analytics.trend.map((row, index) => (
                  <span key={row.bucketStart} className="w-7 shrink-0 text-center">
                    {index === 0 || index === analytics.trend.length - 1 || index % Math.max(1, Math.ceil(analytics.trend.length / 8)) === 0
                      ? bucketLabel(row.bucketStart, analytics.granularity)
                      : ""}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MoneyTrend({ analytics, series }: {
  analytics: AdminAnalytics;
  series: { key: MoneyKey; label: string }[];
}) {
  return (
    <div role="region" aria-label="Admin analytics chart. Scroll horizontally to view all periods." tabIndex={0} className="mt-5 max-w-full space-y-5 overflow-x-auto overscroll-x-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
      <div className="min-w-max space-y-5">
        {series.map((item) => {
          const max = analytics.trend.reduce((value, row) => row[item.key] > value ? row[item.key] : value, 0n);
          return (
            <div key={item.key}>
              <div className="mb-2 flex items-center justify-between gap-4">
                <p className="text-xs font-semibold text-slate-700">{item.label}</p>
                <p className="text-xs tabular-nums text-slate-500">Total: {formatUsd(analytics.trend.reduce((sum, row) => sum + row[item.key], 0n))}</p>
              </div>
              <div className="flex h-20 items-end gap-1 border-b border-slate-200 px-1">
                {analytics.trend.map((row) => {
                  const value = row[item.key];
                  const height = value === 0n || max === 0n ? 0 : Math.max(3, Number((value * 10_000n) / max) / 100);
                  return (
                    <div
                      key={row.bucketStart}
                      className="flex h-full w-7 shrink-0 items-end"
                      title={bucketLabel(row.bucketStart, analytics.granularity) + ": " + formatUsd(value)}
                      aria-label={bucketLabel(row.bucketStart, analytics.granularity) + ": " + formatUsd(value) + " " + item.label}
                    >
                      <div className="w-full rounded-t-sm bg-emerald-500" style={{ height: height + "%" }} />
                    </div>
                  );
                })}
              </div>
              <div className="mt-1 flex gap-1 text-[10px] text-slate-500">
                {analytics.trend.map((row, index) => (
                  <span key={row.bucketStart} className="w-7 shrink-0 text-center">
                    {index === 0 || index === analytics.trend.length - 1 || index % Math.max(1, Math.ceil(analytics.trend.length / 8)) === 0
                      ? bucketLabel(row.bucketStart, analytics.granularity)
                      : ""}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function NetworkPerformance({ analytics }: { analytics: AdminAnalytics }) {
  return (
    <section className={card} aria-labelledby="admin-network-title">
      <div>
        <h2 id="admin-network-title" className="font-semibold text-slate-900">Network performance</h2>
        <p className="mt-1 text-sm text-slate-600">Campaigns launched during the selected dates, grouped by their current network. Task totals are current lifetime totals for those campaigns.</p>
      </div>
      {analytics.networkBreakdown.length === 0 ? (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No launched campaigns were found in this period.</p>
      ) : (
        <div role="region" aria-label="Admin analytics table. Scroll horizontally to view all columns." tabIndex={0} className="mt-4 max-w-full overflow-x-auto overscroll-x-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pr-4 font-medium">Network</th>
                <th className="py-2 pr-4 text-right font-medium">Campaigns</th>
                <th className="py-2 pr-4 text-right font-medium">Capacity</th>
                <th className="py-2 pr-4 text-right font-medium">Submitted</th>
                <th className="py-2 pr-4 text-right font-medium">Approved</th>
                <th className="py-2 pr-4 text-right font-medium">Rejected</th>
                <th className="py-2 pr-4 text-right font-medium">Awaiting</th>
                <th className="py-2 pr-4 text-right font-medium">Campaign budget</th>
                <th className="py-2 pr-4 text-right font-medium">Worker allocation</th>
                <th className="py-2 text-right font-medium">Commission allocation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {analytics.networkBreakdown.map((item) => (
                <tr key={item.networkName}>
                  <td className="whitespace-nowrap py-2 pr-4 font-medium text-slate-900">{item.networkName}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{number(item.campaignCount)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{number(item.campaignCapacity)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{number(item.tasksSubmitted)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{number(item.approvedCurrent)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{number(item.rejectedCurrent)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{number(item.awaitingReviewCurrent)}</td>
                  <td className="whitespace-nowrap py-2 pr-4 text-right tabular-nums">{formatUsd(item.campaignBudgetUnits)}</td>
                  <td className="whitespace-nowrap py-2 pr-4 text-right tabular-nums">{formatUsd(item.workerRewardAllocationUnits)}</td>
                  <td className="whitespace-nowrap py-2 text-right tabular-nums">{formatUsd(item.platformCommissionAllocationUnits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function AdminAnalyticsPageView({
  query, analytics, queryError,
}: {
  query: AdminAnalyticsQuery;
  analytics: Section<AdminAnalytics>;
  queryError: string | null;
}) {
  const data = analytics.status === "ok" ? analytics.data : null;
  const summary = data?.summary;
  const exportReport = data ? buildAdminAnalyticsReport(data, new Date().toISOString()) : null;

  return (
    <div className="space-y-6 analytics-print-root analytics-motion-in">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Platform reporting</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Analytics &amp; Revenue</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">Platform-wide growth, campaign activity, worker delivery, support operations and wallet ledger movements.</p>
      </header>

      {exportReport ? <p className="analytics-print-only text-xs text-slate-600">Reporting period: {query.from} to {query.to} UTC · Grouped by {query.granularity} · Generated {exportReport.generatedAt}</p> : null}

      <form method="get" action="/admin/analytics-revenue" className={card + " analytics-print-hide grid gap-4 sm:grid-cols-2 lg:grid-cols-4"}>
        <div>
          <label htmlFor="admin-analytics-from" className="mb-1 block text-sm font-medium text-slate-700">From (UTC)</label>
          <input id="admin-analytics-from" name="from" type="date" required defaultValue={query.from} className={input} />
        </div>
        <div>
          <label htmlFor="admin-analytics-to" className="mb-1 block text-sm font-medium text-slate-700">To (UTC)</label>
          <input id="admin-analytics-to" name="to" type="date" required defaultValue={query.to} className={input} />
        </div>
        <div>
          <label htmlFor="admin-analytics-granularity" className="mb-1 block text-sm font-medium text-slate-700">Group by</label>
          <select id="admin-analytics-granularity" name="granularity" defaultValue={query.granularity} className={input}>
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
        <p className="text-xs leading-5 text-slate-500 sm:col-span-2 lg:col-span-4">
          Select up to 366 calendar days. All reporting boundaries and chart buckets use UTC. Changing the range does not change account or wallet data.
        </p>
      </form>

      {exportReport ? <AnalyticsReportActions report={exportReport} /> : null}

      {queryError ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{queryError}</p> : null}
      {analytics.status === "error" ? <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">{analytics.message}</p> : null}

      {summary ? (
        <>
          <section aria-labelledby="user-snapshot-title">
            <div className="mb-3">
              <h2 id="user-snapshot-title" className="text-lg font-bold text-slate-900">User base</h2>
              <p className="text-xs text-slate-500">Current snapshot, independent of the selected date filter. Worker and Advertiser roles can overlap for one account.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
              <MetricCard label="Registered users" value={number(summary.registeredUsers)} />
              <MetricCard label="Active accounts" value={number(summary.activeUsers)} />
              <MetricCard label="Restricted accounts" value={number(summary.restrictedUsers)} />
              <MetricCard label="Suspended accounts" value={number(summary.suspendedUsers)} />
              <MetricCard label="Worker accounts" value={number(summary.workersCurrent)} />
              <MetricCard label="Advertiser accounts" value={number(summary.advertisersCurrent)} />
            </div>
          </section>

          <section aria-labelledby="period-activity-title">
            <div className="mb-3">
              <h2 id="period-activity-title" className="text-lg font-bold text-slate-900">Activity during selected period</h2>
              <p className="text-xs text-slate-500">New accounts and roles use their creation timestamps; submissions use submitted_at; approved/rejected reviews use reviewed_at.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-8">
              <MetricCard label="New users" value={number(summary.newUsers)} />
              <MetricCard label="New Worker roles" value={number(summary.newWorkers)} />
              <MetricCard label="New Advertiser roles" value={number(summary.newAdvertisers)} />
              <MetricCard label="Campaigns launched" value={number(summary.campaignsLaunched)} note="Selected launch-date cohort" />
              <MetricCard label="Tasks submitted" value={number(summary.tasksSubmitted)} />
              <MetricCard label="Awaiting review" value={number(summary.awaitingReviewCurrent)} note="Current state of submissions in this period" />
              <MetricCard label="Approved reviews" value={number(summary.approvedReviews)} />
              <MetricCard label="Rejected reviews" value={number(summary.rejectedReviews)} />
            </div>
          </section>

          <section aria-labelledby="cohort-title">
            <div className="mb-3">
              <h2 id="cohort-title" className="text-lg font-bold text-slate-900">Launched campaign cohort</h2>
              <p className="text-xs text-slate-500">Campaigns launched within the selected dates. Status and task counts below are their current state and lifetime totals, not events limited to these dates.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard label="Active campaigns" value={number(summary.activeCampaigns)} />
              <MetricCard label="Completed campaigns" value={number(summary.completedCampaigns)} />
              <MetricCard label="Cancelled campaigns" value={number(summary.cancelledCampaigns)} />
              <MetricCard label="Removed campaigns" value={number(summary.removedCampaigns)} />
              <MetricCard label="Campaign capacity" value={number(summary.campaignCapacity)} />
              <MetricCard label="Campaign budget charged" value={formatUsd(summary.campaignBudgetUnits)} note="Full budget recorded at launch" />
              <MetricCard label="Worker reward allocation" value={formatUsd(summary.workerRewardAllocationUnits)} note="Launch snapshot × quantity ÷ 1,000" />
              <MetricCard label="Commission allocation" value={formatUsd(summary.platformCommissionAllocationUnits)} note="Budget component, not recognized profit" />
            </div>
          </section>

          <section aria-labelledby="ledger-title">
            <div className="mb-3">
              <h2 id="ledger-title" className="text-lg font-bold text-slate-900">Wallet ledger activity</h2>
              <p className="text-xs text-slate-500">Actual ledger entries created during the selected period. Deposits, campaign charges and rewards use available_delta; payouts use reserved_delta.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard label="Deposits credited" value={formatUsd(summary.depositsCreditedUnits)} />
              <MetricCard label="Campaign charges" value={formatUsd(summary.campaignChargesUnits)} />
              <MetricCard label="Worker rewards credited" value={formatUsd(summary.workerRewardsCreditedUnits)} />
              <MetricCard label="Withdrawal payouts" value={formatUsd(summary.withdrawalPayoutsUnits)} />
            </div>
          </section>

          <section aria-labelledby="support-title">
            <div className="mb-3">
              <h2 id="support-title" className="text-lg font-bold text-slate-900">Support operations</h2>
              <p className="text-xs text-slate-500">Created/resolved counts follow their event timestamps; unresolved is a current platform snapshot.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <MetricCard label="Tickets created" value={number(summary.supportCreated)} />
              <MetricCard label="Tickets resolved" value={number(summary.supportResolved)} />
              <MetricCard label="Currently unresolved" value={number(summary.supportOpenCurrent)} />
            </div>
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className={card} aria-labelledby="admin-activity-trend-title">
              <h2 id="admin-activity-trend-title" className="font-semibold text-slate-900">Growth &amp; activity trend</h2>
              <p className="mt-1 text-sm text-slate-600">Each row scales independently to make smaller activity series readable.</p>
              <CountTrend analytics={data!} series={[
                { key: "registeredUsers", label: "New user registrations" },
                { key: "newWorkers", label: "Worker roles added" },
                { key: "newAdvertisers", label: "Advertiser roles added" },
                { key: "campaignsLaunched", label: "Campaigns launched" },
                { key: "tasksSubmitted", label: "Platform task submissions" },
                { key: "approvedReviews", label: "Approved reviews" },
                { key: "rejectedReviews", label: "Rejected reviews" },
                { key: "supportCreated", label: "Support tickets created" },
                { key: "supportResolved", label: "Support tickets resolved" },
              ]} />
            </section>
            <section className={card} aria-labelledby="admin-finance-trend-title">
              <h2 id="admin-finance-trend-title" className="font-semibold text-slate-900">Financial activity trend</h2>
              <p className="mt-1 text-sm text-slate-600">Amounts are exact ledger totals grouped by transaction creation date.</p>
              <MoneyTrend analytics={data!} series={[
                { key: "depositsCreditedUnits", label: "Deposits credited" },
                { key: "campaignChargesUnits", label: "Campaign charges" },
                { key: "workerRewardsCreditedUnits", label: "Worker rewards credited" },
                { key: "withdrawalPayoutsUnits", label: "Withdrawal payouts" },
              ]} />
              <div className="mt-5 border-t border-slate-100 pt-4">
                <h3 className="text-sm font-semibold text-slate-800">Campaign budget allocation trend</h3>
                <p className="mt-1 text-xs text-slate-500">Derived from campaign launch snapshots; not ledger cash flow or net profit.</p>
                <MoneyTrend analytics={data!} series={[
                  { key: "campaignBudgetUnits", label: "Campaign budget" },
                  { key: "workerRewardAllocationUnits", label: "Worker reward allocation" },
                  { key: "platformCommissionAllocationUnits", label: "Platform commission allocation" },
                ]} />
              </div>
            </section>
          </div>

          <NetworkPerformance analytics={data!} />
        </>
      ) : !queryError && analytics.status === "ok" ? (
        <p className={card + " text-sm text-slate-600"}>No analytics data is available for this period.</p>
      ) : null}
    </div>
  );
}
