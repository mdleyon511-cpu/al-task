"use client";

import Link from "next/link";
import { useActionState, useId, useState, useTransition } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { announcementAction, groupMembersAction, markAllReadAction, markReadAction, saveAnnouncementAction, saveGroupAction, setPreferencesAction } from "@/lib/notifications/actions";
import { safeDestination } from "@/lib/notifications/core/model";
import { formatInTimeZone } from "@/lib/settings/core";
import { FieldError, Message, SubmitButton, cardCls, fieldErrors, inputCls } from "@/components/phase06/ui";

type S = ActionState<unknown>;
export type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

// ---------------------------------------------------------------- user
export function MarkAllReadForm({ category, disabled }: { category: string | null; disabled: boolean }) {
  const [state, action] = useActionState<S, FormData>(markAllReadAction, IDLE);
  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="category" value={category ?? ""} />
      <SubmitButton tone="neutral" pending="Marking…" disabled={disabled}>Mark all as read</SubmitButton>
      <Message state={state} />
    </form>
  );
}

/** One row. Opening the linked page also marks the notification as read; the link is re-validated against the internal-route allowlist. */
export function NotificationItem({ n, timeZone = "UTC" }: { n: Row; timeZone?: string }) {
  const [, action] = useActionState<S, FormData>(markReadAction, IDLE);
  const [, start] = useTransition();
  const dest = safeDestination(n.destination);
  const unread = n.is_read !== true;
  const id = str(n.id);
  const mark = (read: boolean) => start(() => { const fd = new FormData(); fd.set("id", id); fd.set("read", String(read)); action(fd); });
  const title = <span className={unread ? "font-semibold text-slate-900" : "font-medium text-slate-800"}>{str(n.title)}</span>;
  return (
    <li className={`rounded-xl border p-4 ${unread ? "border-indigo-300 bg-indigo-50" : "border-slate-200 bg-white"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-600">{unread ? <span className="mr-2 rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">New</span> : null}{str(n.category_label)} · {formatInTimeZone(str(n.created_at), timeZone)} · {timeZone}</p>
          <p className="mt-1 text-sm">{dest ? <Link href={dest} onClick={() => { if (unread) mark(true); }} className="underline decoration-indigo-400 underline-offset-2 hover:text-indigo-800">{title}</Link> : title}</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{str(n.message)}</p>
        </div>
        <button type="button" onClick={() => mark(unread)} className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          {unread ? "Mark as read" : "Mark as unread"}
        </button>
      </div>
    </li>
  );
}

export function PreferencesForm({ items }: { items: Row[] }) {
  const [state, action] = useActionState<S, FormData>(setPreferencesAction, IDLE);
  return (
    <form action={action} className={`${cardCls} space-y-4`}>
      <Message state={state} />
      <ul className="divide-y divide-slate-200">
        {items.map((c) => {
          const code = str(c.category);
          return (
            <li key={code} className="flex items-start gap-3 py-3">
              <input id={`pref-${code}`} name={`pref_${code}`} type="checkbox" defaultChecked={c.enabled === true} className="mt-1 h-4 w-4 rounded border-slate-400" />
              <label htmlFor={`pref-${code}`} className="text-sm"><span className="font-semibold text-slate-900">{str(c.label)}</span><span className="block text-slate-700">{str(c.description)}</span></label>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-600">Switching a category off only stops new in-app notifications of that kind. Important account and money changes are never affected, and you can switch it back on at any time.</p>
      <SubmitButton pending="Saving…">Save preferences</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------- admin
export type GroupOpt = { id: string; name: string };
const toLocal = (iso: unknown) => (typeof iso === "string" && iso ? new Date(iso).toISOString().slice(0, 16) : "");

export function AnnouncementForm({ a, groups, selected, canSchedule }: { a?: Row; groups: GroupOpt[]; selected: string[]; canSchedule: boolean }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(saveAnnouncementAction, IDLE);
  const [picked, setPicked] = useState<string[]>(selected);
  const fe = fieldErrors(state);
  const savedId = state.status === "success" ? str((state as { data?: { id?: string } }).data?.id) : "";
  return (
    <form action={action} className={`${cardCls} space-y-4`}>
      {a ? <><input type="hidden" name="id" value={str(a.id)} /><input type="hidden" name="revision" value={str(a.revision)} /></> : null}
      <input type="hidden" name="groupIds" value={picked.join(",")} />
      <Message state={state} />
      {savedId && !a ? <p className="text-sm"><Link className="font-semibold text-indigo-700 underline" href={`/admin/announcements/${savedId}`}>Open the saved draft</Link></p> : null}
      <div>
        <label htmlFor={`${uid}-t`} className="text-sm font-medium text-slate-800">Title *</label>
        <input id={`${uid}-t`} name="title" required minLength={3} maxLength={120} defaultValue={str(a?.title)} aria-invalid={!!fe.title} aria-describedby={`${uid}-t-e`} className={inputCls} />
        <FieldError id={`${uid}-t-e`} text={fe.title} />
      </div>
      <div>
        <label htmlFor={`${uid}-b`} className="text-sm font-medium text-slate-800">Message *</label>
        <textarea id={`${uid}-b`} name="body" required rows={6} maxLength={2000} defaultValue={str(a?.body)} aria-invalid={!!fe.body} aria-describedby={`${uid}-b-e`} className={inputCls} />
        <FieldError id={`${uid}-b-e`} text={fe.body} />
        <p className="mt-1 text-xs text-slate-600">Plain text, up to 2000 characters. Recipients see it in their notifications.</p>
      </div>
      <fieldset aria-describedby={`${uid}-a-e`}>
        <legend className="text-sm font-medium text-slate-800">Audience *</legend>
        <div className="mt-1 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" name="targetAll" defaultChecked={a?.target_all === true} /> All users</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="targetWorkers" defaultChecked={a?.target_workers === true} /> Workers</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="targetAdvertisers" defaultChecked={a?.target_advertisers === true} /> Advertisers</label>
        </div>
        {groups.length ? (
          <div className="mt-3"><p className="text-xs font-semibold text-slate-700">Selected groups</p>
            <div className="mt-1 flex flex-wrap gap-3 text-sm">{groups.map((g) => (
              <label key={g.id} className="flex items-center gap-2"><input type="checkbox" checked={picked.includes(g.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, g.id] : p.filter((x) => x !== g.id)))} /> {g.name}</label>
            ))}</div></div>
        ) : <p className="mt-2 text-xs text-slate-600">No user groups yet. Create one under Groups to target selected users.</p>}
        <FieldError id={`${uid}-a-e`} text={fe.audience ?? fe.groups} />
        <p className="mt-1 text-xs text-slate-600">Audiences can overlap: every user receives the announcement at most once.</p>
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="important" defaultChecked={a?.is_important === true} /> Mark as important</label>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-s`} className="text-sm font-medium text-slate-800">Scheduled time (UTC, optional)</label>
          <input id={`${uid}-s`} name="scheduledFor" type="datetime-local" defaultValue={toLocal(a?.scheduled_for)} disabled={!canSchedule} aria-describedby={`${uid}-s-e`} className={inputCls} />
          <FieldError id={`${uid}-s-e`} text={fe.scheduledFor} />
          {!canSchedule ? <p className="mt-1 text-xs text-slate-600">You do not have permission to schedule.</p> : null}
        </div>
        <div>
          <label htmlFor={`${uid}-x`} className="text-sm font-medium text-slate-800">Expires (UTC, optional)</label>
          <input id={`${uid}-x`} name="expiresAt" type="datetime-local" defaultValue={toLocal(a?.expires_at)} aria-describedby={`${uid}-x-e`} className={inputCls} />
          <FieldError id={`${uid}-x-e`} text={fe.expiresAt} />
        </div>
      </div>
      <SubmitButton pending="Saving…">{a ? "Save changes" : "Save draft"}</SubmitButton>
    </form>
  );
}

