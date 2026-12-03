import Link from "next/link";
import type { ReactNode } from "react";
import { Empty, cardCls } from "@/components/phase06/ui";
import { ACTIVE_STATUSES, CATEGORIES, LIMITS, OWNER_VIEWS, ADMIN_VIEWS, PRIORITIES, PRIORITY_LABEL, STATUSES, STATUS_LABEL, categoryLabel, isStatus, modeLabel, statusLabel, ticketNumber, type ListQuery, type TicketStatus } from "@/lib/support/core/model";
import { dt } from "@/lib/support/core/format";

export type Row = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const arr = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);

const BADGE: Record<string, string> = {
  open: "bg-sky-100 text-sky-900", in_progress: "bg-indigo-100 text-indigo-900", waiting_for_user: "bg-amber-100 text-amber-900", resolved: "bg-emerald-100 text-emerald-900", closed: "bg-slate-200 text-slate-800",
  low: "bg-slate-100 text-slate-800", normal: "bg-slate-100 text-slate-800", high: "bg-orange-100 text-orange-900", urgent: "bg-red-100 text-red-900",
};
export const StatusBadge = ({ status }: { status: unknown }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${BADGE[s(status)] ?? BADGE.open}`}>{statusLabel(status)}</span>;
export const PriorityBadge = ({ priority }: { priority: unknown }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${BADGE[s(priority)] ?? BADGE.normal}`}>{PRIORITY_LABEL[s(priority) as keyof typeof PRIORITY_LABEL] ?? "Normal"}</span>;

