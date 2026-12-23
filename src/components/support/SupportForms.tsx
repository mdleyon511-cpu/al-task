"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { adminReplyAction, adminTicketAction, closeTicketAction, createTicketAction, replyTicketAction } from "@/lib/support/actions";
import { CATEGORIES, LIMITS, PRIORITIES, PRIORITY_LABEL, STATUS_LABEL, type Mode, type TicketStatus } from "@/lib/support/core/model";
import { MAX_FILES } from "@/lib/support/core/attachments";
import { FieldError, Message, SubmitButton, cardCls, fieldErrors, inputCls } from "@/components/phase06/ui";

type S = ActionState<unknown>;
const MAX_BYTES = 5 * 1024 * 1024;

/** Browser-side pre-check only (the server validates the real file content again). */
function FilePicker({ id, error }: { id: string; error?: string }) {
  const [local, setLocal] = useState<string | undefined>();
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-slate-800">Attachments (optional)</label>
      <input id={id} name="files" type="file" multiple accept="image/png,image/jpeg,image/webp" aria-invalid={!!(local ?? error)} aria-describedby={`${id}-h ${id}-e`}
        onChange={(e) => {
          const f = Array.from(e.currentTarget.files ?? []);
          if (f.length > MAX_FILES) setLocal(`Choose at most ${MAX_FILES} files.`);
          else if (f.some((x) => x.size > MAX_BYTES)) setLocal("Each file must be 5 MB or smaller.");
          else if (f.some((x) => !/^image\/(png|jpeg|webp)$/.test(x.type))) setLocal("Only PNG, JPEG or WebP images are accepted.");
          else setLocal(undefined);
        }}
        className="mt-1 block w-full text-sm text-slate-800 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold" />
      <p id={`${id}-h`} className="mt-1 text-xs text-slate-600">Up to {MAX_FILES} images (PNG, JPEG, WebP), 5 MB each. Files are private and only visible to you and AL Task support.</p>
      <FieldError id={`${id}-e`} text={local ?? error} />
    </div>
  );
}

export function CreateTicketForm({ mode, formKey, base }: { mode: Mode; formKey: string; base: string }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(createTicketAction, IDLE);
  const fe = fieldErrors(state);
  if (state.status === "success") {
    const d = (state as { data?: { ticketId?: string; number?: number } }).data;
    return (
      <div className={cardCls} role="status">
        <p className="text-sm font-semibold text-emerald-900">{state.message}</p>
        <p className="mt-1 text-sm text-slate-800">Our team will reply here. You can follow the conversation from your ticket page.</p>
        <div className="mt-3 flex gap-3 text-sm font-semibold">
          {d?.ticketId ? <Link className="text-indigo-700 underline" href={`${base}/${d.ticketId}`}>Open ticket</Link> : null}
          <Link className="text-indigo-700 underline" href={base}>All tickets</Link>
        </div>
      </div>
    );
  }
  return (
    <form action={action} className={`${cardCls} space-y-4`} noValidate={false}>
      <input type="hidden" name="mode" value={mode} /><input type="hidden" name="key" value={formKey} />
      <Message state={state} />
      <div>
        <label htmlFor={`${uid}-c`} className="text-sm font-medium text-slate-800">Category *</label>
        <select id={`${uid}-c`} name="category" required defaultValue="" aria-describedby={`${uid}-c-e`} aria-invalid={!!fe.category} className={inputCls}>
          <option value="" disabled>Choose a category…</option>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <FieldError id={`${uid}-c-e`} text={fe.category} />
      </div>
      <div>
        <label htmlFor={`${uid}-s`} className="text-sm font-medium text-slate-800">Subject *</label>
        <input id={`${uid}-s`} name="subject" required minLength={LIMITS.subjectMin} maxLength={LIMITS.subjectMax} aria-describedby={`${uid}-s-e`} aria-invalid={!!fe.subject} className={inputCls} />
        <FieldError id={`${uid}-s-e`} text={fe.subject} />
      </div>
      <div>
        <label htmlFor={`${uid}-d`} className="text-sm font-medium text-slate-800">Description *</label>
        <textarea id={`${uid}-d`} name="description" rows={6} required minLength={LIMITS.descriptionMin} maxLength={LIMITS.descriptionMax} aria-describedby={`${uid}-d-e`} aria-invalid={!!fe.description} className={inputCls} />
        <FieldError id={`${uid}-d-e`} text={fe.description} />
      </div>
      <FilePicker id={`${uid}-f`} error={fe.files} />
      <SubmitButton pending="Creating ticket…">Create ticket</SubmitButton>
    </form>
  );
}

