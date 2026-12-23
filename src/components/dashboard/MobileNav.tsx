"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { closeMenu, cycleFocus, FOCUSABLE_SELECTOR, isMenuOpen, menuKeyHandler, toggleMenu, type MenuState } from "@/lib/dashboard/core/nav";
import { useLocale } from "@/components/i18n/LocaleProvider";
import { translate } from "@/lib/i18n/core";
import { Icon } from "./Icons";

/**
 * Top bar + slide-over menu for screens below `lg`. The menu content (mode switch,
 * navigation, sign out) is rendered on the server and passed in as children.
 * State = the path the menu was opened on, so any navigation closes it (see core/nav.ts).
 * Keyboard: while open, Tab / Shift+Tab cycle inside the dialog (focus trap), Escape closes,
 * and focus returns to the menu button whenever the menu closes.
 */
export function MobileNav({ brand, children }: { brand: ReactNode; children: ReactNode }) {
  const pathname = usePathname();
  const locale = useLocale();
  const [state, setState] = useState<MenuState>(closeMenu());
  const open = isMenuOpen(state, pathname);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (open) closeRef.current?.focus();
    else if (wasOpen.current) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") {
        setState((s) => menuKeyHandler(s, pathname, e.key));
        return;
      }
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (item) => !(item instanceof HTMLInputElement && item.type === "hidden")
          && !item.hidden
          && item.getAttribute("aria-hidden") !== "true"
          && item.getClientRects().length > 0,
      );
      if (items.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const target = cycleFocus(items.indexOf(document.activeElement as HTMLElement), items.length, e.shiftKey);
      if (target !== null) {
        e.preventDefault();
        items[target].focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, pathname]);

  return (
    <div className="sticky top-0 z-30 lg:hidden">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2">
        {brand}
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setState((s) => toggleMenu(s, pathname))}
          className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
        >
          <Icon name="menu" />
          <span className="sr-only">{translate(locale, "openMenu")}</span>
        </button>
      </div>
      <div hidden={!open}>
        <div className="fixed inset-0 z-40 cursor-default bg-slate-900/40" onClick={() => setState(closeMenu())} aria-hidden="true" />
        <div ref={dialogRef} id="mobile-menu" role="dialog" aria-modal="true" aria-label={translate(locale, "menu")} aria-describedby="mobile-menu-description" tabIndex={-1} className="fixed inset-y-0 left-0 z-50 flex w-80 max-w-[min(20rem,calc(100vw-1rem))] flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-contain bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl">
          <button ref={closeRef} type="button" onClick={() => setState(closeMenu())} className="self-end inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
            <Icon name="close" />
            <span className="sr-only">{translate(locale, "closeMenu")}</span>
          </button>
          <p id="mobile-menu-description" className="sr-only">{translate(locale, "menu")}</p>
          {children}
        </div>
      </div>
    </div>
  );
}
