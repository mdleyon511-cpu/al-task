import type { ReactNode } from "react";
import { requireMode } from "@/lib/dashboard/access";
import { MODE_HOME, type Mode } from "@/lib/dashboard/core/modes";
import { unreadCount } from "@/lib/notifications/unread";
import { DashboardShell } from "./DashboardShell";
import { loadDashboardChromeData, loadProfile } from "@/lib/dashboard/core/data";

/** Async server component: validates the mode on the server, then renders the shell. Use inside <Suspense>. */
export async function ModeShell({ mode, children }: { mode: Mode; children: ReactNode }) {
  const { modes, email, db, userId } = await requireMode(mode, MODE_HOME[mode]);
  const { unread, profile } = await loadDashboardChromeData(
    () => unreadCount(db as unknown as Parameters<typeof unreadCount>[0]),
    () => loadProfile(db, userId),
  );
  const accountStatus = profile.status === "ok" ? profile.data?.accountStatus : undefined;
  return <DashboardShell mode={mode} held={modes} email={email} unread={unread} accountStatus={accountStatus}>{children}</DashboardShell>;
}
