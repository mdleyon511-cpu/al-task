import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { TrustAdminForm } from "@/components/trust/TrustForms";
import { requireAdmin } from "@/lib/admin/server";

export const metadata = { title: "Review account appeal — AL Task", robots: { index: false, follow: false } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "—";
type Reviewer = { user_id: string; username: string | null; roles: string[] };
type Detail = {
 appeal: { id:string; user_id:string; appeal_type:string; subject:string; message:string; status:string; assigned_reviewer_id:string|null; decision_public_reason:string|null; created_at:string; updated_at:string; decided_at:string|null };
 user: {id:string;username:string|null;account_status:string;country:string|null;created_at:string};
 verification: null | {request_id:string;status:string;review_note:string|null;reviewed_at:string|null;account_id:string;account_username:string|null;account_url:string|null;network_name:string;normalized_identifier:string};
 restriction: null | {id:string;restriction_level:string;public_reason:string;internal_reason:string|null;is_permanent:boolean;is_emergency:boolean;emergency_basis:string|null;created_at:string;expires_at:string|null;lifted_at:string|null;lift_reason:string|null};
 evidence: Array<{id:string;object_path:string;original_name:string;mime_type:string;size_bytes:number;created_at:string}>;
 events: Array<{event_type:string;from_status:string|null;to_status:string|null;message:string;visibility:string;created_at:string}>;
 notes: Array<{id:string;body:string;created_at:string;author:string|null}>;
};

export default function AdminAccountAppealDetailPage({params}:{params:Promise<{appealId:string}>}) {
 return <Suspense fallback={<div className="mx-auto max-w-5xl space-y-4 p-6" aria-busy="true"><div className="h-8 w-56 animate-pulse rounded bg-slate-200"/><div className="h-48 animate-pulse rounded-2xl bg-slate-100"/></div>}><Content params={params}/></Suspense>;
}
async function Content({params}:{params:Promise<{appealId:string}>}) {
 const {appealId}=await params;
 if(!UUID.test(appealId)) notFound();
 const {supabase,permissions,email}=await requireAdmin("account-appeals","/admin/account-appeals/"+appealId);
 const {data,error}=await supabase.rpc("trust_admin_get_appeal",{p_appeal_id:appealId});
 if(error || !data || typeof data!=="object") notFound();
 const detail=data as Detail;
 if(!detail.appeal?.id || !detail.user) notFound();
 const review=permissions.has("trust_appeals.review");
 const restrict=permissions.has("trust_accounts.restrict");
 const reviewersResult=review ? await supabase.rpc("trust_admin_reviewers") : {data:[],error:null};
 const reviewers=Array.isArray(reviewersResult.data) ? reviewersResult.data as Reviewer[] : [];
 const current=await supabase.auth.getUser();
 const assignedElsewhere=!!detail.appeal.assigned_reviewer_id && detail.appeal.assigned_reviewer_id!==current.data.user?.id;
 const open=detail.appeal.status==="pending" || detail.appeal.status==="in_review";
 return (
  <AdminShell permissions={permissions} current="account-appeals" email={email}>
   <Link href="/admin/account-appeals" className="text-sm font-semibold text-indigo-700 underline">← Appeal queue</Link>
   <header className={cardCls+" mt-3"}>
    <div className="flex flex-wrap items-start justify-between gap-3">
     <div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Human review case</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">{detail.appeal.subject}</h1><p className="mt-1 text-xs text-slate-500">Case {detail.appeal.id}</p></div>
     <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold capitalize text-amber-900">{detail.appeal.status.replaceAll("_"," ")}</span>
    </div>
    <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
     <div><dt className="text-xs text-slate-500">User</dt><dd className="mt-1 font-semibold text-slate-900">{detail.user.username||"User"}</dd></div>
     <div><dt className="text-xs text-slate-500">Account status</dt><dd className="mt-1 text-sm capitalize text-slate-900">{detail.user.account_status}</dd></div>
     <div><dt className="text-xs text-slate-500">Country</dt><dd className="mt-1 text-sm text-slate-900">{detail.user.country||"—"}</dd></div>
     <div><dt className="text-xs text-slate-500">User since</dt><dd className="mt-1 text-sm text-slate-900">{date(detail.user.created_at)}</dd></div>
     <div><dt className="text-xs text-slate-500">Submitted</dt><dd className="mt-1 text-sm text-slate-900">{date(detail.appeal.created_at)}</dd></div>
     <div><dt className="text-xs text-slate-500">Assigned reviewer</dt><dd className="mt-1 text-sm text-slate-900">{reviewers.find(r=>r.user_id===detail.appeal.assigned_reviewer_id)?.username || (detail.appeal.assigned_reviewer_id ? "Assigned reviewer" : "Unassigned")}</dd></div>
    </dl>
    <div className="mt-4 border-t border-slate-100 pt-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">User’s appeal statement</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{detail.appeal.message}</p></div>
    {detail.verification ? <div className="mt-4 rounded-xl bg-slate-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Original verification result</p><p className="mt-1 text-sm font-medium text-slate-900">{detail.verification.network_name} · {detail.verification.account_username||detail.verification.account_url||"Account"}</p><p className="mt-1 text-xs capitalize text-slate-600">Status: {detail.verification.status}</p>{detail.verification.review_note?<p className="mt-2 whitespace-pre-wrap text-sm text-slate-800">Rejection reason: {detail.verification.review_note}</p>:null}</div>:null}
    {detail.restriction ? <div className="mt-4 rounded-xl bg-slate-50 p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Restriction being appealed</p><p className="mt-1 text-sm font-semibold capitalize text-slate-900">{detail.restriction.restriction_level} · {detail.restriction.is_permanent?"Permanent exception":detail.restriction.expires_at?"Until "+date(detail.restriction.expires_at):"Temporary"}</p><p className="mt-2 whitespace-pre-wrap text-sm text-slate-800">{detail.restriction.public_reason}</p>{restrict && detail.restriction.internal_reason?<p className="mt-2 whitespace-pre-wrap text-xs text-slate-500">Internal reason: {detail.restriction.internal_reason}</p>:null}</div>:null}
    {detail.appeal.decision_public_reason?<div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Final decision reason</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{detail.appeal.decision_public_reason}</p></div>:null}
   </header>

   <div className="mt-5 grid gap-4 lg:grid-cols-2">
    <section className={cardCls}>
     <h2 className="font-semibold text-slate-950">Submitted evidence</h2>
     {detail.evidence?.length?<ul className="mt-3 space-y-3">{detail.evidence.map(e=><li key={e.id} className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{e.original_name}</p><p className="text-xs text-slate-500">{Math.ceil(e.size_bytes/1024)} KB · {date(e.created_at)}</p></div><a target="_blank" rel="noopener noreferrer" href={"/admin/evidence?bucket=account-appeals&path="+encodeURIComponent(e.object_path)} className="text-sm font-semibold text-indigo-700 underline">View</a></li>)}</ul>:<p className="mt-2 text-sm text-slate-600">No evidence submitted yet.</p>}
    </section>
    <section className={cardCls}>
     <h2 className="font-semibold text-slate-950">Internal reviewer notes</h2><p className="mt-1 text-xs text-slate-500">Private notes are never shown to the account owner.</p>
     {detail.notes?.length?<ul className="mt-3 space-y-3">{detail.notes.map(note=><li key={note.id} className="rounded-lg bg-amber-50 p-3"><p className="whitespace-pre-wrap text-sm text-slate-800">{note.body}</p><p className="mt-1 text-xs text-slate-500">{note.author||"Reviewer"} · {date(note.created_at)}</p></li>)}</ul>:<p className="mt-2 text-sm text-slate-600">No internal notes yet.</p>}
    </section>
   </div>
   <section className={cardCls+" mt-5"}>
    <h2 className="font-semibold text-slate-950">Audit timeline</h2>
    {detail.events?.length?<ol className="mt-4 space-y-4 border-l border-slate-200 pl-4">{detail.events.map((event,index)=><li key={index} className="relative"><span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-indigo-600 bg-white"/><p className="text-sm text-slate-800">{event.message}</p><p className="mt-1 text-xs text-slate-500">{event.visibility==="internal"?"Internal · ":""}{date(event.created_at)}</p></li>)}</ol>:<p className="mt-2 text-sm text-slate-600">No audit events.</p>}
   </section>
   {open ? <section className={cardCls+" mt-5 space-y-4"}>
    <div><h2 className="font-semibold text-slate-950">Review controls</h2><p className="mt-1 text-sm text-slate-600">The database checks reviewer permission, assignment, case status and decision before saving. Verification approval reopens a fresh manual verification; it does not verify the social account automatically.</p></div>
    {review?<><TrustAdminForm kind="assign-appeal" appealId={appealId} reviewers={reviewers} currentReviewerId={detail.appeal.assigned_reviewer_id}/>{assignedElsewhere?<p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">This case is assigned to another reviewer. Reassign it to yourself before adding notes or making a decision.</p>:<><TrustAdminForm kind="note-appeal" appealId={appealId}/><div className="grid gap-3 md:grid-cols-2"><TrustAdminForm kind="decide-appeal" appealId={appealId}/></div></>}</>:<p className="text-sm text-slate-600">Your role can view this appeal but cannot make review decisions.</p>}
   </section>:<section className={cardCls+" mt-5"}><p className="font-semibold text-slate-900">This appeal is closed</p><p className="mt-1 text-sm text-slate-600">The final decision and audit history are preserved.</p></section>}
  </AdminShell>
 );
}
