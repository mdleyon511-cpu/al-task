import Link from "next/link";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { requireAdmin } from "@/lib/admin/server";

export const metadata = { title: "Account Appeals & Trust — AL Task", robots: { index: false, follow: false } };
type Item = {
  id: string; appeal_type: string; status: string; submitted_at: string;
  username: string | null; network: string | null; account_status: string;
  evidence_count: number; reviewer: string | null; reason: string;
};
const date = (value: string) => new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });

export default async function AccountAppealsAdminPage() {
  const { supabase, permissions, email } = await requireAdmin("account-appeals", "/admin/account-appeals");
  const { data, error } = await supabase.rpc("admin_account_appeals_list", {
    p_status: null, p_type: null, p_search: null, p_limit: 50, p_offset: 0
  });
  const items = !error && data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)
    ? (data as { items: Item[] }).items : [];
  const pending = items.filter(item => ["submitted", "in_review", "waiting_for_user"].includes(item.status)).length;

  return (
    <AdminShell permissions={permissions} current="account-appeals" email={email}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Trust & safety</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Account Appeals & Trust</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">Review cases individually. Reports and their volume never change an account status automatically.</p>
        </div>
        <div className="flex gap-2 text-xs">
          <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700">{items.length} recent cases</span>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 font-semibold text-amber-900">{pending} open</span>
          <Link href="/admin/account-appeals/reports" className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-700">Review account reports</Link>
        </div>
      </header>

      {error ? (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          The appeal queue could not be loaded. Check the Trust View permission or database migration.
        </p>
      ) : null}

      {items.length === 0 ? (
        <div className={cardCls + " mt-5"}>
          <p className="font-semibold text-slate-900">No appeals waiting</p>
          <p className="mt-1 text-sm text-slate-600">New user appeals will appear here when submitted.</p>
        </div>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>{["Submitted", "User", "Case", "Status", "Account", "Evidence", "Reviewer", ""].map(label => <th key={label} scope="col" className="px-3 py-3">{label}</th>)}</tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id} className="border-t border-slate-100 align-top transition-colors hover:bg-slate-50/70">
                  <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">{date(item.submitted_at)}</td>
                  <td className="px-3 py-3 font-medium text-slate-900">{item.username || "User"}</td>
                  <td className="px-3 py-3">
                    <p className="font-medium text-slate-900">{item.appeal_type === "network_verification" ? "Verification · " + (item.network || "Network") : "Account restriction"}</p>
                    <p className="mt-1 max-w-xs truncate text-xs text-slate-500">{item.reason}</p>
                  </td>
                  <td className="px-3 py-3"><span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">{item.status.replaceAll("_", " ")}</span></td>
                  <td className="px-3 py-3 text-xs capitalize text-slate-700">{item.account_status}</td>
                  <td className="px-3 py-3 tabular-nums text-slate-700">{item.evidence_count}</td>
                  <td className="px-3 py-3 text-slate-700">{item.reviewer || "Unassigned"}</td>
                  <td className="px-3 py-3"><Link href={"/admin/account-appeals/" + item.id} className="whitespace-nowrap font-semibold text-indigo-700 underline underline-offset-2">Open case</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs leading-5 text-slate-500">
        The queue is capped at 50 recent cases on this screen. Every case decision is checked by the database and stored in the audit history.
      </p>
    </AdminShell>
  );
}
