import Link from "next/link";
import { loadPublicWebsiteSettings } from "@/lib/settings/public";

export default async function MaintenancePage() {
  const settings = await loadPublicWebsiteSettings();
  return (
    <main className="flex min-h-[75vh] flex-1 items-center justify-center bg-slate-50 px-4 py-16">
      <section className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-sm sm:p-10">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7" stroke="currentColor" strokeWidth="1.7">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M10.3 3.8 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0Z" />
          </svg>
        </div>
        <p className="mt-5 text-xs font-semibold uppercase tracking-[0.16em] text-amber-700">Scheduled maintenance</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">{settings.platformName} is being updated</h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-slate-600">{settings.maintenance.message}</p>
        <p className="mt-6 text-xs text-slate-500">Please check back shortly. Administrator access remains available.</p>
        <Link href="/login" className="mt-6 inline-flex items-center justify-center rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50">Administrator sign in</Link>
      </section>
    </main>
  );
}
