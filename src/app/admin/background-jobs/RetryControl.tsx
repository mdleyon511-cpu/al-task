"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type RetryControlProps = {
  itemId: string;
  kind: "job" | "cleanup";
};

export default function RetryControl({ itemId, kind }: RetryControlProps) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    setIsPending(true);
    setMessage("");
    setIsSuccess(false);
    try {
      const response = await fetch("/api/admin/background-jobs/retry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-al-task-action": "background-job-retry",
        },
        body: JSON.stringify({ itemId, kind, reason }),
      });
      const payload = await response.json().catch(() => null) as { message?: string } | null;
      if (!response.ok) {
        setMessage(payload?.message ?? "The retry could not be queued. Refresh the page and check the item.");
        return;
      }
      setReason("");
      setMessage(payload?.message ?? "Retry queued.");
      setIsSuccess(true);
      router.refresh();
    } catch {
      setMessage("The retry request could not reach the server. Check your connection and try again.");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <details className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-indigo-800">Retry with an audit reason</summary>
      <form onSubmit={submit} className="mt-3 space-y-2">
        <label className="block text-xs font-medium text-slate-700">
          Why is this safe to retry? (8–500 characters)
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
            minLength={8}
            maxLength={500}
            rows={2}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
          />
        </label>
        <button
          type="submit"
          disabled={isPending}
          className="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
        >
          {isPending ? "Queueing…" : "Queue one retry"}
        </button>
        {message ? <p role={isSuccess ? "status" : "alert"} className="text-xs text-slate-700" aria-live="polite">{message}</p> : null}
      </form>
    </details>
  );
}
