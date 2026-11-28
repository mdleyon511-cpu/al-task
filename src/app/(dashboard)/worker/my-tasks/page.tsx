import Link from "next/link";
import { Empty, cardCls } from "@/components/phase06/ui";
import { modeCtx, money, dt } from "@/lib/phase06/pages";
import { formatRate, statusLabel, toWorkerStats } from "@/lib/tasks/core/model";

export const metadata = { title: "My tasks — AL Task" };

export default async function MyTasksPage() {
  const { db, userId } = await modeCtx("worker", "/worker/my-tasks");
  const [stats, subs, active] = await Promise.all([
    db.rpc("get_my_worker_stats"),
    db.from("task_submissions").select("id,status,reward_amount,rejection_reason,submitted_at,campaign_id").eq("worker_id", userId).order("submitted_at", { ascending: false }).limit(50),
    db.from("task_reservations").select("id,campaign_id,expires_at").eq("worker_id", userId).eq("status", "active").gt("expires_at", new Date().toISOString()),
  ]);
  const s = toWorkerStats(Array.isArray(stats.data) ? stats.data[0] : stats.data);
  const rows = (subs.data ?? []) as Array<Record<string, unknown>>;
  const act = (active.data ?? []) as Array<Record<string, unknown>>;
  return (
    <div className="space-y-6">
      <header><h1 className="text-2xl font-bold tracking-tight">My tasks</h1></header>
      <section aria-label="Statistics" className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[["Submitted", s.totalSubmitted], ["Approved", s.approved], ["Rejected", s.rejected], ["Awaiting review", s.awaitingReview], ["Approval rate", formatRate(s.ratePercent)]].map(([k, v]) => (
          <div key={String(k)} className={cardCls}><p className="text-xs text-slate-600">{k}</p><p className="mt-1 text-xl font-bold text-slate-900">{String(v)}</p></div>))}
      </section>
      <p className="text-xs text-slate-600">Approval rate = approved ÷ total submitted. Shown as — until you submit your first task.</p>
      {act.length ? <section className={cardCls}><h2 className="text-sm font-semibold">In progress</h2><ul className="mt-2 space-y-1 text-sm">{act.map((a) => <li key={String(a.id)}><Link className="text-indigo-700 underline" href={`/worker/tasks/${String(a.campaign_id)}`}>Continue task</Link> — reserved until {dt(a.expires_at)}</li>)}</ul></section> : null}
      {subs.error ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Your submissions could not be loaded.</p>
        : rows.length === 0 ? <Empty>You have not submitted any task yet.</Empty> : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full text-left text-sm"><caption className="sr-only">Your submitted tasks</caption>
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr><th scope="col" className="px-3 py-2">Submitted</th><th scope="col" className="px-3 py-2">Status</th><th scope="col" className="px-3 py-2">Reward</th><th scope="col" className="px-3 py-2">Note</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={String(r.id)} className="border-t border-slate-100">
                <td className="px-3 py-2">{dt(r.submitted_at)}</td>
                <td className="px-3 py-2 font-medium">{statusLabel(r.status === "paid" ? "approved" : String(r.status))}</td>
                <td className="px-3 py-2">{r.status === "paid" ? money(r.reward_amount) : "—"}</td>
                <td className="px-3 py-2 text-slate-700">{r.status === "rejected" ? String(r.rejection_reason ?? "Rejected") : ""}</td>
              </tr>))}</tbody></table>
        </div>)}
    </div>
  );
}
