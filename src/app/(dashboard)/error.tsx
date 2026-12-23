"use client";

import Link from "next/link";
import { ErrorState } from "@/components/phase06/ui";

// Error boundary for dashboards. Never render the raw error message; it may contain internals.
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <ErrorState
        title="Something went wrong"
        message="We could not load this page. Your data is safe. Please try again."
        reference={error.digest}
        onRetry={reset}
      >
        <Link href="/account" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
          Back to account
        </Link>
      </ErrorState>
    </main>
  );
}
