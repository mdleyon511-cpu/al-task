"use client";

import { useActionState, useId } from "react";
import { cancelTaskAction, reportTaskAction, startTaskAction, submitTaskAction } from "@/lib/tasks/actions";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { REPORT_CATEGORIES } from "@/lib/tasks/core/model";
import { Message, SubmitButton, cardCls, fieldErrors, inputCls, FieldError } from "./ui";

type S = ActionState<unknown>;

export function StartTaskForm({ campaignId }: { campaignId: string }) {
  const [state, action] = useActionState<S, FormData>(startTaskAction, IDLE);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="campaignId" value={campaignId} />
      <Message state={state} />
      <SubmitButton pending="Starting…">Start task</SubmitButton>
    </form>
  );
}

export function CancelTaskForm({ reservationId }: { reservationId: string }) {
  const [state, action] = useActionState<S, FormData>(cancelTaskAction, IDLE);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      <Message state={state} />
      <SubmitButton tone="neutral" pending="Cancelling…">Cancel task</SubmitButton>
      <p className="text-xs text-slate-600">Cancelling releases the task for other workers. There is no penalty.</p>
    </form>
  );
}

export function SubmitProofForm({ reservationId }: { reservationId: string }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(submitTaskAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      <Message state={state} />
      <div>
        <label htmlFor={`${uid}-proof`} className="text-sm font-medium text-slate-800">Proof screenshot</label>
        <input id={`${uid}-proof`} name="proof" type="file" accept="image/png,image/jpeg,image/webp" required aria-invalid={!!fe.file} aria-describedby={fe.file ? `${uid}-f` : undefined} className={inputCls} />
        <p className="mt-1 text-xs text-slate-600">PNG, JPEG or WebP, up to 5 MB. Do not include passwords or private information.</p>
        <FieldError id={`${uid}-f`} text={fe.file} />
      </div>
      <div>
        <label htmlFor={`${uid}-note`} className="text-sm font-medium text-slate-800">Note (optional)</label>
        <textarea id={`${uid}-note`} name="note" rows={2} maxLength={500} aria-invalid={!!fe.note} aria-describedby={fe.note ? `${uid}-n` : undefined} className={inputCls} />
        <FieldError id={`${uid}-n`} text={fe.note} />
      </div>
      <SubmitButton pending="Submitting…">Submit proof</SubmitButton>
    </form>
  );
}

export function ReportTaskForm({ campaignId }: { campaignId: string }) {
  const uid = useId();
  const [state, action] = useActionState<S, FormData>(reportTaskAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <details className={cardCls}>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600">Report this task</summary>
      <form action={action} className="mt-3 space-y-3">
        <input type="hidden" name="campaignId" value={campaignId} />
        <Message state={state} />
        <div>
          <label htmlFor={`${uid}-c`} className="text-sm font-medium text-slate-800">What is wrong?</label>
          <select id={`${uid}-c`} name="category" required defaultValue="" aria-invalid={!!fe.category} aria-describedby={fe.category ? `${uid}-ce` : undefined} className={inputCls}>
            <option value="" disabled>Choose…</option>
            {REPORT_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <FieldError id={`${uid}-ce`} text={fe.category} />\n          <FieldError id={`${uid}-de`} text={fe.details} />
        </div>
        <div>
          <label htmlFor={`${uid}-d`} className="text-sm font-medium text-slate-800">Details (optional)</label>
          <textarea id={`${uid}-d`} name="details" rows={2} maxLength={1000} aria-invalid={!!fe.details} aria-describedby={fe.details ? `${uid}-de` : undefined} className={inputCls} />
          <FieldError id={`${uid}-de`} text={fe.details} />
        </div>
        <SubmitButton tone="neutral" pending="Sending…">Send report</SubmitButton>
      </form>
    </details>
  );
}
