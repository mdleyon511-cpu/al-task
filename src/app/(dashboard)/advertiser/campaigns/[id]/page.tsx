import Link from "next/link";
import { notFound } from "next/navigation";
import { CancelCampaignForm } from "@/components/phase06/AdvertiserForms";
import { cardCls } from "@/components/phase06/ui";
import { dt, modeCtx, money } from "@/lib/phase06/pages";
import { isUuid } from "@/lib/common/core/flow";
import { campaignStatusLabel } from "@/lib/campaigns/core/model";

export const metadata = { title: "Campaign — AL Task" };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { db, userId } = await modeCtx("advertiser", `/advertiser/campaigns/${id}`);
  const { data: c } = await db.from("campaigns").select("id,campaign_code,status,campaign_type,target_url,quantity_total,budget_total,launched_at,instructions_snapshot").eq("id", id).eq("advertiser_id", userId).maybeSingle();
  if (!c) notFound();
  const st = await db.rpc("get_my_campaign_stats", { p_campaign_id: id });
  const s = (Array.isArray(st.data) ? st.data[0] : st.data) as Record<string, unknown> | null;
  const n = (k: string) => (s ? String(s[k] ?? 0) : "—");
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/advertiser/campaigns" className="text-sm font-semibold text-indigo-700 underline">← Campaigns</Link>
      <header><h1 className="text-2xl font-bold tracking-tight">{c.campaign_code}</h1><p className="mt-1 text-sm text-slate-600">{campaignStatusLabel(c.status)} · launched {dt(c.launched_at)}</p></header>
      <section aria-label="Progress" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Quantity", n("quantity_total")], ["Submitted", n("submitted_count")], ["Approved", n("approved_count")], ["Rejected", n("rejected_count")], ["Awaiting review", n("awaiting_review_count")], ["In progress", n("in_progress_count")], ["Slots left", n("remaining_slots")], ["Reports", n("distinct_reports")]].map(([k, v]) => (
          <div key={k} className={cardCls}><p className="text-xs text-slate-600">{k}</p><p className="mt-1 text-xl font-bold">{v}</p></div>))}
      </section>
      <section className={cardCls}>
        <dl className="grid grid-cols-2 gap-1 text-sm"><dt className="text-slate-600">Total paid</dt><dd className="text-right font-semibold">{money(c.budget_total)}</dd>
          {s && s.worker_pool_total !== null && s.worker_pool_total !== undefined ? <><dt className="text-slate-600">Worker reward pool</dt><dd className="text-right">{money(s.worker_pool_total)}</dd><dt className="text-slate-600">AL Task revenue</dt><dd className="text-right">{money(s.platform_revenue_total)}</dd></> : null}</dl>
        <p className="mt-3 break-all text-sm"><span className="text-slate-600">Link: </span>{c.target_url}</p>
        <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{c.instructions_snapshot}</p>
      </section>
      {c.status === "removed_multiple_reports" ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">This campaign was removed after repeated worker reports. Our team will review it.</p> : null}
      {c.status === "active" ? <CancelCampaignForm campaignId={id} /> : null}
    </div>
  );
}
