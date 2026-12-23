"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/lib/common/core/flow";

export const inputCls = "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";
export const cardCls = "min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";

export function SubmitButton({ children, pending: pendingLabel = "Working…", tone = "primary", disabled = false }: { children: ReactNode; pending?: string; tone?: "primary" | "danger" | "neutral"; disabled?: boolean }) {
  const { pending } = useFormStatus();
  const color = tone === "danger" ? "bg-red-600 hover:bg-red-700 focus-visible:ring-red-600" : tone === "neutral" ? "bg-slate-700 hover:bg-slate-800 focus-visible:ring-slate-700" : "bg-indigo-600 hover:bg-indigo-700 focus-visible:ring-indigo-600";
  return (
    <>
      <button type="submit" disabled={pending || disabled} aria-disabled={pending || disabled} data-pending={pending || undefined} className={`inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${color}`}>
        {pending ? pendingLabel : children}
      </button>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{pending ? pendingLabel : ""}</span>
    </>
  );
}

export function Message({ state }: { state: ActionState<unknown> | { status: string; message?: string } }) {
  const messageRef = useRef<HTMLParagraphElement>(null);
  const good = state.status === "success" || state.status === "verified";
  const warn = state.status === "retry" || state.status === "manual_review";

  useEffect(() => {
    if (state.status !== "error") return;
    const form = messageRef.current?.closest("form");
    const formInvalid = form?.querySelector<HTMLElement>('[aria-invalid="true"]:not([disabled]), [data-focus-invalid="true"]');
    const scope = messageRef.current?.closest("[data-form-scope]");
    const firstInvalid = formInvalid ?? scope?.querySelector<HTMLElement>('[aria-invalid="true"]:not([disabled]), [data-focus-invalid="true"]');
    if (!firstInvalid) return;
    firstInvalid.focus();
    firstInvalid.scrollIntoView({ block: "center", behavior: "auto" });
  }, [state]);

  if (state.status === "idle" || !("message" in state) || !state.message) return null;
  const cls = good ? "border-emerald-300 bg-emerald-50 text-emerald-900" : warn ? "border-amber-300 bg-amber-50 text-amber-900" : "border-red-300 bg-red-50 text-red-900";
  return <p ref={messageRef} role={good || warn ? "status" : "alert"} aria-live={good || warn ? "polite" : "assertive"} aria-atomic="true" data-feedback-state={good ? "success" : warn ? "warning" : "error"} className={`rounded-lg border p-3 text-sm ${cls}`}>{state.message}</p>;
}

export function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? <p id={id} aria-live="polite" aria-atomic="true" className="mt-1 text-sm text-red-700">{text}</p> : null;
}
export const fieldErrors = (s: { status: string; fieldErrors?: Record<string, string> }): Record<string, string> => (s.status === "error" && s.fieldErrors ? s.fieldErrors : {});

export function Empty({ children }: { children: ReactNode }) {
  return <div role="status" aria-live="polite" aria-atomic="true" data-feedback-state="empty" className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-700">{children}</div>;
}

export function ErrorState({ title, message, onRetry, retryLabel = "Try again", reference, children }: { title: string; message: string; onRetry: () => void; retryLabel?: string; reference?: string; children?: ReactNode }) {
  const titleId = useId();
  return (
    <section role="alert" aria-labelledby={titleId} aria-atomic="true" data-feedback-state="error" className="rounded-2xl border border-red-200 bg-red-50/70 p-6 text-red-950">
      <h1 id={titleId} className="text-xl font-bold">{title}</h1>
      <p className="mt-2 text-sm">{message}</p>
      {reference ? <p className="mt-1 text-xs text-red-900/80">Reference: {reference}</p> : null}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
          {retryLabel}
        </button>
        {children}
      </div>
    </section>
  );
}
