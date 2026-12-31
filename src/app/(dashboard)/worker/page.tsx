import { Suspense } from "react";
import { connection } from "next/server";
import { AccountNotice, ActivityCard, Amount, ActionLink, PageSkeleton, ProfileCard, SectionError, StatCard, WalletCard, WeeklyChart } from "@/components/dashboard/parts";
import { WorkerProgressOverview } from "@/components/dashboard/WorkerProgress";
import { requireMode } from "@/lib/dashboard/access";
import { loadWorkerDashboard } from "@/lib/dashboard/core/data";
import { welcomeName } from "@/lib/dashboard/core/format";
import { formatUsd } from "@/lib/dashboard/core/money";
import { loadWorkerProgress } from "@/lib/tasks/core/progress-data";

export const metadata = { title: "Worker dashboard — AL Task" };

export default function WorkerDashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <WorkerDashboard />
    </Suspense>
  );
}

async function WorkerDashboard() {
  // This page depends on the signed-in request. Do not prerender auth/session reads.
  await connection();

  // Re-validated here as well: layouts are not re-run on every client navigation.
  const { db, userId, email } = await requireMode("worker", "/worker");
  const [d, progress] = await Promise.all([
    loadWorkerDashboard(db, userId),
    loadWorkerProgress(db),
  ]);
  const name = welcomeName(d.profile.status === "ok" ? d.profile.data?.username : null);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Welcome back, {name}</h1>
        <p className="mt-1 text-sm text-slate-600">Your worker overview. Figures come from your own wallet and task history.</p>
      </header>
      <AccountNotice profile={d.profile} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <WalletCard wallet={d.wallet} actions={<><ActionLink href="/worker/tasks" label="Find Tasks" /><ActionLink href="/worker/withdraw" label="Withdraw" /></>} />
        <ProfileCard profile={d.profile} email={email} />

        <StatCard title="Today's earnings" note="Task rewards credited since 00:00 UTC">
          {d.earnings.status === "error" ? <SectionError message={d.earnings.message} /> : (
            <><Amount>{formatUsd(d.earnings.data.todayUnits)}</Amount>{d.earnings.data.todayUnits === 0n ? <p className="text-sm text-slate-700">No earnings today yet.</p> : null}</>
          )}
        </StatCard>
        <StatCard title="Pending review" note="Submitted tasks waiting for review">
          {d.pending.status === "error" ? <SectionError message={d.pending.message} /> : (
            <><Amount>{formatUsd(d.pending.data.units)}</Amount><p className="text-sm text-slate-700">{d.pending.data.count === 0 ? "Nothing waiting for review." : `${d.pending.data.count} task${d.pending.data.count === 1 ? "" : "s"}${d.pending.data.truncated ? " or more" : ""}`}</p></>
          )}
        </StatCard>
        <StatCard title="Paid out" note="Total of completed withdrawals">
          {d.wallet.status === "error" ? <SectionError message={d.wallet.message} /> : d.wallet.data === null ? <Amount>—</Amount> : (
            <><Amount>{formatUsd(d.wallet.data.withdrawn)}</Amount>{d.wallet.data.withdrawn === 0n ? <p className="text-sm text-slate-700">No withdrawals yet.</p> : null}</>
          )}
        </StatCard>

        <WorkerProgressOverview progress={progress} />
        <WeeklyChart earnings={d.earnings} />
        <ActivityCard recent={d.recent} />
      </div>
    </div>
  );
}
