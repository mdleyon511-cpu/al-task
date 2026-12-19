import { Suspense } from "react";
import Link from "next/link";
import { AdminShell } from "@/components/phase06/AdminView";
import { TrustAdminForm } from "@/components/trust/TrustForms";
import { requireAdmin } from "@/lib/admin/server";

export const metadata={title:"Account Restrictions — AL Task",robots:{index:false,follow:false}};
type SearchParams=Record<string,string|string[]|undefined>;
type Row={restriction_id:string;user_id:string;username:string|null;restriction_level:string;public_reason:string;internal_reason:string;is_permanent:boolean;is_emergency:boolean;created_at:string;expires_at:string|null;lifted_at:string|null};
const one=(v:string|string[]|undefined)=>Array.isArray(v)?(v[0]??""):(v??"");
const date=(v:string|null)=>v?new Date(v).toLocaleString("en",{dateStyle:"medium",timeStyle:"short"}):"—";

export default function RestrictionsPage({searchParams}:{searchParams:Promise<SearchParams>}) {
 return <Suspense fallback={<div className="mx-auto max-w-6xl space-y-4 p-6" aria-busy="true"><div className="h-8 w-64 animate-pulse rounded bg-slate-200"/><div className="h-56 animate-pulse rounded-2xl bg-slate-100"/></div>}><Content searchParams={searchParams}/></Suspense>;
}
async function Content({searchParams}:{searchParams:Promise<SearchParams>}) {
 const {supabase,permissions,email}=await requireAdmin("account-appeals","/admin/account-appeals/restrictions");
 const sp=await searchParams;
 const status=["active","lifted"].includes(one(sp.status))?one(sp.status):"active";
 const q=one(sp.q).trim().slice(0,60)||null;
 const canRestrict=permissions.has("trust_accounts.restrict");
 const result=canRestrict?await supabase.rpc("trust_admin_list_restrictions",{p_status:status,p_search:q,p_limit:50,p_offset:0}):{data:[],error:null};
 const rows=!result.error&&Array.isArray(result.data)?result.data as Row[]:[];
 const permissionList=[...permissions];
 return <AdminShell permissions={permissions} current="account-appeals" email={email}>
  <Link href="/admin/account-appeals" className="text-sm font-semibold text-indigo-700 underline">← Appeal queue</Link>
  <header className="mt-3"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Trust & safety</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Account Restrictions</h1><p className="mt-1 max-w-2xl text-sm text-slate-600">Apply, review and lift temporary restrictions. Every action requires an authorised human reviewer and an audit reason.</p></header>
  {!canRestrict?<p role="alert" className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Your role can review appeals and reports but cannot manage restrictions.</p>:<div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(18rem,.9fr)]">
   <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-semibold text-slate-950">Apply a restriction</h2><p className="mt-1 text-sm text-slate-600">Review case evidence first. Report count alone is never sufficient grounds.</p><div className="mt-4"><TrustAdminForm kind="restrict-account" permissions={permissionList}/></div></section>
   <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-semibold text-amber-950">Restriction standards</h2><ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-amber-950"><li>Temporary restrictions must be 1–90 days.</li><li>Only a documented urgent legal or safety exception can be permanent.</li><li>Permanent restrictions also require the stronger Super Admin permission.</li><li>Protected Super Admin accounts cannot be restricted here.</li><li>Each lift records who acted and why.</li></ul></section>
  </div>}
  <form method="get" className="mt-5 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4"><div><label htmlFor="restriction-status" className="block text-xs font-medium text-slate-700">Status</label><select id="restriction-status" name="status" defaultValue={status} className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="active">Active restrictions</option><option value="lifted">Lifted restrictions</option></select></div><div className="min-w-44 flex-1"><label htmlFor="restriction-search" className="block text-xs font-medium text-slate-700">Search username</label><input id="restriction-search" name="q" defaultValue={q??""} maxLength={60} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"/></div><button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Filter</button></form>
  {result.error?<p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">Restriction history could not be loaded.</p>:null}
  {rows.length===0?<div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">{canRestrict?"No restrictions in this view.":"No restriction access."}</div>:<div className="mt-5 space-y-3">{rows.map(r=><article key={r.restriction_id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-950">{r.username||"User"}</h3><p className="mt-1 text-xs text-slate-500">{r.restriction_level} · Started {date(r.created_at)}</p></div><span className={"rounded-full px-2.5 py-1 text-xs font-semibold "+(r.lifted_at?"bg-slate-100 text-slate-700":"bg-amber-50 text-amber-900")}>{r.lifted_at?"Lifted":"Active"}</span></div><p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-800">{r.public_reason}</p><p className="mt-2 text-xs text-slate-500">{r.is_permanent?"Permanent emergency exception": "Expires "+date(r.expires_at)}{r.is_emergency?" · Urgent exception":""}</p>{r.internal_reason?<p className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Internal: {r.internal_reason}</p>:null}{!r.lifted_at? <div className="mt-4 border-t border-slate-100 pt-4"><TrustAdminForm kind="lift-restriction" restrictionId={r.restriction_id}/></div>:r.lift_reason?<p className="mt-3 text-xs text-slate-500">Lift reason: {r.lift_reason}</p>:null}</article>)}</div>}
 </AdminShell>;
}
