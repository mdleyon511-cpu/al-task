"use client";
import { useState } from "react";
type RequestState = "idle" | "sending" | "success" | "error";

export function SmtpTestButton({ recipientLabel }: { recipientLabel: string }) {
  const [state, setState] = useState<RequestState>("idle");
  const [message, setMessage] = useState("");
  async function runTest() {
    if (state === "sending") return;
    setState("sending");
    setMessage("");
    try {
      const response = await fetch("/api/admin/email/smtp-test", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "x-al-task-action": "smtp-test" },
      });
      const payload = await response.json().catch(() => null) as { message?: string } | null;
      if (!response.ok) throw new Error(payload?.message || "The SMTP test could not be completed. Please try again later.");
      setState("success");
      setMessage(payload?.message || "The SMTP server accepted the test message.");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "The SMTP test could not be completed.");
    }
  }
  const statusClass = state === "success"
    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
    : "border-rose-200 bg-rose-50 text-rose-900";
  return (
    <div className="flex flex-col items-start gap-3">
      <button
        type="button"
        onClick={() => void runTest()}
        disabled={state === "sending"}
        className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {state === "sending" ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" /> : (
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4">
            <path d="M2.5 5.5 10 11l7.5-5.5M3.5 4.5h13a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        {state === "sending" ? "Testing connection…" : "Send test email"}
      </button>
      <p className="text-xs leading-5 text-slate-500">One test message will be sent to your verified account address ({recipientLabel}). You can run another test after five minutes.</p>
      {message ? <p role={state === "success" ? "status" : "alert"} className={"w-full rounded-xl border px-4 py-3 text-sm " + statusClass}>{message}</p> : null}
    </div>
  );
}
