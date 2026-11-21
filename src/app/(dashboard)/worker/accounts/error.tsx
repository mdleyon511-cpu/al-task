"use client";

export default function AccountsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="rounded-2xl border border-red-300 bg-red-50 p-6 text-sm text-red-900">
      <h1 className="text-lg font-bold">Accounts could not be loaded</h1>
      <p className="mt-1">Something went wrong on our side. Your data is safe. Please try again.</p>
      <button type="button" onClick={reset} className="mt-3 rounded-lg bg-red-800 px-4 py-2 font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-red-800 focus-visible:ring-offset-2">Try again</button>
    </div>
  );
}
