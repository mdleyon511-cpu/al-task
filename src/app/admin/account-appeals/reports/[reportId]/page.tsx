import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/phase06/AdminView";
import { TrustAdminForm } from "@/components/trust/TrustForms";
import { requireAdmin } from "@/lib/admin/server";

export const metadata={title:"Review account report — AL Task",robots:{index:false,follow:false}};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date=(v:string|null|undefined)=>v?new Date(v).toLocaleString("en",{dateStyle:"medium",timeStyle:"short"}):"—";
type Detail={
 report:{id:string;category:string;details:string;status:string;target_username_snapshot:string;created_at:string;assigned_reviewer_id:string|null;resolution_note:string|null;reporter_id:string;target_user_id:string};
 reporter:{id:string;username:string|null;account_status:string;created_at:string};
 target:{id:string;username:string|null;account_status:string;country:string|null;created_at:string};
 events:Array<{event_type:string;from_status:string|null;to_status:string|null;visibility:string;message:string;created_at:string}>;
 notes:Array<{id:string;body:string;created_at:string;author:string|null}>;
};
type Reviewer={user_id:string;username:string|null;roles:string[]};

export default function AccountReportDetailAdminPage({params}:{params:Promise<{reportId:string}>}) {
 return <Suspense fallback={<div className="mx-auto max-w-5xl space-y-4 p-6" aria-busy="true"><div className="h-8 w-56 animate-pulse rounded bg-slate-200"/><div className="h-48 animate-pulse rounded-2xl bg-slate-100"/></div>}><Content params={params}/></Suspense>;
}
async function Content({params}:{params:Promise<{reportId:string}>}) {
 const {reportId}=await params;
 if(!UUID.test(reportId)) notFound();
 const {supabase,permissions,email}=await requireAdmin("account-appeals","/admin/account-appeals/reports/"+reportId);
 if(!permissions.has("trust_reports.view")) notFound();
 const {data,error}=await supabase.rpc("trust_admin_get_report",{p_report_id:reportId});
 if(error||!data||typeof data!=="object") notFound();
 const d=data as Detail;
 if(!d.report?.id||!d.target||!d.reporter) notFound();
 const canReview=permissions.has("trust_reports.review");
 const reviewersResult=canReview?await supabase.rpc("trust_admin_reviewers"):{data:[],error:null};
 const reviewers=Array.isArray(reviewersResult.data)?reviewersResult.data as Reviewer[]:[];
 const user=await supabase.auth.getUser();
 const assignedElsewhere=!!d.report.assigned_reviewer_id&&d.report.assigned_reviewer_id!==user.data.user?.id;
 const open=d.report.status==="open"||d.report.status==="in_review";
 return (
  <AdminShell permissions={permissions} current="account-appeals" email={email}>
   <Link href="/admin/account-appeals/reports" className="text-sm font-semibold text-indigo-700 underline">← Account reports</Link>
   <header className="mt-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Confidential report</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">{d.target.username||d.report.target_username_snapshot}</h1><p className="mt-1 text-xs text-slate-500">Report {d.report.id}</p></div><span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold capitalize text-amber-900">{d.report.status.replaceAll("_"," ")}</span></div>
    <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
     <div><dt className="text-xs text-slate-500">Reporter</dt><dd className="mt-1 font-medium text-slate-900">{d.reporter.username||"User"}</dd></div>
     <div><dt className="text-xs text-slate-500">Reporter account status</dt><dd className="mt-1 text-sm capitalize text-slate-800">{d.reporter.account_status}</dd></div>
     <div><dt className="text-xs text-slate-500">Target account status</dt><dd className="mt-1 text-sm capitalize text-slate-800">{d.target.account_status}</dd></div>
     <div><dt className="text-xs text-slate-500">Country</dt><dd className="mt-1 text-sm text-slate-800">{d.target.country||"—"}</dd></div>
     <div><dt className="text-xs text-slate-500">Category</dt><dd className="mt-1 text-sm capitalize text-slate-800">{d.report.category.replaceAll("_"," ")}</dd></div>
     <div><dt className="text-xs text-slate-500">Submitted</dt><dd className="mt-1 text-sm text-slate-800">{date(d.report.created_at)}</dd></div>
    </dl>
    <div className="mt-4 border-t border-slate-100 pt-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Report details</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{d.report.details}</p></div>
    {d.report.resolution_note?<div className="mt-4 rounded-lg bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Resolution note</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{d.report.resolution_note}</p></div>:null}
    <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">The target user is not shown who submitted the report. Reports, their volume and patterns never automatically change account status.</p>
   </header>
   <div className="mt-5 grid gap-4 lg:grid-cols-2">
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-950">Internal reviewer notes</h2><p className="mt-1 text-xs text-slate-500">Only authorised trust reviewers can see these notes.</p>{d.notes?.length?<ul className="mt-3 space-y-3">{d.notes.map(n=><li key={n.id} className="rounded-lg bg-amber-50 p-3"><p className="whitespace-pre-wrap text-sm text-slate-800">{n.body}</p><p className="mt-1 text-xs text-slate-500">{n.author||"Reviewer"} · {date(n.created_at)}</p></li>)}</ul>:<p className="mt-2 text-sm text-slate-600">No internal notes yet.</p>}</section>
    <section className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-950">Audit timeline</h2>{d.events?.length?<ol className="mt-3 space-y-3">{d.events.map((e,i)=><li key={i} className="border-l-2 border-indigo-200 pl-3"><p className="text-sm text-slate-800">{e.message}</p><p className="mt-1 text-xs text-slate-500">{e.visibility==="internal"?"Internal · ":""}{date(e.created_at)}</p></li>)}</ol>:<p className="mt-2 text-sm text-slate-600">No events yet.</p>}</section>
   </div>
   {open?<section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-950">Review controls</h2>{canReview?<div className="mt-4 grid gap-3 md:grid-cols-2"><TrustAdminForm kind="assign-report" reportId={reportId} reviewers={reviewers} currentReviewerId={d.report.assigned_reviewer_id}/>{assignedElsewhere?<p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">This report is assigned to another reviewer. Reassign it to yourself before adding notes or resolving the case.</p>:<><TrustAdminForm kind="note-report" reportId={reportId}/><TrustAdminForm kind="resolve-report" reportId={reportId}/></>}</div>:<p className="mt-2 text-sm text-slate-600">Your role can view this report but cannot resolve or assign it.</p>}</section>:<section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5"><p className="font-semibold text-slate-900">This report is closed</p><p className="mt-1 text-sm text-slate-600">The outcome remains in the audit history.</p></section>}
  </AdminShell>
 );
}
