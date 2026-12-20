import { WorkerAnalyticsPageView } from "@/components/dashboard/WorkerAnalytics";
import { requireMode } from "@/lib/dashboard/access";
import { loadWorkerAnalytics } from "@/lib/analytics/core/worker-analytics-data";
import {
  parseWorkerAnalyticsQuery,
  type WorkerAnalyticsGranularity,
} from "@/lib/analytics/core/worker-analytics";

export const metadata = { title: "Worker analytics — AL Task" };

type SearchParams = {
  from?: string | string[];
  to?: string | string[];
  granularity?: string | string[];
};

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function defaultRange() {
  const to = new Date().toISOString().slice(0, 10);
  const fromDate = new Date(to + "T00:00:00.000Z");
  fromDate.setUTCDate(fromDate.getUTCDate() - 29);
  return { from: fromDate.toISOString().slice(0, 10), to };
}

export default async function WorkerAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { db } = await requireMode("worker", "/worker/analytics");
  const params = await searchParams;
  const defaults = defaultRange();
  const from = single(params.from) ?? defaults.from;
  const to = single(params.to) ?? defaults.to;
  const selectedGranularity = single(params.granularity) ?? "day";
  const parsed = parseWorkerAnalyticsQuery(from, to, selectedGranularity);

  const query = parsed.ok
    ? parsed.value
    : {
        from,
        to,
        granularity: selectedGranularity === "week" || selectedGranularity === "month"
          ? selectedGranularity
          : "day",
      } as { from: string; to: string; granularity: WorkerAnalyticsGranularity };

  const analytics = parsed.ok
    ? await loadWorkerAnalytics(db, query)
    : { status: "error" as const, message: parsed.message };

  return (
    <WorkerAnalyticsPageView
      query={query}
      analytics={analytics}
      queryError={parsed.ok ? null : parsed.message}
    />
  );
}
