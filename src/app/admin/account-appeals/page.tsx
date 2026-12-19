import { Suspense } from "react";
import Link from "next/link";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { requireAdmin } from "@/lib/admin/server";

export const metadata = { title: "Account Appeals & Trust — AL Task", robots: { index: false, follow: false } };
type SearchParams = Record<string, string | string[] | undefined>;
type Item = {
  appeal_id: string; appeal_type: string; status: string; subject: string; username: string | null;
  account_status: string; target_label: string | null; created_at: string;
  assigned_reviewer_id: string | null; reviewer_name: string | null;
};
const date = (value: string) => new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
const one = (v: string | string[] | undefined) => Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
const badge = (s: string) => s === "approved" ? "bg-emerald-50 text-emerald-800" : s === "rejected" || s === "withdrawn" ? "bg-slate-100 text-slate-600" : "bg-amber-50 text-amber-900";

export default function AccountAppealsAdminPage({searchParams}:{searchParams:Promise<SearchParams>}) {
  return <Suspense fallback={<div className="mx-auto max-w-6xl space-y-4 p-6" aria-busy="true"><div className="h-8 w-64 animate-pulse rounded bg-slate-200"/><div className="h-64 animate-pulse rounded-2xl bg-slate-100"/></div>}><AccountAppealsContent searchParams={searchParams}/></Suspense>;
}

async function AccountAppealsContent({searchParams}:{searchParams:Promise<SearchParams>}) {
  const {supabase,permissions,email}=await requireAdmin("account-appeals","/admin/account-appeals");
  const sp=await searchParams;
  const status=["pending","in_review","approved","rejected","withdrawn"].includes(one(sp.status)) ? one(sp.status) : null;
  const type=["verification","restriction"].includes(one(sp.type)) ? one(sp.type) : null;
  const search=one(sp.q).trim().slice(0,60) || null;
  const assigned=one(sp.mine)==="1";
  const {data,error}=await supabase.rpc("trust_admin_list_appeals",{
    p_status:status,p_type:type,p_search:search,p_assigned_to_me:assigned,p_limit:50,p_offset:0
  });
  const items=!error && Array.isArray(data) ? data as Item[] : [];
  const pending=items.filter(x=>x.status==="pending" || x.status==="in_review").length;
  return (
    <AdminShell permissions={permissions} current="account-appeals" email={email}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Trust & safety</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Account Appeals & Trust</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">Review each case individually. A report or report count never changes account status automatically.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700">{items.length} recent cases</span>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">{pending} open</span>
        </div>
      </header>
      <nav aria-label="Trust management" className="mt-5 flex flex-wrap gap-2">
        <Link href="/admin/account-appeals" className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white">Appeals</Link>
        {permissions.has("trust_reports.view") ? <Link href="/admin/account-appeals/reports" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">Account reports</Link> : null}
        {permissions.has("trust_accounts.restrict") ? <Link href="/admin/account-appeals/restrictions" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">Restrictions</Link> : null}
      </nav>
      <form method="get" className="mt-5 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div>
          <label htmlFor="trust-status" className="block text-xs font-medium text-slate-700">Status</label>
          <select id="trust-status" name="status" defaultValue={status ?? ""} className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="">All statuses</option>{["pending","in_review","approved","rejected","withdrawn"].map(s=><option key={s} value={s}>{s.replaceAll("_"," ")}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="trust-type" className="block text-xs font-medium text-slate-700">Appeal type</label>
          <select id="trust-type" name="type" defaultValue={type ?? ""} className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"><option value="">All types</option><option value="verification">Verification</option><option value="restriction">Restriction</option></select>
        </div>
        <div className="min-w-52 flex-1">
          <label htmlFor="trust-search" className="block text-xs font-medium text-slate-700">Search by user or subject</label>
          <input id="trust-search" name="q" maxLength={60} defaultValue={search ?? ""} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"/>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm text-slate-700"><input type="checkbox" name="mine" value="1" defaultChecked={assigned} className="h-4 w-4"/>Assigned to me</label>
        <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">Filter</button>
        <Link href="/admin/account-appeals" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Reset</Link>
      </form>
      {error ? <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">The appeal queue could not be loaded. Please check Trust Appeals View permission.</p> : null}
      {items.length===0 ? <div className={cardCls+" mt-5"}><p className="font-semibold text-slate-900">No appeals in this view</p><p className="mt-1 text-sm text-slate-600">New user appeals will appear here when submitted.</p></div> : (
        <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>{["Submitted","User","Appeal","Target","Account","Status","Reviewer",""].map(h=><th key={h} scope="col" className="px-3 py-3">{h}</th>)}</tr></thead>
            <tbody>{items.map(item=>(
              <tr key={item.appeal_id} className="border-t border-slate-100 align-top hover:bg-slate-50/70">
                <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">{date(item.created_at)}</td>
                <td className="px-3 py-3 font-medium text-slate-900">{item.username || "User"}</td>
                <td className="px-3 py-3"><p className="font-medium text-slate-900">{item.subject}</p><p className="mt-1 text-xs text-slate-500 capitalize">{item.appeal_type.replaceAll("_"," ")}</p></td>
                <td className="px-3 py-3 text-slate-700">{item.target_label || "—"}</td>
                <td className="px-3 py-3 text-xs capitalize text-slate-700">{item.account_status}</td>
                <td className="px-3 py-3"><span className={"rounded-full px-2.5 py-1 text-xs font-semibold capitalize "+badge(item.status)}>{item.status.replaceAll("_"," ")}</span></td>
                <td className="px-3 py-3 text-slate-700">{item.reviewer_name || "Unassigned"}</td>
                <td className="px-3 py-3"><Link href={"/admin/account-appeals/"+item.appeal_id} className="whitespace-nowrap font-semibold text-indigo-700 underline">Open case</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs leading-5 text-slate-500">The list is capped at 50 cases on this screen. Decisions, assignments and notes are checked by the database and included in the audit history.</p>
    </AdminShell>
  );
}
