const STATUS_LABELS: Record<string, string> = { open: "Open", in_progress: "In Progress", waiting_user: "Waiting for User", resolved: "Resolved", closed: "Closed" };
const PRIORITY_LABELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
const statusOptions = (list: readonly string[]) => list.map((v) => ({ value: v, label: STATUS_LABELS[v] ?? v }));
const priorityOptions = Object.entries(PRIORITY_LABELS).map(([value, label]) => ({ value, label }));
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { requireAdmin } from "@/lib/admin/server";
import { modeCtx, type Loose } from "@/lib/phase06/pages";
import { ADMIN_VIEWS, LIMITS, OWNER_VIEWS, categoryLabel, isStatus, modeLabel, parseListQuery, ticketNumber, type Mode } from "@/lib/support/core/model";
import { adminTargets, canAdminReply, canOwnerClose, canOwnerReply, canReopen } from "@/lib/support/core/transitions";
import { AdminControl, CloseTicketForm, CreateTicketForm, ReplyForm } from "./SupportForms";
import { AdminList, Conversation, Files, History, OwnerHeader, OwnerList, PriorityBadge, StatusBadge, type Row } from "./SupportViews";

type Sp = Record<string, string | string[] | undefined>;
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const arr = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);

const baseOf = (m: Mode) => `/${m}/support`;
export const supportMetadata = { title: "Support — AL Task" };

export async function SupportListPage({ mode, searchParams }: { mode: Mode; searchParams: Promise<Sp> }) {
  const { db } = await modeCtx(mode, baseOf(mode));
  const q = parseListQuery(await searchParams, OWNER_VIEWS, "open");
  const r = await (db as Loose).rpc("support_my_tickets", { p_view: q.view, p_category: q.category, p_status: q.status, p_search: q.q, p_limit: LIMITS.pageSize, p_offset: (q.page - 1) * LIMITS.pageSize });
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">Support</h1><p className="text-sm text-slate-700">Your tickets as {modeLabel(mode)}. Tickets are private to you and AL Task support.</p></div>
        <Link href={`${baseOf(mode)}/new`} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">New ticket</Link>
      </header>
      <OwnerList base={baseOf(mode)} q={q} data={r.error ? null : obj(r.data)} />
    </div>
  );
}

export async function SupportNewPage({ mode }: { mode: Mode }) {
  await modeCtx(mode, `${baseOf(mode)}/new`);
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header><h1 className="text-2xl font-bold tracking-tight">Create a support ticket</h1><p className="text-sm text-slate-700">Tell us what happened. Never include your password or private keys.</p></header>
      <CreateTicketForm mode={mode} formKey={crypto.randomUUID()} base={baseOf(mode)} />
    </div>
  );
}

export async function SupportDetailPage({ mode, id }: { mode: Mode; id: string }) {
  const { db } = await modeCtx(mode, `${baseOf(mode)}/${id}`);
  const r = await (db as Loose).rpc("support_my_ticket", { p_ticket_id: id });
  if (r.error) notFound();
  const d = obj(r.data); const t = obj(d.ticket);
  const status = isStatus(t.status) ? t.status : "open";
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <p><Link className="text-sm font-semibold text-indigo-700 underline" href={baseOf(mode)}>← All tickets</Link></p>
      <OwnerHeader t={t} />
      <Files ticketId={id} items={arr(d.attachments)} />
      <Conversation ticketId={id} messages={arr(d.messages)} />
      {status === "waiting_for_user" ? <p role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">Support is waiting for your answer. Replying moves the ticket back to In Progress.</p> : null}
      {canOwnerReply(status) ? <ReplyForm key={String(arr(d.messages).length)} ticketId={id} formKey={crypto.randomUUID()} />
        : <p role="note" className={`${cardCls} text-sm text-slate-800`}>{status === "resolved" ? "This ticket is resolved. You can close it, or create a new ticket if the problem comes back." : "This ticket is closed. Create a new ticket if you need more help."}</p>}
      {canOwnerClose(status) ? <CloseTicketForm ticketId={id} /> : null}
      <History events={arr(d.events)} />
    </div>
  );
}

// ---------------------------------------------------------------- Admin
const ADMIN_BASE = "/admin/support-tickets";
export async function AdminSupportListPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const { supabase, permissions, email } = await requireAdmin("support-tickets", ADMIN_BASE);
  const db = supabase as unknown as Loose;
  const q = parseListQuery(await searchParams, ADMIN_VIEWS, "unresolved");
  const [list, who] = await Promise.all([
    db.rpc("admin_support_list", { p_view: q.view, p_category: q.category, p_status: q.status, p_priority: q.priority, p_assignee: q.assignee, p_search: q.q, p_limit: LIMITS.adminPageSize, p_offset: (q.page - 1) * LIMITS.adminPageSize }),
    permissions.has("support.assign") ? db.rpc("admin_support_assignees") : Promise.resolve({ data: [], error: null }),
  ]);
  return (
    <AdminShell permissions={permissions} current="support-tickets" email={email}>
      <h1 className="text-2xl font-bold tracking-tight">Support Tickets</h1>
      <p className="mt-1 mb-4 text-sm text-slate-700">Unresolved tickets are never closed automatically. Stale means no activity for 72 hours.</p>
      <AdminList base={ADMIN_BASE} q={q} data={list.error ? null : obj(list.data)} assignees={arr(who.data)} />
    </AdminShell>
  );
}

