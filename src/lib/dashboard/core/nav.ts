// Navigation model + mobile-menu state. Pure module.
import { MODE_HOME, type Mode } from "./modes.ts";

export type IconName = "home" | "search" | "wallet" | "withdraw" | "user" | "megaphone" | "plus" | "support" | "shield" | "flag" | "trophy" | "trend";

export type NavItem = {
  id: string;
  label: string;
  /** null = feature belongs to a later phase: rendered disabled with a "Soon" badge, not linked. */
  href: string | null;
  icon: IconName;
};

export const NAV: Record<Mode, readonly NavItem[]> = {
  worker: [
    { id: "dashboard", label: "Dashboard", href: "/worker", icon: "home" },
    { id: "accounts", label: "Add Account", href: "/worker/accounts", icon: "plus" },
    { id: "find-tasks", label: "Find Tasks", href: "/worker/tasks", icon: "search" },
    { id: "my-tasks", label: "My Tasks", href: "/worker/my-tasks", icon: "home" },
    { id: "progress", label: "My Progress", href: "/worker/progress", icon: "trophy" },
    { id: "analytics", label: "Analytics", href: "/worker/analytics", icon: "trend" },
    { id: "withdraw", label: "Withdraw", href: "/worker/withdraw", icon: "withdraw" },
    { id: "support", label: "Support", href: "/worker/support", icon: "support" },
    { id: "appeals", label: "Account Appeals", href: "/account/appeals", icon: "shield" },
    { id: "report-account", label: "Report Account", href: "/account/report", icon: "flag" },
    { id: "help", label: "Help Center", href: "/account/help", icon: "search" },
    { id: "profile", label: "Profile", href: "/profile", icon: "user" },
  ],
  advertiser: [
    { id: "overview", label: "Overview", href: "/advertiser", icon: "home" },
    { id: "campaigns", label: "Campaigns", href: "/advertiser/campaigns", icon: "megaphone" },
    { id: "analytics", label: "Analytics", href: "/advertiser/analytics", icon: "trend" },
    { id: "pro", label: "Pro Campaigns", href: "/advertiser/pro", icon: "megaphone" },
    { id: "add-funds", label: "Add Funds", href: "/advertiser/add-funds", icon: "plus" },
    { id: "support", label: "Support", href: "/advertiser/support", icon: "support" },
    { id: "appeals", label: "Account Appeals", href: "/account/appeals", icon: "support" },
    { id: "report-account", label: "Report Account", href: "/account/report", icon: "support" },
    { id: "help", label: "Help Center", href: "/account/help", icon: "search" },
    { id: "profile", label: "Profile", href: "/profile", icon: "user" },
  ],
};

export function navFor(mode: Mode): readonly NavItem[] {
  return NAV[mode];
}

/** Active when the path equals the item's href or is below it (the dashboard roots match exactly). */
export function isActive(pathname: string, href: string | null): boolean {
  if (!href) return false;
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (href === MODE_HOME.worker || href === MODE_HOME.advertiser) return clean === href;
  return clean === href || clean.startsWith(href + "/");
}

/**
 * Mobile menu state is "the pathname the menu was opened on" (or null).
 * The menu is open only while the current path still equals it, so every
 * navigation closes it without an effect that sets state.
 */
export type MenuState = string | null;
export const isMenuOpen = (state: MenuState, pathname: string): boolean => state !== null && state === pathname;
export const toggleMenu = (state: MenuState, pathname: string): MenuState => (isMenuOpen(state, pathname) ? null : pathname);
export const closeMenu = (): MenuState => null;
export const menuKeyHandler = (state: MenuState, pathname: string, key: string): MenuState =>
  key === "Escape" && isMenuOpen(state, pathname) ? closeMenu() : state;

/** Elements that can take keyboard focus inside the mobile dialog (disabled items are <span>/disabled buttons, so they are skipped). */
export const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Focus trap for the open mobile menu. `active` = index of the focused element among the dialog's
 * focusable elements (-1 = focus is outside the dialog). Returns the index that must receive focus
 * instead of the browser's default Tab behaviour, or null when the default is fine (stays inside).
 *   Tab on the last element  -> first;  Shift+Tab on the first -> last;  focus outside -> first/last.
 */
export function cycleFocus(active: number, count: number, shift: boolean): number | null {
  if (count <= 0) return null;
  if (active < 0 || active >= count) return shift ? count - 1 : 0;
  if (!shift && active === count - 1) return 0;
  if (shift && active === 0) return count - 1;
  return null;
}