const kb = (n: unknown) => `${Math.max(1, Math.round(Number(n) / 1024))} KB`;
export function Files({ ticketId, items }: { ticketId: string; items: Row[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2 text-xs" aria-label="Attachments">
      {items.map((a) => (
        <li key={s(a.id)}><a rel="noreferrer" target="_blank" className="inline-flex rounded-lg border border-slate-300 bg-white px-2 py-1 font-medium text-indigo-800 underline"
          href={`/support-download?ticket=${encodeURIComponent(ticketId)}&attachment=${encodeURIComponent(s(a.id))}`}>{s(a.name)} · {kb(a.size)}</a></li>
      ))}
    </ul>
  );
}

const EVENT_TEXT: Record<string, (r: Row) => string> = {
  created: () => "Ticket created",
  user_reply: () => "Reply added",
  public_reply: () => "Support replied",
  status_changed: (r) => `Status changed: ${statusLabel(r.old)} → ${statusLabel(r.new)}`,
  closed: () => "Ticket closed",
  reopened: () => "Ticket reopened by support",
  attachment_added: (r) => `File attached: ${s(r.new)}`,
  internal_note: () => "Internal note added",
  priority_changed: (r) => `Priority: ${s(r.old)} → ${s(r.new)}`,
  assigned: () => "Assignment changed",
};
export function History({ events, admin = false }: { events: Row[]; admin?: boolean }) {
  if (!events.length) return null;
  return (
    <section className={cardCls} aria-labelledby="hist"><h2 id="hist" className="text-sm font-semibold text-slate-900">History</h2>
      <ol className="mt-2 space-y-1 text-sm text-slate-800">
        {events.map((e, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-2">
            <span>{(EVENT_TEXT[s(e.type)] ?? (() => s(e.type)))(e)}{admin && e.actor ? ` · ${s(e.actor)}` : !admin && e.by === "support" ? " · Support" : ""}{admin && e.visibility === "admin" ? " · admin only" : ""}</span>
            <time className="text-xs text-slate-600" dateTime={s(e.created_at)}>{dt(e.created_at)}</time>
          </li>))}
      </ol></section>
  );
}

export function Conversation({ ticketId, messages, admin = false }: { ticketId: string; messages: Row[]; admin?: boolean }) {
  return (
    <section aria-labelledby="conv" className="space-y-3"><h2 id="conv" className="text-sm font-semibold text-slate-900">Conversation</h2>
      {messages.length === 0 ? <p className="text-sm text-slate-700">No replies yet.</p> : messages.map((m) => {
        const mine = admin ? m.sender === "admin" : m.mine === true;
        return (
          <article key={s(m.id)} className={`rounded-2xl border p-4 text-sm ${mine ? "border-indigo-200 bg-indigo-50" : "border-slate-200 bg-white"}`}>
            <header className="flex flex-wrap justify-between gap-2 text-xs text-slate-700"><strong>{admin ? `${m.sender === "admin" ? "Support" : "User"} · ${s(m.author)}` : m.sender === "admin" ? "AL Task Support" : "You"}</strong><time dateTime={s(m.created_at)}>{dt(m.created_at)}</time></header>
            <p className="mt-2 whitespace-pre-wrap break-words text-slate-900">{s(m.body)}</p>
            <Files ticketId={ticketId} items={arr(m.attachments)} />
          </article>);
      })}
    </section>
  );
}

function Pager({ base, q, total, size, extra }: { base: string; q: ListQuery; total: number; size: number; extra: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-between text-sm">
      {q.page > 1 ? <Link className="font-semibold text-indigo-700 underline" href={`${base}?${extra(q.page - 1)}`}>Previous</Link> : <span className="text-slate-500">Previous</span>}
      <span className="text-slate-700">Page {q.page} of {pages} · {total} tickets</span>
      {q.page < pages ? <Link className="font-semibold text-indigo-700 underline" href={`${base}?${extra(q.page + 1)}`}>Next</Link> : <span className="text-slate-500">Next</span>}
    </nav>
  );
}
const qs = (o: Record<string, string | number | null | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();

const selCls = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900";
export function OwnerList({ base, q, data }: { base: string; q: ListQuery; data: Row | null }) {
  const rows = arr(data?.rows); const total = Number(data?.total ?? 0);
  const link = (p: number) => qs({ view: q.view, category: q.category, status: q.status, q: q.q, page: p });
  return (
    <div className="space-y-4">
      <nav aria-label="Ticket views" className="flex flex-wrap gap-2">
        {OWNER_VIEWS.map((v) => <Link key={v.id} href={`${base}?${qs({ view: v.id })}`} aria-current={q.view === v.id ? "page" : undefined}
          className={`rounded-full border px-3 py-1 text-sm font-semibold ${q.view === v.id ? "border-indigo-600 bg-indigo-50 text-indigo-900" : "border-slate-300 bg-white text-slate-800"}`}>{v.label}</Link>)}
      </nav>
      <form method="get" action={base} role="search" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="view" value={q.view} />
        <div><label htmlFor="sq" className="block text-xs font-medium text-slate-800">Search</label><input id="sq" name="q" defaultValue={q.q ?? ""} maxLength={LIMITS.searchMax} placeholder="Subject or ticket number" className={`${selCls} w-56`} /></div>
        <div><label htmlFor="sc" className="block text-xs font-medium text-slate-800">Category</label><select id="sc" name="category" defaultValue={q.category ?? ""} className={selCls}><option value="">All</option>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
        <div><label htmlFor="ss" className="block text-xs font-medium text-slate-800">Status</label><select id="ss" name="status" defaultValue={q.status ?? ""} className={selCls}><option value="">Any</option>{STATUSES.map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}</select></div>
        <button className="rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white">Filter</button>
      </form>
      {!data ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Your tickets could not be loaded. Please try again.</p>
        : rows.length === 0 ? <Empty>{q.q || q.category || q.status ? "No tickets match these filters." : "You have no tickets here yet."} <Link className="font-semibold text-indigo-700 underline" href={`${base}/new`}>Create a ticket</Link></Empty>
        : <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">{rows.map((r) => (
            <li key={s(r.id)}><Link href={`${base}/${s(r.id)}`} className="flex flex-wrap items-center justify-between gap-2 p-4 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
              <span><span className="text-xs font-semibold text-slate-600">{ticketNumber(r.ticket_number)} · {categoryLabel(r.category)}</span><br /><span className="font-semibold text-slate-900">{s(r.subject)}</span></span>
              <span className="text-right"><StatusBadge status={r.status} /><br /><span className="text-xs text-slate-600">Updated {dt(r.last_message_at)}</span></span></Link></li>))}</ul>}
      <Pager base={base} q={q} total={total} size={LIMITS.pageSize} extra={link} />
    </div>
  );
}

export function OwnerHeader({ t }: { t: Row }) {
  return (
    <header className={cardCls}>
      <p className="text-xs font-semibold text-slate-600">{ticketNumber(t.ticket_number)} · {categoryLabel(t.category)} · Created from {modeLabel(t.panel_role)} mode</p>
      <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-900">{s(t.subject)}</h1>
      <p className="mt-2"><StatusBadge status={t.status} /> <span className="text-xs text-slate-600">Opened {dt(t.created_at)} · Updated {dt(t.updated_at)}</span></p>
      <p className="mt-3 whitespace-pre-wrap break-words text-sm text-slate-900">{s(t.description)}</p>
    </header>
  );
}

