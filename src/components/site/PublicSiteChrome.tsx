import Image from "next/image";
import Link from "next/link";
import { LanguageSwitcher } from "@/components/i18n/LanguageSwitcher";
import { LocalizedText } from "@/components/i18n/LocalizedText";
import type { WebsiteSettings } from "@/lib/settings/website";

export function PublicSiteAnnouncement({ settings }: { settings: WebsiteSettings }) {
  const notice = settings.announcement;
  if (!notice.enabled || !notice.title || !notice.message) return null;

  return (
    <aside aria-label="Public announcement" className="border-b border-indigo-200 bg-indigo-50 text-indigo-950">
      <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{notice.title}</p>
          <p className="mt-0.5 text-sm leading-5 text-indigo-900">{notice.message}</p>
        </div>
        {notice.linkLabel && notice.linkUrl ? (
          notice.linkUrl.startsWith("https://")
            ? <a href={notice.linkUrl} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex w-fit shrink-0 items-center rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100">{notice.linkLabel}</a>
            : <Link href={notice.linkUrl} className="inline-flex w-fit shrink-0 items-center rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100">{notice.linkLabel}</Link>
        ) : null}
      </div>
    </aside>
  );
}

export function PublicSiteFooter({ settings }: { settings: WebsiteSettings }) {
  const support = settings.support;
  return (
    <footer className="mt-auto border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-7 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          {settings.logoReference ? <Image src={settings.logoReference} alt="" width={42} height={42} unoptimized className="h-10 w-10 shrink-0 object-contain" /> : null}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">{settings.platformName}</p>
            <p className="mt-0.5 max-w-xl text-xs leading-5 text-slate-500">{settings.website.description}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 text-xs text-slate-600">
          <LanguageSwitcher />
          <Link href="/support" className="transition-colors hover:text-indigo-700">
            <LocalizedText id="supportNav" />
          </Link>
          {support.email ? <a className="transition-colors hover:text-indigo-700" href={`mailto:${support.email}`}><LocalizedText id="supportEmailLink" /></a> : null}
          {support.website ? (
            support.website.startsWith("https://")
              ? <a className="transition-colors hover:text-indigo-700" href={support.website} target="_blank" rel="noopener noreferrer nofollow"><LocalizedText id="supportExternalLink" /></a>
              : <Link className="transition-colors hover:text-indigo-700" href={support.website}><LocalizedText id="supportExternalLink" /></Link>
          ) : null}
          {support.message ? <span className="max-w-sm">{support.message}</span> : null}
        </div>
      </div>
    </footer>
  );
}
