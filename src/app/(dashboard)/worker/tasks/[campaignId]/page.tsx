import Link from "next/link";
import { notFound } from "next/navigation";
import { CancelTaskForm, ReportTaskForm, StartTaskForm, SubmitProofForm } from "@/components/phase06/TaskPanels";
import { cardCls } from "@/components/phase06/ui";
import { modeCtx, money, dt } from "@/lib/phase06/pages";
import { isUuid } from "@/lib/common/core/flow";

export const metadata = { title: "Task — AL Task" };

export default async function TaskDetailPage({ params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  if (!isUuid(campaignId)) notFound();
  const { db } = await modeCtx("worker", `/worker/tasks/${campaignId}`);
  const { data, error } = await db.rpc("get_task_details", { p_campaign_id: campaignId });
  if (error || !data) {
    return (
      <div className={cardCls}><h1 className="text-lg font-bold">Task not available</h1>
        <p className="mt-2 text-sm text-slate-700">This task is no longer available. It may be full, finished or removed.</p>
        <Link href="/worker/tasks" className="mt-3 inline-block text-sm font-semibold text-indigo-700 underline">Back to tasks</Link></div>
    );
  }
  const t = data as Record<string, unknown>;
  const inProgress = t.state === "in_progress";
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link href="/worker/tasks" className="text-sm font-semibold text-indigo-700 underline">← All tasks</Link>
      <section className={cardCls}>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-600">{String(t.network_name ?? "")}</p>
        <h1 className="mt-0.5 text-xl font-bold text-slate-900">{String(t.service_name ?? "")}</h1>
        <p className="mt-2 text-sm text-slate-700">Reward: <strong>{money(t.reward_per_task)}</strong>{!inProgress ? <> · {Number(t.remaining_slots)} slots left</> : null}</p>
        <h2 className="mt-4 text-sm font-semibold text-slate-900">Instructions</h2>
        <p className="mt-1 whitespace-pre-line text-sm text-slate-800">{String(t.instructions ?? "")}</p>
      </section>
      {inProgress ? (
        <>
          <section className={cardCls}>
            <h2 className="text-sm font-semibold text-slate-900">Link</h2>
            <a href={String(t.target_url)} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 block break-all text-sm text-indigo-700 underline">{String(t.target_url)}</a>
            <p className="mt-2 text-xs text-slate-600">Reserved until {dt(t.expires_at)}. After that the slot returns to the pool.</p>
          </section>
          <section className={cardCls}><h2 className="mb-3 text-sm font-semibold text-slate-900">Submit proof</h2><SubmitProofForm reservationId={String(t.reservation_id)} /></section>
          <section className={cardCls}><CancelTaskForm reservationId={String(t.reservation_id)} /></section>
        </>
      ) : <section className={cardCls}><StartTaskForm campaignId={campaignId} /></section>}
      <section className={cardCls}><h2 className="mb-3 text-sm font-semibold text-slate-900">Something wrong with this task?</h2><ReportTaskForm campaignId={campaignId} /></section>
    </div>
  );
}
