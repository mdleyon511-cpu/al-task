import Link from "next/link";
import { SectionError } from "@/components/dashboard/parts";
import { formatWhen } from "@/lib/dashboard/core/format";
import { formatUsd } from "@/lib/dashboard/core/money";
import type { Section } from "@/lib/dashboard/core/data";
import type { AchievementHistoryItem } from "@/lib/tasks/core/achievements";
import type {
  EarningsMilestoneProgress,
  TaskMilestoneProgress,
  WorkerProgress,
} from "@/lib/tasks/core/progress";

const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const UNIT = 100_000_000n;

function formatPercent(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div
      className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
    >
      <div
        className="h-full rounded-full bg-indigo-600 transition-[width] duration-500"
        style={{ width: `${value}%` }}
      />
    </div>
  );
}

function firstOpen<T extends { progressPercent: number }>(items: T[]): T | null {
  return items.find((item) => item.progressPercent < 100) ?? items.at(-1) ?? null;
}

function TaskMilestoneCard({ item }: { item: TaskMilestoneProgress }) {
  return (
    <article className="rounded-xl border border-slate-200 p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold text-slate-900">{item.name}</h3>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-700">{formatPercent(item.progressPercent)}%</span>
      </div>
      {item.description ? <p className="mt-1 text-sm text-slate-600">{item.description}</p> : null}
      <p className="mt-3 text-sm text-slate-700">
        {item.current.toLocaleString("en-US")} / {item.threshold.toLocaleString("en-US")} approved tasks
      </p>
      <ProgressBar value={item.progressPercent} label={`${item.name} progress`} />
      <p className="mt-2 text-xs text-slate-600">
        {item.remaining === 0 ? "Milestone reached" : `${item.remaining.toLocaleString("en-US")} more approved task${item.remaining === 1 ? "" : "s"} to go`}
      </p>
    </article>
  );
}

function EarningsMilestoneCard({ item }: { item: EarningsMilestoneProgress }) {
  return (
    <article className="rounded-xl border border-slate-200 p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold text-slate-900">{item.name}</h3>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-700">{formatPercent(item.progressPercent)}%</span>
      </div>
      {item.description ? <p className="mt-1 text-sm text-slate-600">{item.description}</p> : null}
      <p className="mt-3 text-sm text-slate-700">
        {formatUsd(item.currentUnits)} / {formatUsd(item.thresholdUnits)}
      </p>
      <ProgressBar value={item.progressPercent} label={`${item.name} progress`} />
      <p className="mt-2 text-xs text-slate-600">
        {item.remainingUnits === 0n ? "Milestone reached" : `${formatUsd(item.remainingUnits)} more in credited task rewards to go`}
      </p>
    </article>
  );
}

function ProgressStats({ data }: { data: WorkerProgress }) {
  const stats = [
    { label: "Tasks submitted", value: data.totalSubmitted.toLocaleString("en-US") },
    { label: "Approved tasks", value: data.approvedTasks.toLocaleString("en-US") },
    { label: "Rejected tasks", value: data.rejectedTasks.toLocaleString("en-US") },
    { label: "Awaiting review", value: data.awaitingReview.toLocaleString("en-US") },
    { label: "Approval rate", value: data.approvalRatePercent === null ? "—" : `${formatPercent(data.approvalRatePercent)}%` },
    { label: "Lifetime task rewards", value: formatUsd(data.lifetimeEarningsUnits) },
  ];
  return (
    <section aria-label="Progress summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
      {stats.map((stat) => (
        <div key={stat.label} className={card}>
          <p className="text-sm text-slate-600">{stat.label}</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900">{stat.value}</p>
        </div>
      ))}
    </section>
  );
}

