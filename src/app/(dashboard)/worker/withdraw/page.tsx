import { WithdrawForm, type MethodDto } from "@/components/phase06/WalletForms";
import { cardCls } from "@/components/phase06/ui";
import { enabledMethods, modeCtx, money, walletOf, dt } from "@/lib/phase06/pages";
import { WITHDRAWAL_STATUS_LABEL } from "@/lib/wallet/core/model";

export const metadata = { title: "Withdraw — AL Task" };

export default async function WithdrawPage() {
  const { db, userId } = await modeCtx("worker", "/worker/withdraw");
  const [w, methods, reqs] = await Promise.all([
    walletOf(db, userId), enabledMethods(db, "withdraw"),
    db.from("withdrawal_requests").select("id,request_code,amount_gross,net_amount,status,created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(20),
  ]);
  const rows = (reqs.data ?? []) as Array<Record<string, unknown>>;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header><h1 className="text-2xl font-bold tracking-tight">Withdraw</h1></header>
      <WithdrawForm methods={methods as unknown as MethodDto[]} requestId={crypto.randomUUID()} availableText={money(w?.available_balance ?? 0)} />
      <section className={cardCls}><h2 className="text-sm font-semibold">Your withdrawal requests</h2>
        {rows.length === 0 ? <p className="mt-2 text-sm text-slate-700">No withdrawal requests yet.</p> : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">{rows.map((r) => <li key={String(r.id)} className="flex flex-wrap justify-between gap-2 py-2"><span>{String(r.request_code)} · {money(r.amount_gross)} (you receive {money(r.net_amount)})</span><span className="font-medium">{WITHDRAWAL_STATUS_LABEL[String(r.status)] ?? "Unknown"} · {dt(r.created_at)}</span></li>)}</ul>)}
      </section>
    </div>
  );
}
