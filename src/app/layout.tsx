import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import { loadDocumentPreferences, loadPublicWebsiteSettings } from "@/lib/settings/public";
import { PublicSiteAnnouncement, PublicSiteFooter } from "@/components/site/PublicSiteChrome";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const settings = await loadPublicWebsiteSettings();
  return {
    title: {
      default: settings.platformName,
      template: \`%s | \${settings.platformName}\`,
    },
    description: settings.website.description,
    icons: { icon: settings.logoReference },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const settings = await loadPublicWebsiteSettings();
  const displayPreferences = await loadDocumentPreferences(settings.website);
  return (
    <html lang={displayPreferences.language} className={\`\${geistSans.variable} \${geistMono.variable} h-full antialiased\`}>
      <body className="min-h-full flex flex-col">
        <Suspense fallback={children}>
          <RootBody settings={settings} timeZone={displayPreferences.timeZone}>{children}</RootBody>
        </Suspense>
      </body>
    </html>
  );
}

async function RootBody({
  children,
  settings,
  timeZone,
}: {
  children: ReactNode;
  settings: Awaited<ReturnType<typeof loadPublicWebsiteSettings>>;
  timeZone: string;
}) {
  const cookieStore = await cookies();
  const reducedMotion = cookieStore.get("al-task-reduced-motion")?.value === "1";

  return (
    <div className="contents" data-reduced-motion={reducedMotion ? "true" : undefined} data-default-time-zone={timeZone}>
      <PublicSiteAnnouncement settings={settings} />
      {children}
      <PublicSiteFooter settings={settings} />
    </div>
  );
}
