import { Suspense, type ReactNode } from "react";
import { ModeShell } from "@/components/dashboard/ModeShell";
import { ShellSkeleton } from "@/components/dashboard/DashboardShell";

export default function WorkerLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <ModeShell mode="worker">{children}</ModeShell>
    </Suspense>
  );
}
