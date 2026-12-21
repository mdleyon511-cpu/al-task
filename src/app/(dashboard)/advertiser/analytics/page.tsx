import { AdvertiserAnalyticsPageView } from "@/components/dashboard/AdvertiserAnalytics";
import { requireMode } from "@/lib/dashboard/access";
import { loadAdvertiserAnalytics } from "@/lib/analytics/core/advertiser-analytics-data";
import {
  parseAdvertiserAnalyticsQuery,
  type AdvertiserAnalyticsGranularity,
} from "@/lib/analytics/core/advertiser-analytics";

export const metadata = { title: "Advertiser analytics — AL Task" };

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

export default async function AdvertiserAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { db } = await requireMode("advertiser", "/advertiser/analytics");
  const params = await searchParams;
  const defaults = defaultRange();
  const from = single(params.from) ?? defaults.from;
  const to = single(params.to) ?? defaults.to;
  const selectedGranularity = single(params.granularity) ?? "day";
  const parsed = parseAdvertiserAnalyticsQuery(from, to, selectedGranularity);

  const query = parsed.ok
    ? parsed.value
    : {
        from,
        to,
        granularity: selectedGranularity === "week" || selectedGranularity === "month"
          ? selectedGranularity
          : "day",
      } as { from: string; to: string; granularity: AdvertiserAnalyticsGranularity };

  const analytics = parsed.ok
    ? await loadAdvertiserAnalytics(db, query)
    : { status: "error" as const, message: parsed.message };

  return (
    <AdvertiserAnalyticsPageView
      query={query}
      analytics={analytics}
      queryError={parsed.ok ? null : parsed.message}
    />
  );
}
