import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireVerifiedUser } from "@/lib/auth/session";
import { AppealEvidenceForm, WithdrawAppealForm } from "@/components/trust/TrustForms";

export const metadata = { title: "Appeal details — AL Task" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date = (value: string | null) => value ? new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "—";
type AppealDetail = {
  appeal: { id: string; appeal_type: string; subject: string; message: string; status: string; decision_public_reason: string | null; created_at: string; updated_at: string; decided_at: string | null };
  verification: { request_id: string; review_note: string | null; network_name: string; account_username: string | null; account_url: string | null; status: string } | null;
  restriction: { id: string; restriction_level: string; public_reason: string; expires_at: string | null; lifted_at: string | null } | null;
  evidence: Array<{ id: string; object_path: string; original_name: string; mime_type: string; size_bytes: number; created_at: string }>;
  events: Array<{ id?: string; event_type: string; from_status: string | null; to_status: string | null; message: string; actor_kind: string; created_at: string }>;
};
const open = (status: string) => status === "pending" || status === "in_review";

export default function AppealDetailPage({ params }: { params: Promise<{ appealId: string }> }) {
  return <Suspense fallback={<div className="mx-auto max-w-3xl space-y-4 p-4" aria-busy="true"><div className="h-8 w-48 animate-pulse rounded bg-slate-200" /><div className="h-48 animate-pulse rounded-2xl bg-slate-100" /></div>}><AppealDetailContent params={params} /></Suspense>;
}

async function AppealDetailContent({ params }: { params: Promise<{ appealId: string }> }) {
  const { appealId } = await params;
  if (!UUID.test(appealId)) notFound();
  const { supabase } = await requireVerifiedUser("/account/appeals/" + appealId);
  const { data, error } = await supabase.rpc("trust_my_appeal", { p_appeal_id: appealId });
  if (error || !data || typeof data !== "object") notFound();
  const detail = data as AppealDetail;
  if (!detail.appeal?.id) notFound();
  const appeal = detail.appeal;
  const canUpdate = open(appeal.status);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/account/appeals" className="text-sm font-semibold text-indigo-700 underline underline-offset-2">← Account Appeals</Link>
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-indigo-700">Appeal case</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">{appeal.subject}</h1><p className="mt-2 text-xs text-slate-500">Case ID: <code>{appeal.id}</code></p></div>
          <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold capitalize text-amber-900">{appeal.status.replaceAll("_", " ")}</span>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div><dt className="text-xs text-slate-500">Case type</dt><dd className="mt-1 text-sm text-slate-900">{appeal.appeal_type === "verification" ? "Network verification" : "Account restriction"}</dd></div>
          <div><dt className="text-xs text-slate-500">Submitted</dt><dd className="mt-1 text-sm text-slate-900">{date(appeal.created_at)}</dd></div>
          <div><dt className="text-xs text-slate-500">Last updated</dt><dd className="mt-1 text-sm text-slate-900">{date(appeal.updated_at)}</dd></div>
          <div><dt className="text-xs text-slate-500">Decision date</dt><dd className="mt-1 text-sm text-slate-900">{date(appeal.decided_at)}</dd></div>
        </dl>
        {detail.verification ? <div className="mt-4 rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Verification being appealed</p><p className="mt-1 text-sm font-medium text-slate-900">{detail.verification.network_name} · {detail.verification.account_username || detail.verification.account_url || "Account"}</p>{detail.verification.review_note ? <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">Original reason: {detail.verification.review_note}</p> : null}</div> : null}
        {detail.restriction ? <div className="mt-4 rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Restriction being appealed</p><p className="mt-1 text-sm font-medium capitalize text-slate-900">{detail.restriction.restriction_level}</p><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{detail.restriction.public_reason}</p></div> : null}
        <div className="mt-4 border-t border-slate-100 pt-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Your explanation</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{appeal.message}</p></div>
        {appeal.decision_public_reason ? <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reviewer decision</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{appeal.decision_public_reason}</p></div> : null}
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-950">Review timeline</h2>
        {detail.events?.length ? (
          <ol className="mt-4 space-y-4 border-l border-slate-200 pl-4">
            {detail.events.map((event, index) => <li key={event.id ?? event.event_type + "-" + event.created_at + "-" + index} className="relative"><span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-indigo-600 bg-white" /><p className="text-sm font-medium text-slate-900">{event.message}</p><p className="mt-1 text-xs text-slate-500">{date(event.created_at)}</p></li>)}
          </ol>
        ) : <p className="mt-3 text-sm text-slate-600">No timeline events yet.</p>}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-950">Supporting evidence</h2>
        {detail.evidence?.length ? (
          <ul className="mt-3 divide-y divide-slate-100">
            {detail.evidence.map((e) => <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><p className="text-sm font-medium text-slate-900">{e.original_name}</p><p className="text-xs text-slate-500">{Math.ceil(e.size_bytes / 1024)} KB · Added {date(e.created_at)}</p></div><a href={"/admin/evidence?bucket=account-appeals&path=" + encodeURIComponent(e.object_path)} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-indigo-700 underline">View image</a></li>)}
          </ul>
        ) : <p className="mt-2 text-sm text-slate-600">No evidence images have been added.</p>}
      </section>

      {canUpdate ? <AppealEvidenceForm appealId={appealId} /> : <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">This appeal is closed. Its status, timeline and decision remain available here.</p>}
      {appeal.status === "pending" ? <WithdrawAppealForm appealId={appealId} /> : null}
    </div>
  );
}