export function AdminList({ base, q, data, assignees }: { base: string; q: ListQuery; data: Row | null; assignees: Row[] }) {
  const rows = arr(data?.rows); const total = Number(data?.total ?? 0);
  const link = (p: number) => qs({ view: q.view, category: q.category, status: q.status, priority: q.priority, assignee: q.assignee, q: q.q, page: p });
  return (
    <div className="space-y-4">
      <nav aria-label="Ticket views" className="flex flex-wrap gap-2">{ADMIN_VIEWS.map((v) => <Link key={v.id} href={`${base}?${qs({ view: v.id })}`} aria-current={q.view === v.id ? "page" : undefined}
        className={`rounded-full border px-3 py-1 text-xs font-semibold ${q.view === v.id ? "border-indigo-600 bg-indigo-50 text-indigo-900" : "border-slate-300 bg-white text-slate-800"}`}>{v.label}</Link>)}</nav>
      <form method="get" action={base} role="search" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="view" value={q.view} />
        <div><label htmlFor="aq" className="block text-xs font-medium text-slate-800">Search</label><input id="aq" name="q" defaultValue={q.q ?? ""} maxLength={LIMITS.searchMax} placeholder="Number, subject, username or user id" className={`${selCls} w-60`} /></div>
        <div><label htmlFor="ac" className="block text-xs font-medium text-slate-800">Category</label><select id="ac" name="category" defaultValue={q.category ?? ""} className={selCls}><option value="">All</option>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
        <div><label htmlFor="as" className="block text-xs font-medium text-slate-800">Status</label><select id="as" name="status" defaultValue={q.status ?? ""} className={selCls}><option value="">Any</option>{STATUSES.map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}</select></div>
        <div><label htmlFor="ap" className="block text-xs font-medium text-slate-800">Priority</label><select id="ap" name="priority" defaultValue={q.priority ?? ""} className={selCls}><option value="">Any</option>{PRIORITIES.map((x) => <option key={x} value={x}>{PRIORITY_LABEL[x]}</option>)}</select></div>
        <div><label htmlFor="aa" className="block text-xs font-medium text-slate-800">Assignee</label><select id="aa" name="assignee" defaultValue={q.assignee ?? ""} className={selCls}><option value="">Anyone</option><option value="unassigned">Unassigned</option><option value="me">Me</option>{assignees.map((a) => <option key={s(a.id)} value={s(a.id)}>{s(a.name)}</option>)}</select></div>
        <button className="rounded-lg bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white">Filter</button>
      </form>
      {!data ? <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">Tickets could not be loaded.</p>
        : rows.length === 0 ? <Empty>No tickets match this view.</Empty>
        : <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white"><table className="min-w-full text-left text-sm">
            <caption className="sr-only">Support tickets</caption>
            <thead className="bg-slate-50 text-xs text-slate-700"><tr>{["Ticket", "Customer", "Mode", "Category", "Subject", "Status", "Priority", "Assigned", "Created", "Updated", "Last reply", ""].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{rows.map((r) => (
              <tr key={s(r.id)} className="align-top">
                <td className="px-3 py-2 font-semibold">{ticketNumber(r.ticket_number)}{r.stale === true ? <span className="ml-1 rounded bg-red-100 px-1 text-[10px] font-bold text-red-900">STALE</span> : null}</td>
                <td className="px-3 py-2">{s(r.customer) || "—"}<br /><span className="font-mono text-[10px] text-slate-600">{s(r.user_id).slice(0, 8)}</span></td>
                <td className="px-3 py-2">{modeLabel(r.panel_role)}</td><td className="px-3 py-2">{categoryLabel(r.category)}</td>
                <td className="max-w-xs px-3 py-2 break-words">{s(r.subject)}</td><td className="px-3 py-2"><StatusBadge status={r.status} /></td><td className="px-3 py-2"><PriorityBadge priority={r.priority} /></td>
                <td className="px-3 py-2">{s(r.assignee) || "Unassigned"}</td><td className="px-3 py-2 text-xs">{dt(r.created_at)}</td><td className="px-3 py-2 text-xs">{dt(r.updated_at)}</td>
                <td className="px-3 py-2 text-xs">{r.last_admin_reply_at ? dt(r.last_admin_reply_at) : "—"}</td>
                <td className="px-3 py-2"><Link className="font-semibold text-indigo-700 underline" href={`${base}/${s(r.id)}`}>Open</Link></td></tr>))}</tbody></table></div>}
      <Pager base={base} q={q} total={total} size={LIMITS.adminPageSize} extra={link} />
    </div>
  );
}
export const isActiveStatus = (v: unknown) => isStatus(v) && ACTIVE_STATUSES.includes(v as TicketStatus);
export function Card({ children }: { children: ReactNode }) { return <section className={cardCls}>{children}</section>; }
