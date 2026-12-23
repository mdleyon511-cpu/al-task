import { requireAdmin } from "@/lib/admin/server";
import { AdminShell } from "@/components/phase06/AdminView";
import { cardCls } from "@/components/phase06/ui";
import { retryBackgroundJob, retryTemporaryFileCleanup } from "./actions";

export const metadata = {
  title: "Background Jobs & Recovery — AL Task Admin",
  robots: { index: false, follow: false },
};

type JobHealth = {
  job_key: string; description: string; enabled: boolean;
  max_attempts: number; batch_size: number; timeout_seconds: number;
  pending: number; running: number; failed: number; dead_letter: number;
  active_leases: number; expired_leases: number;
  oldest_due_pending_at: string | null; last_success_at: string | null;
};
type QueueHealth = {
  pending: number; pending_due: number; running: number;
  active_leases: number; expired_leases: number; failed: number;
  dead_letter: number; oldest_due_at: string | null; queue_lag_seconds: number;
};
type AttemptHealth = {
  total: number; succeeded: number; retry_scheduled: number;
  failed: number; dead_letter: number; lease_expired: number;
};
type FailureRow = {
  id: string; job_key: string; status: string; job_enabled: boolean;
  attempt_count: number; max_attempts: number; manual_retry_count: number;
  last_error_code: string | null; last_error_at: string | null;
  created_at: string; finished_at: string | null;
};
type CleanupHealth = {
  pending: number; pending_due: number; processing: number;
  active_leases: number; expired_leases: number; dead_letter: number;
  oldest_due_at: string | null;
};
type CleanupFailure = {
  id: string; status: string; attempt_count: number; max_attempts: number;
  manual_retry_count: number; last_error_code: string | null;
  created_at: string; completed_at: string | null; cleanup_job_enabled: boolean;
};
type HealthSnapshot = {
  generated_at: string; jobs: JobHealth[]; queue: QueueHealth;
  attempts_24h: AttemptHealth; recent_failures: FailureRow[];
  cleanup: CleanupHealth; cleanup_dead_letters: CleanupFailure[];
};
type SearchParams = { retry?: string };

function objectOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}
function readSnapshot(value: unknown): HealthSnapshot | null {
  const record = objectOrNull(value);
  if (!record || !Array.isArray(record.jobs) || !objectOrNull(record.queue)
      || !objectOrNull(record.attempts_24h) || !Array.isArray(record.recent_failures)
      || !objectOrNull(record.cleanup) || !Array.isArray(record.cleanup_dead_letters)) return null;
  return record as unknown as HealthSnapshot;
}
function dateLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka",
  }).format(parsed);
}
function count(value: number | null | undefined): string {
  return Number.isFinite(value) ? new Intl.NumberFormat("en-US").format(Number(value)) : "0";
}
function durationLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "No due backlog";
  if (seconds < 60) return `${Math.floor(seconds)} sec`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  return `${Math.floor(seconds / 3600)} hr ${Math.floor((seconds % 3600) / 60)} min`;
}
function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className={`${cardCls} min-h-28`}>
    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">{value}</p>
    {note ? <p className="mt-1 text-xs text-slate-500">{note}</p> : null}
  </div>;
}
function RetryForm({ id, cleanup = false }: { id: string; cleanup?: boolean }) {
  return (
    <details className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-indigo-800">Retry with an audit reason</summary>
      <form action={cleanup ? retryTemporaryFileCleanup : retryBackgroundJob} className="mt-3 space-y-2">
        <input type="hidden" name={cleanup ? "cleanupId" : "runId"} value={id} />
        <label className="block text-xs font-medium text-slate-700">
          Why is this safe to retry? (8–500 characters)
          <textarea name="reason" required minLength={8} maxLength={500} rows={2}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600" />
        </label>
        <button type="submit" className="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2">
          Queue one retry
        </button>
      </form>
    </details>
  );
}