export async function AdminSupportDetailPage({ id }: { id: string }) {
  const { supabase, permissions, email } = await requireAdmin("support-tickets", `${ADMIN_BASE}/${id}`);
  const db = supabase as unknown as Loose;
  const r = await db.rpc("admin_support_ticket", { p_ticket_id: id });
  if (r.error) notFound();
  const d = obj(r.data); const t = obj(d.ticket); const p = obj(d.permissions);
  const status = isStatus(t.status) ? t.status : "open";
  const who = p.assign === true ? await db.rpc("admin_support_assignees") : { data: [], error: null };
  const assignees = arr(who.data).map((a) => ({ value: String(a.id), label: String(a.name) }));
  const notes = Array.isArray(d.notes) ? (d.notes as Row[]) : null;
  return (
    <AdminShell permissions={permissions} current="support-tickets" email={email}>
      <p><Link className="text-sm font-semibold text-indigo-700 underline" href={ADMIN_BASE}>← All tickets</Link></p>
      <header className={`${cardCls} mt-3`}>
        <p className="text-xs font-semibold text-slate-600">{ticketNumber(t.ticket_number)} · {categoryLabel(t.category)} · {modeLabel(t.panel_role)} mode</p>
        <h1 className="mt-1 text-xl font-bold tracking-tight">{String(t.subject)}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm"><StatusBadge status={t.status} /><PriorityBadge priority={t.priority} />
          <span>Customer: <strong>{String(t.customer ?? "—")}</strong> <span className="font-mono text-xs text-slate-600">{String(t.customer_id)}</span></span>
          <span>Assigned: <strong>{String(t.assignee ?? "Unassigned")}</strong></span></p>
        <p className="mt-3 whitespace-pre-wrap break-words text-sm">{String(t.description ?? "")}</p>
        <Files ticketId={id} items={arr(d.attachments)} />
      </header>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Conversation ticketId={id} messages={arr(d.messages)} admin />
          {p.reply === true && canAdminReply(status) ? <ReplyForm key={String(arr(d.messages).length)} ticketId={id} formKey={crypto.randomUUID()} side="admin" />
            : <p role="note" className={`${cardCls} text-sm`}>{p.reply === true ? "Replies are closed on Resolved and Closed tickets. Reopen the ticket to reply." : "You do not have permission to reply."}</p>}
          {notes ? (
            <section className={cardCls} aria-labelledby="notes"><h2 id="notes" className="text-sm font-semibold">Internal notes <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-white">ADMIN ONLY</span></h2>
              {notes.length === 0 ? <p className="mt-2 text-sm text-slate-700">No notes yet.</p> : <ul className="mt-2 space-y-2 text-sm">{notes.map((n) => <li key={String(n.id)} className="rounded-lg bg-amber-50 p-3"><p className="whitespace-pre-wrap break-words">{String(n.body)}</p><p className="mt-1 text-xs text-slate-700">{String(n.author ?? "admin")} · {new Date(String(n.created_at)).toUTCString()}</p></li>)}</ul>}
              <div className="mt-3"><AdminControl kind="note" ticketId={id} status={status} label="Add an internal note (never shown to the user)" button="Save note" /></div></section>) : null}
          <History events={arr(d.events)} admin />
        </div>
        <aside className="space-y-3" aria-label="Ticket controls">
          {p.status === true && adminTargets(status).length ? <AdminControl kind="status" ticketId={id} status={status} options={statusOptions(adminTargets(status))} label="Change status" button="Update status" /> : null}
          {p.priority === true ? <AdminControl kind="priority" ticketId={id} status={status} current={String(t.priority)} options={priorityOptions} label="Priority" button="Update priority" /> : null}
          {p.assign === true ? <AdminControl kind="assign" ticketId={id} status={status} current={String(t.assigned_to ?? "")} options={assignees} label="Assign to" button="Update assignment" /> : null}
          {p.reopen === true && canReopen(status) ? <AdminControl kind="reopen" ticketId={id} status={status} options={[]} label="Reopen this ticket (moves to In Progress)" button="Reopen" confirm="I want to reopen this ticket." /> : null}
        </aside>
      </div>
    </AdminShell>
  );
}
