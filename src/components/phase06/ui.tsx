"use client";

import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";
import type { ActionState } from "@/lib/common/core/flow";

export const inputCls = "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";
export const cardCls = "min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";

export function SubmitButton({ children, pending: pendingLabel = "Working…", tone = "primary", disabled = false }: { children: ReactNode; pending?: string; tone?: "primary" | "danger" | "neutral"; disabled?: boolean }) {
  const { pending } = useFormStatus();
  const color = tone === "danger" ? "bg-red-600 hover:bg-red-700 focus-visible:ring-red-600" : tone === "neutral" ? "bg-slate-700 hover:bg-slate-800 focus-visible:ring-slate-700" : "bg-indigo-600 hover:bg-indigo-700 focus-visible:ring-indigo-600";
  return (
    <button type="submit" disabled={pending || disabled} aria-disabled={pending || disabled} className={`inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${color}`}>
      {pending ? pendingLabel : children}
    </button>
  );
}

export function Message({ state }: { state: ActionState<unknown> | { status: string; message?: string } }) {
  if (state.status === "idle" || !("message" in state) || !state.message) return null;
  const good = state.status === "success" || state.status === "verified";
  const warn = state.status === "retry" || state.status === "manual_review";
  const cls = good ? "border-emerald-300 bg-emerald-50 text-emerald-900" : warn ? "border-amber-300 bg-amber-50 text-amber-900" : "border-red-300 bg-red-50 text-red-900";
  return <p role={good ? "status" : "alert"} className={`rounded-lg border p-3 text-sm ${cls}`}>{state.message}</p>;
}

export function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? <p id={id} className="mt-1 text-xs text-red-700">{text}</p> : null;
}
export const fieldErrors = (s: { status: string; fieldErrors?: Record<string, string> }): Record<string, string> => (s.status === "error" && s.fieldErrors ? s.fieldErrors : {});

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-700">{children}</div>;
}
