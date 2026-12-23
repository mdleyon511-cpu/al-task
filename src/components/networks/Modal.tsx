"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { FOCUSABLE_SELECTOR, cycleFocus } from "@/lib/dashboard/core/nav";

/**
 * Accessible modal dialog (no dependency): role="dialog" + aria-modal, labelled by its title, focus moves in on
 * open, Tab / Shift+Tab are trapped (same cycleFocus helper as the Phase 04 mobile menu), Escape closes, focus
 * returns to the element that opened it (or to `fallbackFocusId` when that element no longer exists), and the
 * page behind does not scroll. Mount it only while open.
 */
/** Focusable AND actually focusable: hidden inputs (the forms carry one) and display:none controls are skipped. */
function focusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !(el instanceof HTMLInputElement && el.type === "hidden") && !el.hidden && el.getAttribute("aria-hidden") !== "true" && el.getClientRects().length > 0,
  );
}

export function Modal({ titleId, onClose, fallbackFocusId, children }: { titleId: string; onClose: () => void; fallbackFocusId?: string; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const items = focusables(panel.current);
    const first = items.find((item) => item.hasAttribute("data-autofocus")) ?? items[0];
    (first ?? panel.current)?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      const o = opener.current;
      if (o && o.isConnected) o.focus();
      else if (fallbackFocusId) document.getElementById(fallbackFocusId)?.focus();
    };
  }, [fallbackFocusId]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") { e.stopPropagation(); close.current(); return; }
    if (e.key !== "Tab" || !panel.current) return;
    const items = focusables(panel.current);
    if (items.length === 0) {
      e.preventDefault();
      panel.current?.focus();
      return;
    }
    const target = cycleFocus(items.indexOf(document.activeElement as HTMLElement), items.length, e.shiftKey);
    if (target !== null) { e.preventDefault(); items[target]?.focus(); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4" onKeyDown={onKeyDown}
      onMouseDown={(e) => { if (e.target === e.currentTarget) close.current(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
        {children}
      </div>
    </div>
  );
}
