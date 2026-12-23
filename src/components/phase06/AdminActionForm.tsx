"use client";

import { useActionState, useId } from "react";
import { adminAction } from "@/lib/admin/actions";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { FieldError, Message, SubmitButton, fieldErrors, inputCls } from "./ui";

export type FieldDto = { name: string; label: string; kind: string; required?: boolean; max?: number; options?: readonly string[]; choices?: readonly { value: string; label: string }[]; hint?: string; defaultValue?: string; defaultChecked?: boolean };
export type ActionDto = { id: string; label: string; tone?: "primary" | "danger"; confirm?: string; fields: FieldDto[] };

/** Renders one registry action. It only sends the action id, the row key and the declared fields; the server decides everything else. */
export function AdminActionForm({ action: a, rowId, requestId }: { action: ActionDto; rowId: string; requestId: string }) {
  const uid = useId();
  const [state, run] = useActionState<ActionState<unknown>, FormData>(adminAction, IDLE);
  const fe = fieldErrors(state);
  return (
    <details className="rounded-lg border border-slate-200 bg-white">
      <summary className={`flex min-h-11 cursor-pointer select-none items-center rounded-lg px-3 py-2 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${a.tone === "danger" ? "text-red-800" : "text-indigo-800"}`}>{a.label}</summary>
      <form action={run} className="space-y-2 border-t border-slate-100 p-3">
        <input type="hidden" name="actionId" value={a.id} />
        <input type="hidden" name="rowId" value={rowId} />
        <input type="hidden" name="requestId" value={requestId} />
        <Message state={state} />
        {a.fields.map((f) => {
          const id = `${uid}-${f.name}`;
          return (
            <div key={f.name}>
              {f.kind === "bool" ? (
                <label htmlFor={id} className="flex items-center gap-2 text-sm text-slate-800"><input id={id} type="checkbox" name={f.name} value="true" defaultChecked={f.defaultChecked} aria-invalid={!!fe[f.name]} aria-describedby={fe[f.name] ? `${id}-e` : undefined} className="h-4 w-4" />{f.label}</label>
              ) : (
                <>
                  <label htmlFor={id} className="text-xs font-medium text-slate-800">{f.label}{f.required ? " *" : ""}</label>
                  {f.kind === "select" ? (
                    <select id={id} name={f.name} required={f.required} aria-invalid={!!fe[f.name]} aria-describedby={fe[f.name] ? `${id}-e` : undefined} className={inputCls} defaultValue={f.defaultValue ?? ""}>
                      <option value="" disabled>Choose…</option>
                      {f.choices?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : f.kind === "textarea" || f.kind === "json" ? (
                    <textarea id={id} name={f.name} rows={3} required={f.required} maxLength={f.max} defaultValue={f.defaultValue ?? ""} aria-invalid={!!fe[f.name]} aria-describedby={fe[f.name] ? `${id}-e` : undefined} className={inputCls} />
                  ) : (
                    <input id={id} name={f.name} required={f.required} maxLength={f.max} defaultValue={f.defaultValue ?? ""} inputMode={f.kind === "int" || f.kind === "decimal" ? "decimal" : undefined} aria-invalid={!!fe[f.name]} aria-describedby={fe[f.name] ? `${id}-e` : undefined} className={inputCls} />
                  )}
                </>
              )}
              {f.hint ? <p className="text-xs text-slate-600">{f.hint}</p> : null}
              <FieldError id={`${id}-e`} text={fe[f.name]} />
            </div>
          );
        })}
        {a.confirm ? (
          <div>
            <label htmlFor={`${uid}-confirm`} className="flex items-start gap-2 text-xs text-slate-800"><input id={`${uid}-confirm`} type="checkbox" name="confirm_action" value="confirmed" required aria-invalid={!!fe.confirm_action} aria-describedby={fe.confirm_action ? `${uid}-confirm-e` : undefined} className="mt-0.5 h-4 w-4" /><span>{a.confirm} I confirm.</span></label>
            <FieldError id={`${uid}-confirm-e`} text={fe.confirm_action} />
          </div>
        ) : null}
        <SubmitButton tone={a.tone === "danger" ? "danger" : "primary"} pending="Working…">{a.label}</SubmitButton>
      </form>
    </details>
  );
}
