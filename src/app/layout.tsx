import type { ReactNode } from "react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import { loadDocumentPreferences, loadPublicWebsiteSettings } from "@/lib/settings/public";
import { updatePreferredLanguageAction } from "@/app/(protected)/account/settings/actions";
import { LocaleProvider } from "@/components/i18n/LocaleProvider";
import { PublicSiteAnnouncement, PublicSiteFooter } from "@/components/site/PublicSiteChrome";
import { getCanonicalSiteOrigin } from "@/lib/seo/core";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const canonicalSiteOrigin = getCanonicalSiteOrigin();

export const metadata: Metadata = {
  metadataBase: canonicalSiteOrigin ? new URL(canonicalSiteOrigin) : undefined,
  title: {
    default: "AL Task",
    template: "%s | AL Task",
  },
  description: "AL Task is a human-reviewed social media task marketplace for workers and advertisers.",
  ...(canonicalSiteOrigin ? { alternates: { canonical: "/" } } : {}),
  openGraph: {
    type: "website",
    siteName: "AL Task",
    title: "AL Task",
    description: "AL Task is a human-reviewed social media task marketplace for workers and advertisers.",
    ...(canonicalSiteOrigin ? { url: canonicalSiteOrigin } : {}),
    locale: "en_US",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={geistSans.variable + " " + geistMono.variable + " h-full antialiased"}>
      <body className="min-h-full flex flex-col">
        <Suspense fallback={<div className="min-h-screen bg-slate-50" aria-hidden="true" />}>
          <RootBody>{children}</RootBody>
        </Suspense>
      </body>
    </html>
  );
}

/** Request-bound preferences stay inside Suspense so the root shell remains statically renderable. */
async function RootBody({ children }: { children: ReactNode }) {
  const [settings, cookieStore] = await Promise.all([
    loadPublicWebsiteSettings(),
    cookies(),
  ]);
  const displayPreferences = await loadDocumentPreferences(settings.website);
  const reducedMotion = cookieStore.get("al-task-reduced-motion")?.value === "1";

  return (
    <LocaleProvider
      locale={displayPreferences.language}
      saveLanguageAction={updatePreferredLanguageAction}
    >
      <div
        lang={displayPreferences.language}
        className="contents"
        data-reduced-motion={reducedMotion ? "true" : undefined}
        data-default-time-zone={displayPreferences.timeZone}
      >
        <PublicSiteAnnouncement settings={settings} />
        {children}
        <PublicSiteFooter settings={settings} />
      </div>
    </LocaleProvider>
  );
}
