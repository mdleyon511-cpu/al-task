import { AddFundsForm, type MethodDto } from "@/components/phase06/WalletForms";
import { cardCls } from "@/components/phase06/ui";
import { dt, enabledMethods, modeCtx, money, walletOf } from "@/lib/phase06/pages";
import { DEPOSIT_STATUS_LABEL } from "@/lib/wallet/core/model";

export const metadata = { title: "Add funds — AL Task" };

export default async function AddFundsPage() {
  const { db, userId } = await modeCtx("advertiser", "/advertiser/add-funds");
  const [w, methods, deps] = await Promise.all([
    walletOf(db, userId), enabledMethods(db, "deposit"),
    db.from("deposit_requests").select("id,request_code,amount_usd,status,created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(20),
  ]);
  const rows = (deps.data ?? []) as Array<Record<string, unknown>>;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header><h1 className="text-2xl font-bold tracking-tight">Add funds</h1><p className="mt-1 text-sm text-slate-600">Balance: <strong>{money(w?.available_balance ?? 0)}</strong>. Deposits of $5 to $500, paid in crypto and credited after an Admin checks the transaction.</p></header>
      <AddFundsForm methods={methods as unknown as MethodDto[]} />
      <section className={cardCls}><h2 className="text-sm font-semibold">Your deposit requests</h2>
        {rows.length === 0 ? <p className="mt-2 text-sm text-slate-700">No deposit requests yet.</p> : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">{rows.map((r) => <li key={String(r.id)} className="flex flex-wrap justify-between gap-2 py-2"><span>{String(r.request_code)} · ${String(r.amount_usd)}</span><span className="font-medium">{DEPOSIT_STATUS_LABEL[String(r.status)] ?? "Unknown"} · {dt(r.created_at)}</span></li>)}</ul>)}
      </section>
    </div>
  );
}
