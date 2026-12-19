import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { TrustAdminActionForm, type TrustReviewer } from "@/components/trust/TrustForms";
import { requireAdmin } from "@/lib/admin/server";

export const metadata = { title: "Review account appeal — AL Task", robots: { index: false, follow: false } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date = (value: string | null) => value ? new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "—";

type Appeal = {
  id: string; user_id: string; appeal_type: string; status: string; reason: string;
  decision_reason: string | null; assigned_to: string | null; username: string | null;
  accountStatus: string; userCreatedAt: string; network: string | null;
  accountIdentifier: string | null; verificationReviewReason: string | null;
  submitted_at: string; decided_at: string | null;
};
type Evidence = { id: string; path: string; name: string; mimeType: string; size: number; created_at: string };
type Event = { id: string; event_type: string; message: string; visibility: string; created_at: string };
type Note = { id: string; body: string; author: string; createdAt: string };

export default async function AdminAccountAppealDetailPage({ params }: { params: Promise<{ appealId: string }> }) {
  const { appealId } = await params;
  if (!UUID.test(appealId)) notFound();
  const { supabase, permissions, email } = await requireAdmin("account-appeals", "/admin/account-appeals/" + appealId);
  const { data, error } = await supabase.rpc("admin_account_appeal_get", { p_appeal_id: appealId });
  if (error || !data || typeof data !== "object") notFound();

  const payload = data as { appeal: Appeal; events: Event[]; notes: Note[]; evidence: Evidence[] };
  const appeal = payload.appeal;
  if (!appeal?.id) notFound();
  const reviewersResult = permissions.has("trust.assign")
    ? await supabase.rpc("admin_account_appeal_reviewers")
    : { data: [], error: null };
  const reviewers = Array.isArray(reviewersResult.data) ? reviewersResult.data as TrustReviewer[] : [];
  const open = ["submitted", "in_review", "waiting_for_user"].includes(appeal.status);
  const assignedElsewhere = !!appeal.assigned_to && appeal.assigned_to !== (await supabase.auth.getUser()).data.user?.id;
  const canReview = permissions.has("trust.review");
  const canRecord = permissions.has("verification.review");
  const canDecide = appeal.appeal_type === "network_verification"
    ? canReview && canRecord
    : canReview && permissions.has("trust.restrict");

  return (
    <AdminShell permissions={permissions} current="account-appeals" email={email}>
      <Link href="/admin/account-appeals" className="text-sm font-semibold text-indigo-700 underline">← Appeal queue</Link>

      <header className={cardCls + " mt-3"}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Human review case</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
              {appeal.appeal_type === "network_verification" ? "Verification appeal · " + (appeal.network || "Network") : "Account restriction appeal"}
            </h1>
            <p className="mt-1 text-xs text-slate-500">Case {appeal.id}</p>
          </div>
          <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900">{appeal.status.replaceAll("_", " ")}</span>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-xs text-slate-500">User</dt><dd className="mt-1 text-sm font-semibold text-slate-900">{appeal.username || "User"}</dd></div>
          <div><dt className="text-xs text-slate-500">Current account status</dt><dd className="mt-1 text-sm capitalize text-slate-900">{appeal.accountStatus}</dd></div>
          <div><dt className="text-xs text-slate-500">User joined</dt><dd className="mt-1 text-sm text-slate-900">{date(appeal.userCreatedAt)}</dd></div>
          <div><dt className="text-xs text-slate-500">Submitted</dt><dd className="mt-1 text-sm text-slate-900">{date(appeal.submitted_at)}</dd></div>
          {appeal.accountIdentifier ? (
            <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Linked account</dt><dd className="mt-1 break-all text-sm text-slate-900">{appeal.accountIdentifier}</dd></div>
          ) : null}
        </dl>
        <div className="mt-4 border-t border-slate-100 pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">User’s appeal statement</p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{appeal.reason}</p>
        </div>
        {appeal.verificationReviewReason ? (
          <div className="mt-4 rounded-xl bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Original verification rejection reason</p>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{appeal.verificationReviewReason}</p>
          </div>
        ) : null}
      </header>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <section className={cardCls}>
          <h2 className="font-semibold text-slate-950">Submitted evidence</h2>
          {payload.evidence?.length ? (
            <ul className="mt-3 space-y-3">
              {payload.evidence.map(e => (
                <li key={e.id} className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
                  <div className="min-w-0"><p className="truncate text-sm font-medium">{e.name}</p><p className="text-xs text-slate-500">{Math.ceil(e.size / 1024)} KB · {date(e.created_at)}</p></div>
                  <a target="_blank" rel="noopener noreferrer" href={"/admin/evidence?bucket=appeal-evidence&path=" + encodeURIComponent(e.path)} className="text-sm font-semibold text-indigo-700 underline">View</a>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-slate-600">No evidence submitted.</p>}
        </section>
        <section className={cardCls}>
          <h2 className="font-semibold text-slate-950">Internal reviewer notes</h2>
          <p className="mt-1 text-xs text-slate-500">These notes are never shown to the account owner.</p>
          {payload.notes?.length ? (
            <ul className="mt-3 space-y-3">
              {payload.notes.map(note => (
                <li key={note.id} className="rounded-lg bg-amber-50 p-3">
                  <p className="whitespace-pre-wrap text-sm text-slate-800">{note.body}</p>
                  <p className="mt-1 text-xs text-slate-500">{note.author} · {date(note.createdAt)}</p>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-slate-600">No internal notes yet.</p>}
        </section>
      </div>

      <section className={cardCls + " mt-5"}>
        <h2 className="font-semibold text-slate-950">Audit timeline</h2>
        {payload.events?.length ? (
          <ol className="mt-4 space-y-4 border-l border-slate-200 pl-4">
            {payload.events.map(event => (
              <li key={event.id} className="relative">
                <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-indigo-600 bg-white" />
                <p className="text-sm text-slate-800">{event.message}</p>
                <p className="mt-1 text-xs text-slate-500">{event.visibility === "admin" ? "Internal · " : ""}{date(event.created_at)}</p>
              </li>
            ))}
          </ol>
        ) : <p className="mt-2 text-sm text-slate-600">No audit events.</p>}
      </section>

      {open ? (
        <section className={cardCls + " mt-5 space-y-4"}>
          <div>
            <h2 className="font-semibold text-slate-950">Review controls</h2>
            <p className="mt-1 text-sm text-slate-600">Assignment, notes and decisions are checked again by the database. An account restriction decision requires the separate trust.restrict permission.</p>
          </div>
          {assignedElsewhere ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">This case is assigned to another reviewer. Ask an authorised coordinator to reassign it before making changes.</p>
          ) : (
            <>
              {permissions.has("trust.assign") ? <TrustAdminActionForm kind="assign" appealId={appealId} reviewers={reviewers} /> : null}
              {canReview ? <TrustAdminActionForm kind="status" appealId={appealId} /> : null}
              {canReview ? <TrustAdminActionForm kind="note" appealId={appealId} /> : null}
              {appeal.appeal_type === "network_verification" && canRecord ? <TrustAdminActionForm kind="verification_evidence" appealId={appealId} /> : null}
              {canDecide ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <TrustAdminActionForm kind="decide" appealId={appealId} decision="approved" />
                  <TrustAdminActionForm kind="decide" appealId={appealId} decision="rejected" />
                </div>
              ) : (
                <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Your current role can view or assist with this appeal but cannot make this final decision.</p>
              )}
            </>
          )}
        </section>
      ) : (
        <section className={cardCls + " mt-5"}>
          <p className="font-semibold text-slate-900">This appeal is closed</p>
          <p className="mt-1 text-sm text-slate-600">The final decision is preserved in the audit history.</p>
          <p className="mt-2 text-sm text-slate-800">{appeal.decision_reason || "—"}</p>
        </section>
      )}
    </AdminShell>
  );
}
