import type { ReactNode } from "react";
import { logoutAction } from "@/app/(auth)/actions";
import { MODE_HOME, type Mode } from "@/lib/dashboard/core/modes";
import { Brand } from "./Brand";
import { MobileNav } from "./MobileNav";
import { NotificationBell } from "./NotificationBell";
import { ModeSwitcher } from "./ModeSwitcher";
import { SidebarNav } from "./SidebarNav";

function PanelContent({ mode, held, email }: { mode: Mode; held: readonly Mode[]; email: string }) {
  return (
    <>
      <ModeSwitcher current={mode} held={held} />
      <SidebarNav mode={mode} />
      <div className="mt-auto space-y-2 border-t border-slate-200 pt-4">
        <p className="truncate text-xs text-slate-600" title={email}>{email}</p>
        <form action={logoutAction}>
          <button type="submit" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
            Sign out
          </button>
        </form>
      </div>
    </>
  );
}

/** Authenticated layout: sidebar on desktop (lg+), top bar + slide-over menu below. */
export function DashboardShell({ mode, held, email, unread = 0, children }: { mode: Mode; held: readonly Mode[]; email: string; unread?: number; children: ReactNode }) {
  const home = MODE_HOME[mode];
  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:shadow">Skip to content</a>
      <aside className="hidden border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:gap-4 lg:overflow-y-auto lg:p-4">
        <Brand href={home} className="h-12" />
        <PanelContent mode={mode} held={held} email={email} />
      </aside>
      <div className="min-w-0">
        <MobileNav brand={<Brand href={home} />}>
          <PanelContent mode={mode} held={held} email={email} />
        </MobileNav>
        <main id="main" className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mb-4 flex justify-end"><NotificationBell unread={unread} /></div>
          {children}
        </main>
      </div>
    </div>
  );
}

export function ShellSkeleton() {
  return (
    <div className="min-h-dvh bg-slate-50 lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]" aria-busy="true">
      <div className="hidden border-r border-slate-200 bg-white lg:block" />
      <div className="space-y-4 px-4 py-6 sm:px-6 lg:px-8">
        <span className="sr-only" role="status">Loading dashboard…</span>
        <div className="h-8 w-64 animate-pulse rounded bg-slate-200" />
        <div className="h-40 animate-pulse rounded-2xl bg-slate-200" />
      </div>
    </div>
  );
}
