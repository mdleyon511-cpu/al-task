import Link from "next/link";
import { notFound } from "next/navigation";
import { requireVerifiedUser } from "@/lib/auth/session";
import { AppealEvidenceForm, WithdrawAppealForm } from "@/components/trust/TrustForms";

export const metadata = { title: "Appeal details — AL Task" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date = (value: string | null) => value ? new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "—";
type Detail = {
  appeal: { id: string; type: string; status: string; reason: string; decisionReason: string | null; submittedAt: string; updatedAt: string; decidedAt: string | null; network: string | null };
  events: Array<{ id: string; type: string; message: string; from: string | null; to: string | null; createdAt: string }>;
  evidence: Array<{ id: string; path: string; name: string; mimeType: string; size: number; createdAt: string }>;
};
const active = (status: string) => ["submitted", "in_review", "waiting_for_user"].includes(status);

export default async function AppealDetailPage({ params }: { params: Promise<{ appealId: string }> }) {
  const { appealId } = await params;
  if (!UUID.test(appealId)) notFound();
  const { supabase } = await requireVerifiedUser("/account/appeals/" + appealId);
  const { data, error } = await supabase.rpc("my_account_appeal_detail", { p_appeal_id: appealId });
  if (error || !data || typeof data !== "object") notFound();
  const detail = data as Detail;
  if (!detail.appeal?.id) notFound();
  const appeal = detail.appeal;
  const open = active(appeal.status);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/account/appeals" className="text-sm font-semibold text-indigo-700 underline underline-offset-2">← Account Appeals</Link>
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-indigo-700">Appeal case</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
              {appeal.type === "network_verification" ? "Verification appeal" + (appeal.network ? " · " + appeal.network : "") : "Account restriction appeal"}
            </h1>
            <p className="mt-2 text-xs text-slate-500">Case ID: <code>{appeal.id}</code></p>
          </div>
          <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold capitalize text-amber-900 ring-1 ring-inset ring-amber-200">{appeal.status.replaceAll("_", " ")}</span>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div><dt className="text-xs text-slate-500">Submitted</dt><dd className="mt-1 text-sm text-slate-900">{date(appeal.submittedAt)}</dd></div>
          <div><dt className="text-xs text-slate-500">Last updated</dt><dd className="mt-1 text-sm text-slate-900">{date(appeal.updatedAt)}</dd></div>
        </dl>
        <div className="mt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Your explanation</p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{appeal.reason}</p>
        </div>
        {appeal.decisionReason ? (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reviewer decision</p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{appeal.decisionReason}</p>
          </div>
        ) : null}
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-950">Review timeline</h2>
        {detail.events?.length ? (
          <ol className="mt-4 space-y-4 border-l border-slate-200 pl-4">
            {detail.events.map(event => (
              <li key={event.id} className="relative">
                <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-indigo-600 bg-white" />
                <p className="text-sm font-medium text-slate-900">{event.message}</p>
                <p className="mt-1 text-xs text-slate-500">{date(event.createdAt)}</p>
              </li>
            ))}
          </ol>
        ) : <p className="mt-3 text-sm text-slate-600">No timeline events yet.</p>}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-950">Supporting evidence</h2>
        {detail.evidence?.length ? (
          <ul className="mt-3 divide-y divide-slate-100">
            {detail.evidence.map(e => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div><p className="text-sm font-medium text-slate-900">{e.name}</p><p className="text-xs text-slate-500">{Math.ceil(e.size / 1024)} KB · Added {date(e.createdAt)}</p></div>
                <a href={"/admin/evidence?bucket=appeal-evidence&path=" + encodeURIComponent(e.path)} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-indigo-700 underline">View image</a>
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-sm text-slate-600">No evidence images have been added.</p>}
      </section>

      {open ? <AppealEvidenceForm appealId={appealId} /> : null}
      {open ? <WithdrawAppealForm appealId={appealId} /> : null}
      {!open ? <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">This appeal is closed. Its history and decision remain available here.</p> : null}
    </div>
  );
}
