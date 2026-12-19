import { requireVerifiedUser } from "@/lib/auth/session";
import { AccountReportForm } from "@/components/trust/ReportForms";

export const metadata = { title: "Report an Account — AL Task" };
type Report = {
  id: string; category: string; status: string; details: string;
  created_at: string; reported_username: string; resolution_note: string | null;
};
const date = (value: string) => new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
const label = (value: string) => value.replaceAll("_", " ");

export default async function AccountReportPage() {
  const { supabase } = await requireVerifiedUser("/account/report");
  const { data, error } = await supabase.rpc("my_account_reports_list", { p_limit: 20, p_offset: 0 });
  const reports = !error && data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)
    ? (data as { items: Report[] }).items : [];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">AL Task · Community safety</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-950">Report an Account</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
          Tell the AL Task team about a specific account concern. Reports are confidential and reviewed by a person.
        </p>
      </header>

      <AccountReportForm />

      <section className="space-y-3">
        <div>
          <h2 className="text-xl font-bold text-slate-950">Your report history</h2>
          <p className="mt-1 text-sm text-slate-600">Only you and authorised trust reviewers can see the reports you submitted.</p>
        </div>
        {error ? (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">Your report history could not be loaded.</p>
        ) : reports.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">You have not submitted an account report.</div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {reports.map((report, index) => (
              <article key={report.id} className={"p-4 " + (index ? "border-t border-slate-100" : "")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">@{report.reported_username}</p>
                    <p className="mt-1 text-xs text-slate-500">{label(report.category)} · Submitted {date(report.created_at)}</p>
                  </div>
                  <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">{label(report.status)}</span>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{report.details}</p>
                {report.resolution_note ? (
                  <div className="mt-3 rounded-lg bg-slate-50 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Review outcome</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{report.resolution_note}</p>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>
      <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-5 text-slate-600">
        A report or number of reports never automatically bans or restricts an account. If a concern is confirmed, any account restriction is handled through a separate evidence-based human review.
      </p>
    </div>
  );
}