export function ReplyForm({ ticketId, formKey, side = "owner" }: { ticketId: string; formKey: string; side?: "owner" | "admin" }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(side === "owner" ? replyTicketAction : adminReplyAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <form action={action} className={`${cardCls} space-y-3`}>
      <input type="hidden" name="ticketId" value={ticketId} /><input type="hidden" name="key" value={formKey} />
      <h2 className="text-sm font-semibold text-slate-900">{side === "owner" ? "Reply" : "Reply to the user (visible to them)"}</h2>
      <Message state={state} />
      <div>
        <label htmlFor={`${uid}-b`} className="sr-only">Message</label>
        <textarea id={`${uid}-b`} name="body" rows={4} required maxLength={LIMITS.messageMax} aria-describedby={`${uid}-b-e`} aria-invalid={!!fe.body} className={inputCls} />
        <FieldError id={`${uid}-b-e`} text={fe.body} />
      </div>
      <FilePicker id={`${uid}-f`} error={fe.files} />
      <SubmitButton pending="Sending…">Send reply</SubmitButton>
    </form>
  );
}

export function CloseTicketForm({ ticketId }: { ticketId: string }) {
  const [state, action] = useActionState<S, FormData>(closeTicketAction, IDLE);
  const id = useId();
  return (
    <form action={action} className={`${cardCls} space-y-2`}>
      <input type="hidden" name="ticketId" value={ticketId} />
      <h2 className="text-sm font-semibold text-slate-900">Close this ticket</h2>
      <p className="text-xs text-slate-700">Closing ends the conversation. Only AL Task support can reopen a closed ticket.</p>
      <Message state={state} />
      <label htmlFor={id} className="flex items-start gap-2 text-sm text-slate-800"><input id={id} type="checkbox" required className="mt-0.5 h-4 w-4" />I want to close this ticket.</label>
      <SubmitButton tone="danger" pending="Closing…">Close ticket</SubmitButton>
    </form>
  );
}

/** One small admin form: status / priority / assignment / reopen / note. The server and the database check the permission. */
export function AdminControl({ kind, ticketId, status, current, options, label, button, confirm }: {
  kind: "status" | "priority" | "assign" | "reopen" | "note"; ticketId: string; status: TicketStatus; current?: string; options?: readonly { value: string; label: string }[]; label: string; button: string; confirm?: string;
}) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(adminTicketAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <form action={action} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="ticketId" value={ticketId} /><input type="hidden" name="expected" value={status} />
      <label htmlFor={`${uid}-v`} className="text-xs font-semibold text-slate-800">{label}</label>
      {kind === "note" ? (
        <textarea id={`${uid}-v`} name="value" rows={3} required maxLength={LIMITS.messageMax} className={inputCls} />
      ) : options ? (
        <select id={`${uid}-v`} name="value" defaultValue={current ?? ""} required={kind !== "assign"} className={inputCls}>
          {kind === "assign" ? <option value="">Unassigned</option> : <option value="" disabled>Choose…</option>}
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : null}
      <FieldError id={`${uid}-e`} text={fe.value} />
      {confirm ? <label className="flex items-start gap-2 text-xs text-slate-800"><input type="checkbox" required className="mt-0.5 h-4 w-4" /><span>{confirm}</span></label> : null}
      <Message state={state} />
      <SubmitButton tone="neutral" pending="Saving…">{button}</SubmitButton>
    </form>
  );
}
export const statusOptions = (targets: TicketStatus[]) => targets.map((t) => ({ value: t, label: STATUS_LABEL[t] }));
export const priorityOptions = PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }));
