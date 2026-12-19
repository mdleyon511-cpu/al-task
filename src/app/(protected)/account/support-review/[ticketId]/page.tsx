import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireVerifiedUser } from "@/lib/auth/session";
import { RestrictedSupportReplyForm } from "@/components/trust/TrustForms";

export const metadata = { title: "Account Review Support — AL Task" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date = (value: string) => new Date(value).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
type TicketData = { ticket: { id: string; ticket_number: number; subject: string; description: string; status: string; panel_role: string; created_at: string; updated_at: string }; messages: Array<{id:string;sender:string;mine:boolean;body:string;created_at:string}>; events: Array<{event_type:string;actor_kind:string;old_value:string|null;new_value:string|null;created_at:string}> };

export default function RestrictedSupportReviewPage({ params }: { params: Promise<{ ticketId: string }> }) {
  return <Suspense fallback={<div className="mx-auto max-w-3xl space-y-4 p-4" aria-busy="true"><div className="h-8 w-48 animate-pulse rounded bg-slate-200" /><div className="h-56 animate-pulse rounded-2xl bg-slate-100" /></div>}><RestrictedSupportReviewContent params={params} /></Suspense>;
}

async function RestrictedSupportReviewContent({ params }: { params: Promise<{ ticketId: string }> }) {
  const { ticketId } = await params;
  if (!UUID.test(ticketId)) notFound();
  const { supabase } = await requireVerifiedUser("/account/support-review/" + ticketId);
  const { data, error } = await supabase.rpc("trust_support_review_ticket", { p_ticket_id: ticketId });
  if (error || !data || typeof data !== "object") notFound();
  const ticket = data as TicketData;
  if (!ticket.ticket?.id) notFound();
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/account/appeals" className="text-sm font-semibold text-indigo-700 underline">← Account Appeals</Link>
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Private Support review</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">{ticket.ticket.subject}</h1><p className="mt-1 text-xs text-slate-500">Ticket T-{ticket.ticket.ticket_number}</p></div><span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold capitalize text-amber-900">{ticket.ticket.status.replaceAll("_", " ")}</span></div>
        <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-800">{ticket.ticket.description}</p>
        <p className="mt-3 text-xs text-slate-500">Opened {date(ticket.ticket.created_at)} · Last updated {date(ticket.ticket.updated_at)}</p>
      </header>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-950">Conversation</h2>
        {ticket.messages?.length ? <ol className="mt-4 space-y-3">{ticket.messages.map((message) => <li key={message.id} className={"max-w-[92%] rounded-xl p-4 " + (message.mine ? "ml-auto bg-indigo-50" : "mr-auto bg-slate-50")}><p className="text-xs font-semibold text-slate-500">{message.mine ? "You" : "AL Task Support"} · {date(message.created_at)}</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{message.body}</p></li>)}</ol> : <p className="mt-3 text-sm text-slate-600">No replies yet. Support will respond here.</p>}
      </section>
      {ticket.ticket.status === "open" || ticket.ticket.status === "in_progress" || ticket.ticket.status === "waiting_for_user" ? <RestrictedSupportReplyForm ticketId={ticketId} /> : <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">This Support ticket is closed. Open Account Appeals to follow any related appeal.</p>}
    </div>
  );
}
