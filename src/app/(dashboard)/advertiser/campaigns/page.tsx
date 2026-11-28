import Link from "next/link";
import { Empty } from "@/components/phase06/ui";
import { dt, modeCtx, money } from "@/lib/phase06/pages";
import { campaignStatusLabel } from "@/lib/campaigns/core/model";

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
        <Link href="/advertiser/campaigns/new" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">New campaign</Link>
      </header>
      {error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Your campaigns could not be loaded.</p>
        : rows.length === 0 ? <Empty>You have not launched a campaign yet.</Empty> : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full text-left text-sm"><caption className="sr-only">Your campaigns</caption>
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>{["Campaign", "Service", "Status", "Progress", "Paid", "Launched"].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => {
              const svc = Array.isArray(r.services) ? r.services[0] : r.services; const net = svc ? (Array.isArray(svc.networks) ? svc.networks[0] : svc.networks) : null;
              return (<tr key={r.id} className="border-t border-slate-100">
                <td className="px-3 py-2"><Link className="font-medium text-indigo-700 underline" href={`/advertiser/campaigns/${r.id}`}>{r.campaign_code}</Link></td>
                <td className="px-3 py-2">{r.campaign_type === "pro" ? "Pro campaign" : `${net?.name ?? ""} ${svc?.service_name ?? ""}`}</td>
                <td className="px-3 py-2">{campaignStatusLabel(r.status)}</td>
                <td className="px-3 py-2">{r.submitted_count} / {r.quantity_total}</td>
                <td className="px-3 py-2">{money(r.budget_total)}</td>
                <td className="px-3 py-2">{dt(r.launched_at)}</td></tr>);
            })}</tbody></table></div>)}
    </div>
  );
}
