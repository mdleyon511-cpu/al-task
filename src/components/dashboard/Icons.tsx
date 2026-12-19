import type { ReactNode } from "react";
import type { IconName } from "@/lib/dashboard/core/nav";

type Extra = "menu" | "close" | "clock" | "trend" | "lock" | "alert";
const PATHS: Record<IconName | Extra, ReactNode> = {
  home: <path d="M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>,
  wallet: <path d="M3 7a2 2 0 012-2h13v4M3 7v11a2 2 0 002 2h15a1 1 0 001-1v-9a1 1 0 00-1-1H5a2 2 0 01-2-2M16 14h2" />,
  withdraw: <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" /></>,
  megaphone: <path d="M3 11v2a1 1 0 001 1h2l5 4V6L6 10H4a1 1 0 00-1 1zM15 9a4 4 0 010 6M18 6a8 8 0 010 12" />,
  support: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 114 2c-.8.6-1.5 1-1.5 2M12 17h.01" /></>,
  plus: <><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  trend: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />,
  lock: <path d="M5 11h14v10H5zM8 11V8a4 4 0 018 0v3" />,
  alert: <path d="M12 3l10 18H2zM12 10v5M12 18h.01" />,
  shield: <path d="M12 3l8 3v5c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6zM9 12l2 2 4-4" />,
  flag: <path d="M5 21V4m0 0c4-3 7 3 11 0l3 1v9l-3-1c-4 3-7-3-11 0" />,
  trophy: <><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0V4z" /><path d="M7 6H4v2a4 4 0 004 4M17 6h3v2a4 4 0 01-4 4" /></>
};

/** Decorative inline icon (own simple paths; no icon package needed). Always aria-hidden. */
export function Icon({ name, className = "h-5 w-5" }: { name: IconName | Extra; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
