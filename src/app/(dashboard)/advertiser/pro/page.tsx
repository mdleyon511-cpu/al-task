import { ProRequestForm } from "@/components/phase06/AdvertiserForms";
import { cardCls } from "@/components/phase06/ui";
import { dt, modeCtx, money } from "@/lib/phase06/pages";

export const metadata = { title: "Pro campaigns — AL Task" };

export default async function ProPage() {
  const { db, userId } = await modeCtx("advertiser", "/advertiser/pro");
  const { data } = await db.from("pro_campaign_requests").select("id,category,title,quantity,status,total_price,created_at").eq("advertiser_id", userId).order("created_at", { ascending: false }).limit(30);
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header><h1 className="text-2xl font-bold tracking-tight">Pro campaigns</h1><p className="mt-1 text-sm text-slate-600">Accounts with a real history. Each request is reviewed by an Admin before it starts.</p></header>
      <ProRequestForm requestId={crypto.randomUUID()} />
      <section className={cardCls}><h2 className="text-sm font-semibold">Your requests</h2>
        {rows.length === 0 ? <p className="mt-2 text-sm text-slate-700">No Pro requests yet.</p> : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">{rows.map((r) => <li key={String(r.id)} className="flex flex-wrap justify-between gap-2 py-2"><span>{String(r.title)} · {String(r.category)} · {String(r.quantity)} accounts · {money(r.total_price)}</span><span className="font-medium">{String(r.status)} · {dt(r.created_at)}</span></li>)}</ul>)}
      </section>
    </div>
  );
}