export function AnnouncementControl({ id, kind, label, tone = "neutral", confirm, withTime }: { id: string; kind: string; label: string; tone?: "primary" | "danger" | "neutral"; confirm?: string; withTime?: boolean }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(announcementAction, IDLE);
  const [sure, setSure] = useState(!confirm);
  const fe = fieldErrors(state);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="kind" value={kind} />
      {withTime ? <div><label htmlFor={`${uid}-w`} className="text-xs font-medium text-slate-800">Publish at (UTC)</label><input id={`${uid}-w`} name="scheduledFor" type="datetime-local" required className={inputCls} /><FieldError id={`${uid}-w-e`} text={fe.scheduledFor} /></div> : null}
      {confirm ? <label className="flex items-start gap-2 text-xs text-slate-800"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5" /> {confirm}</label> : null}
      <Message state={state} />
      <SubmitButton tone={tone} pending="Working…" disabled={!sure}>{label}</SubmitButton>
    </form>
  );
}

export function GroupForm({ g }: { g?: Row }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(saveGroupAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <form action={action} className={`${cardCls} space-y-3`}>
      {g ? <input type="hidden" name="id" value={str(g.id)} /> : null}
      <Message state={state} />
      <div><label htmlFor={`${uid}-n`} className="text-sm font-medium text-slate-800">Group name *</label><input id={`${uid}-n`} name="name" required maxLength={80} defaultValue={str(g?.name)} aria-invalid={!!fe.name} className={inputCls} /><FieldError id={`${uid}-n-e`} text={fe.name} /></div>
      <div><label htmlFor={`${uid}-d`} className="text-sm font-medium text-slate-800">Description</label><input id={`${uid}-d`} name="description" maxLength={300} defaultValue={str(g?.description)} className={inputCls} /><FieldError id={`${uid}-d-e`} text={fe.description} /></div>
      <SubmitButton pending="Saving…">{g ? "Save group" : "Create group"}</SubmitButton>
    </form>
  );
}

export function GroupMemberForm({ groupId, kind, userId, label, tone = "neutral" }: { groupId: string; kind: "add" | "remove" | "archive"; userId?: string; label: string; tone?: "primary" | "danger" | "neutral" }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(groupMembersAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="groupId" value={groupId} /><input type="hidden" name="kind" value={kind} />
      {userId ? <input type="hidden" name="userId" value={userId} /> : null}
      {kind === "add" ? <div><label htmlFor={`${uid}-u`} className="text-sm font-medium text-slate-800">Usernames (separated by spaces, commas or new lines)</label><textarea id={`${uid}-u`} name="usernames" rows={3} required className={inputCls} /><FieldError id={`${uid}-u-e`} text={fe.usernames} /></div> : null}
      <Message state={state} />
      <SubmitButton tone={tone} pending="Working…">{label}</SubmitButton>
    </form>
  );
}
