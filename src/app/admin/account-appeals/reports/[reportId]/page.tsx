import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { AccountReportAdminForm, type ReportReviewer } from "@/components/trust/ReportForms";
import { requireAdmin } from "@/lib/admin/server";

export const metadata = { title: "Review account report — AL Task", robots: { index: false, follow: false } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date = (value: string) => new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
type Report = {
  id: string; category: string; details: string; status: string; created_at: string;
  reporter_username: string; reported_username: string; reviewer: string | null;
  assigned_to: string | null; resolution_note: string | null; target_reports_30d: number; distinct_reporters_30d: number; reports_by_reporter_30d: number;
};

export default async function AccountReportDetailAdminPage({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  if (!UUID.test(reportId)) notFound();
  const { supabase, permissions, email } = await requireAdmin("account-appeals", "/admin/account-appeals/reports/" + reportId);
  const { data, error } = await supabase.rpc("admin_account_reports_list", {
    p_status: null, p_search: reportId, p_limit: 1, p_offset: 0
  });
  const items = !error && data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)
    ? (data as { items: Report[] }).items : [];
  const report = items.find(item => item.id === reportId);
  if (error || !report) notFound();
  const reviewersResult = permissions.has("trust.assign")
    ? await supabase.rpc("admin_account_appeal_reviewers")
    : { data: [], error: null };
  const reviewers = Array.isArray(reviewersResult.data) ? reviewersResult.data as ReportReviewer[] : [];
  const currentUser = await supabase.auth.getUser();
  const assignedElsewhere = !!report.assigned_to && report.assigned_to !== currentUser.data.user?.id;
  const closed = report.status === "actioned" || report.status === "dismissed";

  return (
    <AdminShell permissions={permissions} current="account-appeals" email={email}>
      <Link href="/admin/account-appeals/reports" className="text-sm font-semibold text-indigo-700 underline">← Account reports</Link>
      <header className={cardCls + " mt-3"}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Confidential report</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">@{report.reported_username}</h1>
            <p className="mt-1 text-xs text-slate-500">Report ID: <code>{report.id}</code></p>
          </div>
          <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900">{report.status.replaceAll("_", " ")}</span>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div><dt className="text-xs text-slate-500">Submitted by</dt><dd className="mt-1 text-sm font-semibold text-slate-900">@{report.reporter_username}</dd></div>
          <div><dt className="text-xs text-slate-500">Submitted</dt><dd className="mt-1 text-sm text-slate-900">{date(report.created_at)}</dd></div>
          <div><dt className="text-xs text-slate-500">Category</dt><dd className="mt-1 text-sm capitalize text-slate-900">{report.category.replaceAll("_", " ")}</dd></div>
          <div><dt className="text-xs text-slate-500">Assigned reviewer</dt><dd className="mt-1 text-sm text-slate-900">{report.reviewer || "Unassigned"}</dd></div>
          <div><dt className="text-xs text-slate-500">Reports about account (30 days)</dt><dd className="mt-1 text-sm font-semibold text-slate-900">{report.target_reports_30d}</dd></div>
          <div><dt className="text-xs text-slate-500">Distinct reporters (30 days)</dt><dd className="mt-1 text-sm font-semibold text-slate-900">{report.distinct_reporters_30d}</dd></div>
          <div><dt className="text-xs text-slate-500">Reports by this reporter (30 days)</dt><dd className="mt-1 text-sm font-semibold text-slate-900">{report.reports_by_reporter_30d}</dd></div>
        </dl>
        <div className="mt-4 border-t border-slate-100 pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Report details</p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{report.details}</p>
        </div>
        <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
          The reported user is not shown who submitted this report. Counts are human-review context only; neither report totals nor patterns automatically alter account status.
        </p>
        {report.resolution_note ? (
          <div className="mt-3 rounded-lg border border-slate-200 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Resolution note</p>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{report.resolution_note}</p>
          </div>
        ) : null}
      </header>

      {closed ? (
        <section className={cardCls + " mt-5"}>
          <p className="font-semibold text-slate-900">This report is closed</p>
          <p className="mt-1 text-sm text-slate-600">The review outcome is preserved in the audit history.</p>
        </section>
      ) : assignedElsewhere ? (
        <p className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          This report is assigned to another reviewer. Ask an authorised coordinator to reassign it before making changes.
        </p>
      ) : (
        <section className={cardCls + " mt-5 space-y-4"}>
          <h2 className="font-semibold text-slate-950">Review controls</h2>
          <AccountReportAdminForm reportId={reportId} reviewers={reviewers} showAssign={permissions.has("trust.assign")} showReview={permissions.has("trust.review")} />
          {!permissions.has("trust.review") ? <p className="text-sm text-slate-600">Your current role can view this report but cannot change its review outcome.</p> : null}
        </section>
      )}
    </AdminShell>
  );
}
