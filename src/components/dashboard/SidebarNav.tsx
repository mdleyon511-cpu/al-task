"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActive, navFor } from "@/lib/dashboard/core/nav";
import type { Mode } from "@/lib/dashboard/core/modes";
import { Icon } from "./Icons";

const base = "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600";

export function SidebarNav({ mode }: { mode: Mode }) {
  const pathname = usePathname();
  return (
    <nav aria-label={`${mode === "worker" ? "Worker" : "Advertiser"} navigation`}>
      <ul className="space-y-1">
        {navFor(mode).map((item) => {
          if (!item.href) {
            // Later-phase feature: visible, clearly disabled, not a link.
            return (
              <li key={item.id}>
                <span aria-disabled="true" className={`${base} cursor-not-allowed text-slate-500`}>
                  <Icon name={item.icon} />
                  <span className="flex-1">{item.label}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Soon</span>
                </span>
              </li>
            );
          }
          const active = isActive(pathname, item.href);
          return (
            <li key={item.id}>
              <Link href={item.href} aria-current={active ? "page" : undefined} className={`${base} ${active ? "bg-indigo-50 text-indigo-800" : "text-slate-700 hover:bg-slate-100"}`}>
                <Icon name={item.icon} />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
