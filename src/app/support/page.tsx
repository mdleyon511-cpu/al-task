import Link from "next/link";
import type { Metadata } from "next";
import { LocalizedText } from "@/components/i18n/LocalizedText";
import { loadPublicWebsiteSettings } from "@/lib/settings/public";

export const metadata: Metadata = {
  title: "Support",
  description: "Find the official AL Task support contact options.",
};

export default async function SupportPage() {
  const settings = await loadPublicWebsiteSettings();
  const support = settings.support;
  const hasContact = Boolean(support.email || support.website);

  return (
    <main id="main-content" className="min-h-[65vh] bg-slate-50 px-4 py-14 text-slate-950 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-3xl">
        <Link href="/" className="text-sm font-semibold text-indigo-700 transition-colors hover:text-indigo-900">
          ← <LocalizedText id="supportBackHome" />
        </Link>

        <section className="mt-7 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-600">AL TASK</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
            <LocalizedText id="supportTitle" />
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600 sm:text-base">
            <LocalizedText id="supportDescription" />
          </p>

          {support.message ? (
            <p className="mt-6 rounded-2xl bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-700">
              {support.message}
            </p>
          ) : null}

          <div className="mt-7 grid gap-4 sm:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                <LocalizedText id="supportEmailLabel" />
              </h2>
              {support.email ? (
                <a
                  href={`mailto:${support.email}`}
                  className="mt-2 inline-block break-all text-sm font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-4 hover:text-indigo-900"
                >
                  {support.email}
                </a>
              ) : (
                <p className="mt-2 text-sm leading-6 text-slate-500">
                  <LocalizedText id="supportNotConfigured" />
                </p>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                <LocalizedText id="supportWebsiteLabel" />
              </h2>
              {support.website ? (
                support.website.startsWith("https://") ? (
                  <a
                    href={support.website}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="mt-2 inline-block break-all text-sm font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-4 hover:text-indigo-900"
                  >
                    {support.website}
                  </a>
                ) : (
                  <Link
                    href={support.website}
                    className="mt-2 inline-block break-all text-sm font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-4 hover:text-indigo-900"
                  >
                    {support.website}
                  </Link>
                )
              ) : (
                <p className="mt-2 text-sm leading-6 text-slate-500">
                  <LocalizedText id="supportNotConfigured" />
                </p>
              )}
            </section>
          </div>

          {!hasContact ? (
            <p role="status" className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
              <LocalizedText id="supportPendingNotice" />
            </p>
          ) : null}
        </section>
      </div>
    </main>
  );
}
