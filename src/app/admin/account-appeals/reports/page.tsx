import { Suspense } from "react";
import Link from "next/link";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { requireAdmin } from "@/lib/admin/server";

export const metadata = { title: "Account Reports — AL Task", robots: { index: false, follow: false } };
type SearchParams=Record<string,string|string[]|undefined>;
type Report={report_id:string;status:string;category:string;reporter_name:string|null;target_name:string|null;details:string;created_at:string;assigned_reviewer_id:string|null;reviewer_name:string|null};
const one=(v:string|string[]|undefined)=>Array.isArray(v)?(v[0]??""):(v??"");
const date=(v:string)=>new Date(v).toLocaleString("en",{dateStyle:"medium",timeStyle:"short"});

export default function AccountReportsAdminPage({searchParams}:{searchParams:Promise<SearchParams>}) {
 return <Suspense fallback={<div className="mx-auto max-w-6xl space-y-4 p-6" aria-busy="true"><div className="h-8 w-56 animate-pulse rounded bg-slate-200"/><div className="h-56 animate-pulse rounded-2xl bg-slate-100"/></div>}><Content searchParams={searchParams}/></Suspense>;
}
async function Content({searchParams}:{searchParams:Promise<SearchParams>}) {
 const {supabase,permissions,email}=await requireAdmin("account-appeals","/admin/account-appeals/reports");
 const sp=await searchParams;
 const status=["open","in_review","dismissed","action_taken"].includes(one(sp.status))?one(sp.status):null;
 const category=["impersonation","spam","fraud","harassment","other"].includes(one(sp.category))?one(sp.category):null;
 const search=one(sp.q).trim().slice(0,60)||null;
 const mine=one(sp.mine)==="1";
 const {data,error}=await supabase.rpc("trust_admin_list_reports",{p_status:status,p_category:category,p_search:search,p_assigned_to_me:mine,p_limit:50,p_offset:0});
 const rows=!error&&Array.isArray(data)?data as Report[]:[];
 return (
  <AdminShell permissions={permissions} current="account-appeals" email={email}>
   <Link href="/admin/account-appeals" className="text-sm font-semibold text-indigo-700 underline">← Appeal queue</Link>
   <header className="mt-3"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Trust & safety</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Confidential account reports</h1><p className="mt-1 max-w-2xl text-sm text-slate-600">Review the details, reporter context and available evidence. Report volume is context only and never triggers an account restriction.</p></header>
   <form method="get" className="mt-5 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
    <div><label htmlFor="report-status" className="block text-xs font-medium text-slate-700">Status</label><select id="report-status" name="status" defaultValue={status??""} className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">All statuses</option>{["open","in_review","dismissed","action_taken"].map(s=><option key={s} value={s}>{s.replaceAll("_"," ")}</option>)}</select></div>
    <div><label htmlFor="report-category" className="block text-xs font-medium text-slate-700">Category</label><select id="report-category" name="category" defaultValue={category??""} className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">All categories</option>{["impersonation","spam","fraud","harassment","other"].map(s=><option key={s} value={s}>{s}</option>)}</select></div>
    <div className="min-w-48 flex-1"><label htmlFor="report-search" className="block text-xs font-medium text-slate-700">Search reporter or target</label><input id="report-search" name="q" defaultValue={search??""} maxLength={60} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"/></div>
    <label className="flex items-center gap-2 pb-2 text-sm text-slate-700"><input type="checkbox" name="mine" value="1" defaultChecked={mine} className="h-4 w-4"/>Assigned to me</label>
    <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Filter</button>
    <Link href="/admin/account-appeals/reports" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Reset</Link>
   </form>
   {error?<p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">Reports could not be loaded. Check Trust Reports View permission.</p>:null}
   {rows.length===0?<div className={cardCls+" mt-5"}><p className="font-semibold text-slate-900">No reports in this view</p><p className="mt-1 text-sm text-slate-600">No matching reports have been submitted.</p></div>:(
    <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm"><table className="min-w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>{["Submitted","Reporter","Target","Category","Details","Status","Reviewer",""].map(x=><th key={x} scope="col" className="px-3 py-3">{x}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.report_id} className="border-t border-slate-100 align-top hover:bg-slate-50/70"><td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">{date(r.created_at)}</td><td className="px-3 py-3 text-slate-800">{r.reporter_name||"User"}</td><td className="px-3 py-3 font-semibold text-slate-900">{r.target_name||"Account"}</td><td className="px-3 py-3 capitalize text-slate-700">{r.category}</td><td className="max-w-sm px-3 py-3"><p className="line-clamp-3 text-xs leading-5 text-slate-600">{r.details}</p></td><td className="px-3 py-3"><span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold capitalize text-amber-900">{r.status.replaceAll("_"," ")}</span></td><td className="px-3 py-3 text-slate-700">{r.reviewer_name||"Unassigned"}</td><td className="px-3 py-3"><Link className="whitespace-nowrap font-semibold text-indigo-700 underline" href={"/admin/account-appeals/reports/"+r.report_id}>Review</Link></td></tr>)}</tbody></table></div>
   )}
   <p className="mt-4 text-xs leading-5 text-slate-500">The reporter’s identity is not disclosed to the reported account. Internal notes are private. Report outcomes and patterns do not change account status automatically.</p>
  </AdminShell>
 );
}
