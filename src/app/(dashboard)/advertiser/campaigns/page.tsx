import Link from "next/link";
import { Empty } from "@/components/phase06/ui";
import { dt, modeCtx, money } from "@/lib/phase06/pages";
import { campaignStatusLabel } from "@/lib/campaigns/core/model";
import { ResponsiveRecords } from "@/components/responsive/ResponsiveRecords";

export const metadata = { title: "Campaigns — AL Task" };

export default async function CampaignsPage() {
  const { db, userId } = await modeCtx("advertiser", "/advertiser/campaigns");
  const { data, error } = await db.from("campaigns")
    .select("id,campaign_code,status,quantity_total,submitted_count,budget_total,launched_at,campaign_type,services(service_name,networks(name))")
    .eq("advertiser_id", userId).order("launched_at", { ascending: false }).limit(100);
  const rows = (data ?? []) as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Campaigns</h1>
        <Link href="/advertiser/campaigns/new" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">New campaign</Link>
      </header>
      {error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Your campaigns could not be loaded.</p>
        : rows.length === 0 ? <Empty>You have not launched a campaign yet.</Empty> : (
        <ResponsiveRecords
          caption="Your campaigns"
          rows={rows}
          rowKey={(row) => String(row.id)}
          columns={[
            { key: "campaign", label: "Campaign", render: (row) => <Link className="font-semibold text-indigo-700 underline" href={`/advertiser/campaigns/${row.id}`}>{String(row.campaign_code)}</Link> },
            { key: "service", label: "Service", render: (row) => {
              const service = Array.isArray(row.services) ? row.services[0] : row.services;
              const network = service ? (Array.isArray(service.networks) ? service.networks[0] : service.networks) : null;
              return row.campaign_type === "pro" ? "Pro campaign" : <span>{network?.name ?? ""} {service?.service_name ?? ""}</span>;
            } },
            { key: "status", label: "Status", render: (row) => campaignStatusLabel(row.status) },
            { key: "progress", label: "Progress", render: (row) => `${row.submitted_count} / ${row.quantity_total}` },
            { key: "paid", label: "Paid", render: (row) => money(row.budget_total) },
            { key: "launched", label: "Launched", render: (row) => dt(row.launched_at) },
          ]}
        />)}}
    </div>
  );
}
