"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActive, navFor } from "@/lib/dashboard/core/nav";
import type { Mode } from "@/lib/dashboard/core/modes";
import { navigationLabel, translate } from "@/lib/i18n/core";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { Icon } from "./Icons";

const base = "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";

export function SidebarNav({ mode }: { mode: Mode }) {
  const pathname = usePathname();
  const locale = useLocale();
  return (
    <nav aria-label={translate(locale, mode === "worker" ? "workerNavigation" : "advertiserNavigation")}>
      <ul className="space-y-1">
        {navFor(mode).map((item) => {
          const label = navigationLabel(locale, mode, item.id, item.label);
          if (!item.href) {
            return (
              <li key={item.id}>
                <span aria-disabled="true" className={`${base} cursor-not-allowed text-slate-500`}>
                  <Icon name={item.icon} />
                  <span className="flex-1">{label}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{translate(locale, "soon")}</span>
                </span>
              </li>
            );
          }
          const active = isActive(pathname, item.href);
          return (
            <li key={item.id}>
              <Link href={item.href} aria-current={active ? "page" : undefined} className={`${base} ${active ? "bg-indigo-50 text-indigo-800" : "text-slate-700 hover:bg-slate-100"}`}>
                <Icon name={item.icon} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
