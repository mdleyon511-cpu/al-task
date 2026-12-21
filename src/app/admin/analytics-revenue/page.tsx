import { Suspense } from "react";
import { AdminAnalyticsPageView } from "@/components/dashboard/AdminAnalytics";
import { AdminShell } from "@/components/phase06/AdminView";
import { requireAdmin } from "@/lib/admin/server";
import { loadAdminAnalytics } from "@/lib/analytics/core/admin-analytics-data";
import { parseAdminAnalyticsQuery } from "@/lib/analytics/core/admin-analytics";
import type { DbClient } from "@/lib/dashboard/core/data";

export const metadata = { title: "Admin analytics & revenue — AL Task", robots: { index: false, follow: false } };

type SearchParams = { from?: string | string[]; to?: string | string[]; granularity?: string | string[] };
function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}
function defaultRange() {
  const to = new Date().toISOString().slice(0, 10);
  const fromDate = new Date(to + "T00:00:00.000Z");
  fromDate.setUTCDate(fromDate.getUTCDate() - 29);
  return { from: fromDate.toISOString().slice(0, 10), to };
}

export default function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-600">Loading analytics...</div>}>
      <AdminAnalyticsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AdminAnalyticsContent({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase, permissions, email } = await requireAdmin("analytics-revenue", "/admin/analytics-revenue");
  const params = await searchParams;
  const defaults = defaultRange();
  const from = single(params.from) ?? defaults.from;
  const to = single(params.to) ?? defaults.to;
  const granularity = single(params.granularity) ?? "day";
  const parsed = parseAdminAnalyticsQuery(from, to, granularity);
  const query = parsed.ok ? parsed.value : {
    from, to, granularity: granularity === "week" || granularity === "month" ? granularity : "day",
  } as { from: string; to: string; granularity: "day" | "week" | "month" };
  const analytics = parsed.ok
    ? await loadAdminAnalytics(supabase as unknown as DbClient, parsed.value)
    : { status: "error" as const, message: parsed.message };

  return (
    <AdminShell permissions={permissions} current="analytics-revenue" email={email}>
      <AdminAnalyticsPageView query={query} analytics={analytics} queryError={parsed.ok ? null : parsed.message} />
    </AdminShell>
  );
}
