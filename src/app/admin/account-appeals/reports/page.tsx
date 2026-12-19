import Link from "next/link";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { requireAdmin } from "@/lib/admin/server";

export const metadata = { title: "Account Reports — AL Task", robots: { index: false, follow: false } };
type Report = {
  id: string; category: string; status: string; details: string; created_at: string;
  reporter_username: string; reported_username: string; reviewer: string | null; resolution_note: string | null;
  target_reports_30d: number; distinct_reporters_30d: number; reports_by_reporter_30d: number;
};
const date = (value: string) => new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });

export default async function AccountReportsAdminPage() {
  const { supabase, permissions, email } = await requireAdmin("account-appeals", "/admin/account-appeals/reports");
  const { data, error } = await supabase.rpc("admin_account_reports_list", {
    p_status: null, p_search: null, p_limit: 50, p_offset: 0
  });
  const reports = !error && data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)
    ? (data as { items: Report[] }).items : [];
  return (
    <AdminShell permissions={permissions} current="account-appeals" email={email}>
      <Link href="/admin/account-appeals" className="text-sm font-semibold text-indigo-700 underline">← Appeal queue</Link>
      <header className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Trust & safety</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Account Reports</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">Confidential reports are reviewed individually. A report outcome does not automatically restrict an account.</p>
        </div>
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">{reports.length} recent reports</span>
      </header>
      {error ? <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">Reports could not be loaded. Check Trust View permission and the database migration.</p> : null}
      {reports.length === 0 ? (
        <div className={cardCls + " mt-5"}><p className="font-semibold text-slate-900">No account reports</p><p className="mt-1 text-sm text-slate-600">New confidential reports will appear here.</p></div>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>{["Submitted","Reporter","Reported account","Category","30-day context","Status","Reviewer",""].map(label=><th key={label} scope="col" className="px-3 py-3">{label}</th>)}</tr>
            </thead>
            <tbody>{reports.map(report=>(
              <tr key={report.id} className="border-t border-slate-100 align-top hover:bg-slate-50/70">
                <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">{date(report.created_at)}</td>
                <td className="px-3 py-3 text-slate-800">@{report.reporter_username}</td>
                <td className="px-3 py-3 font-semibold text-slate-900">@{report.reported_username}</td>
                <td className="px-3 py-3 capitalize text-slate-700">{report.category.replaceAll("_"," ")}</td>
                <td className="min-w-44 px-3 py-3 text-xs leading-5 text-slate-600"><span className="block">Reports about account: <strong>{report.target_reports_30d}</strong></span><span className="block">Distinct reporters: <strong>{report.distinct_reporters_30d}</strong></span><span className="block">Reports by reporter: <strong>{report.reports_by_reporter_30d}</strong></span></td>
                <td className="px-3 py-3"><span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">{report.status.replaceAll("_"," ")}</span></td>
                <td className="px-3 py-3 text-slate-700">{report.reviewer || "Unassigned"}</td>
                <td className="px-3 py-3"><Link href={"/admin/account-appeals/reports/" + report.id} className="whitespace-nowrap font-semibold text-indigo-700 underline">Review</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs text-slate-500">30-day counts are review context only. They never trigger automatic account restrictions or bans. Reports are private to the reporting user and authorised reviewers.</p>
    </AdminShell>
  );
}