async function BackgroundJobsContent({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase, permissions, email } = await requireAdmin("background-jobs", "/admin/background-jobs");
  const params = await searchParams;
  const db = supabase as unknown as {
    rpc(fn: string): PromiseLike<{ data: unknown; error: unknown }>;
  };
  const result = await db.rpc("admin_background_jobs_health");
  const snapshot = result.error ? null : readSnapshot(result.data);
  const canRetry = permissions.has("background_jobs.retry");
  const retryMessages: Record<string, string> = {
    queued: "Retry has been queued. It will run when the protected worker is invoked.",
    denied: "Your Admin role does not include manual retry permission.",
    invalid: "The retry request was invalid. Check the item and reason.",
    failed: "The retry was not accepted. The item may have changed or reached its retry limit.",
  };

  return (
    <AdminShell permissions={permissions} current="background-jobs" email={email}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-700">Operations</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">Background Jobs & Recovery</h1>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
            Queue pressure, worker leases and recent failures from the live database. Private payloads,
            worker identities, object paths and user data are excluded.
          </p>
        </div>
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">Read-only health view</span>
      </div>

      {params.retry && retryMessages[params.retry] ? (
        <p role={params.retry === "queued" ? "status" : "alert"} className="mt-4 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
          {retryMessages[params.retry]}
        </p>
      ) : null}

      {!snapshot ? (
        <div role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          The monitoring snapshot could not be loaded. Confirm that the Phase 16.5 migration is applied and your Admin role has monitoring permission.
        </div>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>Snapshot generated {dateLabel(snapshot.generated_at)} (Bangladesh time)</span>
            <span>Attempts in the last 24 hours</span>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Metric label="Due jobs" value={count(snapshot.queue.pending_due)} note={durationLabel(snapshot.queue.queue_lag_seconds)} />
            <Metric label="Active leases" value={count(snapshot.queue.active_leases)} note={`${count(snapshot.queue.running)} running overall`} />
            <Metric label="Expired leases" value={count(snapshot.queue.expired_leases)} note="Awaiting worker recovery" />
            <Metric label="Dead letters" value={count(snapshot.queue.dead_letter)} note={`${count(snapshot.queue.failed)} failed terminal jobs`} />
            <Metric label="24h attempts" value={count(snapshot.attempts_24h.total)} note={`${count(snapshot.attempts_24h.succeeded)} succeeded · ${count(snapshot.attempts_24h.failed)} failed`} />
          </div>

          <section className={`${cardCls} mt-5`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-950">Job definitions</h2>
                <p className="mt-1 text-xs text-slate-500">Counts are grouped by job type. The worker only claims registered handlers.</p>
              </div>
              <span className="text-xs text-slate-500">{snapshot.jobs.length} registered job types</span>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="pb-2 pr-4">Job</th><th className="pb-2 pr-4">State</th>
                    <th className="pb-2 pr-4">Pending</th><th className="pb-2 pr-4">Running</th>
                    <th className="pb-2 pr-4">Failed / dead</th><th className="pb-2 pr-4">Last success</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.jobs.map((job) => (
                    <tr key={job.job_key} className="border-t border-slate-100 align-top">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-slate-900">{job.job_key}</p>
                        <p className="mt-0.5 max-w-sm text-xs text-slate-500">{job.description}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <span className={job.enabled ? "rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800" : "rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600"}>
                          {job.enabled ? "Enabled" : "Paused"}
                        </span>
                      </td>
                      <td className="py-3 pr-4 tabular-nums">{count(job.pending)}</td>
                      <td className="py-3 pr-4 tabular-nums">{count(job.running)} <span className="text-xs text-slate-500">({count(job.active_leases)} live)</span></td>
                      <td className="py-3 pr-4 tabular-nums">{count(job.failed)} / {count(job.dead_letter)}</td>
                      <td className="py-3 pr-4 text-xs text-slate-600">{dateLabel(job.last_success_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="mt-5 grid gap-5 xl:grid-cols-2">
            <section className={cardCls}>
              <h2 className="text-base font-semibold text-slate-950">Recent failed jobs</h2>
              <p className="mt-1 text-xs text-slate-500">Only opaque error codes and operational timestamps are shown.</p>
              {snapshot.recent_failures.length === 0 ? <p className="mt-4 text-sm text-slate-500">No failed or dead-letter jobs found.</p> : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {snapshot.recent_failures.map((failure) => (
                    <li key={failure.id} className="py-3">
                      <p className="text-sm font-medium text-slate-900">{failure.job_key}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {failure.status.replaceAll("_", " ")} · {failure.last_error_code ?? "No error code"} · {dateLabel(failure.last_error_at ?? failure.finished_at)}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Attempts {count(failure.attempt_count)} / {count(failure.max_attempts)} · Manual retries {count(failure.manual_retry_count)} / 3
                      </p>
                      {canRetry && failure.job_enabled && failure.manual_retry_count < 3 ? <RetryForm id={failure.id} /> : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={cardCls}>
              <h2 className="text-base font-semibold text-slate-950">Temporary-file cleanup</h2>
              <p className="mt-1 text-xs text-slate-500">Queue status only. File names, paths and object metadata are never returned.</p>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Pending</p><p className="mt-1 text-2xl font-semibold">{count(snapshot.cleanup.pending)}</p></div>
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Processing</p><p className="mt-1 text-2xl font-semibold">{count(snapshot.cleanup.processing)}</p></div>
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Expired leases</p><p className="mt-1 text-2xl font-semibold">{count(snapshot.cleanup.expired_leases)}</p></div>
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Dead letters</p><p className="mt-1 text-2xl font-semibold">{count(snapshot.cleanup.dead_letter)}</p></div>
              </div>
              <p className="mt-3 text-xs text-slate-500">Oldest due item: {dateLabel(snapshot.cleanup.oldest_due_at)}</p>
              {snapshot.cleanup_dead_letters.length ? (
                <ul className="mt-3 divide-y divide-slate-100">
                  {snapshot.cleanup_dead_letters.map((item) => (
                    <li key={item.id} className="py-3">
                      <p className="text-sm font-medium text-slate-900">Cleanup item · {item.last_error_code ?? "unknown error"}</p>
                      <p className="mt-1 text-xs text-slate-500">Manual retries {count(item.manual_retry_count)} / 3 · {dateLabel(item.completed_at)}</p>
                      {canRetry && item.cleanup_job_enabled && item.manual_retry_count < 3 ? <RetryForm id={item.id} cleanup /> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-3 text-sm text-slate-500">No cleanup dead letters found.</p>}
            </section>
          </div>

          <section className={`${cardCls} mt-5`}>
            <h2 className="text-base font-semibold text-slate-950">Backup readiness</h2>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">Not restore-verified</span>
              <span className="text-xs text-slate-500">No backup/restore evidence is connected to this dashboard.</span>
            </div>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
              Create an encrypted off-site logical export, keep Auth and Storage object exports separately,
              and complete a restore drill in a disposable project before recording a backup as verified.
              The included script does not upload, publish or commit backup files.
            </p>
            <a href="https://github.com/mdleyon511-cpu/al-task/blob/main/docs/phase-16.5-system-monitoring-backup-recovery.md" target="_blank" rel="noreferrer" className="mt-3 inline-flex text-sm font-semibold text-indigo-700 underline underline-offset-2">
              Open the backup and recovery runbook
            </a>
          </section>
        </>
      )}

      <section className="mt-5 rounded-xl border border-slate-200 bg-slate-100 p-4 text-xs leading-5 text-slate-600">
        This page reads operational state; it does not run the worker. The protected endpoint is
        <code className="mx-1 rounded bg-white px-1 py-0.5">/api/cron/background-jobs</code>.
        A trusted scheduler must invoke it with the server-side CRON_SECRET before due jobs can progress.
      </section>
    </AdminShell>
  );
}

export default async function BackgroundJobsAdminPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <BackgroundJobsContent searchParams={searchParams} />;
}