export function WorkerProgressOverview({ progress }: { progress: Section<WorkerProgress> }) {
  const nextTask = progress.status === "ok" ? firstOpen(progress.data.taskMilestones) : null;
  const nextEarnings = progress.status === "ok" ? firstOpen(progress.data.earningsMilestones) : null;

  return (
    <section className={`${card} sm:col-span-2 lg:col-span-3`} aria-labelledby="worker-progress-overview">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="worker-progress-overview" className="text-base font-semibold text-slate-900">Your progress</h2>
          <p className="mt-1 text-sm text-slate-600">Track approved tasks, credited rewards and achievement goals.</p>
        </div>
        <Link href="/worker/progress" className="text-sm font-semibold text-indigo-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
          View all progress
        </Link>
      </div>
      <div className="mt-4">
        {progress.status === "error" ? <SectionError message={progress.message} /> : (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs text-slate-600">Approved tasks</p>
                <p className="mt-1 text-xl font-bold text-slate-900">{progress.data.approvedTasks.toLocaleString("en-US")}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs text-slate-600">Submitted tasks</p>
                <p className="mt-1 text-xl font-bold text-slate-900">{progress.data.totalSubmitted.toLocaleString("en-US")}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs text-slate-600">Lifetime task rewards</p>
                <p className="mt-1 text-xl font-bold text-slate-900">{formatUsd(progress.data.lifetimeEarningsUnits)}</p>
              </div>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {nextTask ? (
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">Next task milestone</p>
                  <TaskMilestoneCard item={nextTask} />
                </div>
              ) : null}
              {nextEarnings ? (
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">Next earnings milestone</p>
                  <EarningsMilestoneCard item={nextEarnings} />
                </div>
              ) : null}
              {progress.data.taskMilestones.length === 0 && progress.data.earningsMilestones.length === 0 ? (
                <p className="text-sm text-slate-600">No active milestones are available right now.</p>
              ) : null}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function HistoryCard({ item }: { item: AchievementHistoryItem }) {
  const revoked = item.status === "revoked";
  const threshold = item.achievementType === "tasks_completed"
    ? `${new Intl.NumberFormat("en-US").format(item.thresholdUnits / UNIT)} approved tasks`
    : formatUsd(item.thresholdUnits);

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-slate-900">{item.name}</h3>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${revoked ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-900"}`}>
            {revoked ? "Revoked" : "Earned"}
          </span>
        </div>
        {item.description ? <p className="mt-1 text-sm text-slate-600">{item.description}</p> : null}
        <p className="mt-2 text-xs text-slate-600">
          {item.achievementType === "tasks_completed" ? "Task milestone" : "Earnings milestone"} · Goal: {threshold}
        </p>
      </div>
      <div className="shrink-0 text-sm text-slate-600 sm:text-right">
        <p>Earned {formatWhen(item.earnedAt)}</p>
        {item.revokedAt ? <p className="mt-1">Revoked {formatWhen(item.revokedAt)}</p> : null}
      </div>
    </li>
  );
}

export function WorkerProgressPageView({
  progress,
  history,
}: {
  progress: Section<WorkerProgress>;
  history: Section<AchievementHistoryItem[]>;
}) {
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Your progress</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Your task statistics, lifetime credited rewards and achievement history. Only approved tasks count toward task milestones.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/worker/analytics" className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
            View analytics
          </Link>
          <Link href="/worker/my-tasks" className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
            View my tasks
          </Link>
        </div>
      </header>

      {progress.status === "error" ? <SectionError message={progress.message} /> : (
        <>
          <ProgressStats data={progress.data} />
          <section className="space-y-3" aria-labelledby="task-milestones-heading">
            <div>
              <h2 id="task-milestones-heading" className="text-lg font-semibold text-slate-900">Task milestones</h2>
              <p className="mt-1 text-sm text-slate-600">Progress uses paid task submissions only.</p>
            </div>
            {progress.data.taskMilestones.length === 0
              ? <p className={`${card} text-sm text-slate-600`}>No active task milestones are available right now.</p>
              : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{progress.data.taskMilestones.map((item) => <TaskMilestoneCard key={item.id} item={item} />)}</div>}
          </section>

          <section className="space-y-3" aria-labelledby="earnings-milestones-heading">
            <div>
              <h2 id="earnings-milestones-heading" className="text-lg font-semibold text-slate-900">Earnings milestones</h2>
              <p className="mt-1 text-sm text-slate-600">Only credited worker task rewards count. Deposits and balance adjustments are excluded.</p>
            </div>
            {progress.data.earningsMilestones.length === 0
              ? <p className={`${card} text-sm text-slate-600`}>No active earnings milestones are available right now.</p>
              : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{progress.data.earningsMilestones.map((item) => <EarningsMilestoneCard key={item.id} item={item} />)}</div>}
          </section>
        </>
      )}

      <section className="space-y-3" aria-labelledby="achievement-history-heading">
        <div>
          <h2 id="achievement-history-heading" className="text-lg font-semibold text-slate-900">Achievement history</h2>
          <p className="mt-1 text-sm text-slate-600">Earned and revoked milestones stay in your history, even when a milestone is no longer active.</p>
        </div>
        {history.status === "error" ? <SectionError message={history.message} /> : history.data.length === 0 ? (
          <div className={`${card} text-sm text-slate-600`}>
            You have not earned an achievement yet. Keep completing tasks to make progress toward your first milestone.
          </div>
        ) : (
          <ul className="space-y-3">{history.data.map((item) => <HistoryCard key={item.userAchievementId} item={item} />)}</ul>
        )}
      </section>
    </div>
  );
}
