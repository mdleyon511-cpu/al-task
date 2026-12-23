import Link from "next/link";
import { LocalizedText } from "@/components/i18n/LocalizedText";

export function NotificationBell({ unread }: { unread: number }) {
  const shown = unread > 99 ? "99+" : String(unread);
  return (
    <Link href="/account/notifications"
      aria-label={unread > 0 ? undefined : "Notifications"}
      className="relative inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>
      <LocalizedText id="notifications" fallback="Notifications" />
      {unread > 0 ? (
        <>
          <span className="rounded-full bg-indigo-600 px-1.5 text-xs font-bold text-white">{shown}</span>
          <span className="sr-only"><LocalizedText id="notificationsUnread" fallback="Notifications — {count} unread" values={{ count: unread }} /></span>
        </>
      ) : null}
    </Link>
  );
}
