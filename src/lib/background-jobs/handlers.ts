import "server-only";

import { createServiceClient } from "@/lib/supabase/service";
import { processEmailOutbox } from "@/lib/email/delivery";

export type BackgroundJobKey =
  | "notifications.delivery"
  | "announcements.publish"
  | "email.outbox"
  | "reservations.expire"
  | "temporary_files.cleanup"
  | "reports.triage"
  | "analytics.refresh";

export type BackgroundJobContext = {
  runId: string;
  jobKey: BackgroundJobKey;
  payload: Record<string, unknown>;
  payloadVersion: number;
  attemptNumber: number;
  attemptCount: number;
  maxAttempts: number;
  timeoutSeconds: number;
  signal: AbortSignal;
};

export type BackgroundJobHandler = (context: BackgroundJobContext) => Promise<void>;

type TemporaryFileClaim = {
  cleanup_id: string;
  bucket_id: "temporary-files";
  object_path: string;
  lease_token: string;
};

function jobFailure(code: string, retryable = true): never {
  const error = new Error("Background job failed") as Error & { code: string; retryable: boolean };
  error.name = "BackgroundJobFailure";
  error.code = /^[a-z][a-z0-9_]{2,63}$/.test(code) ? code : "job_handler_failed";
  error.retryable = retryable;
  throw error;
}

function payloadUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
}

async function enqueueNextRun(
  jobKey: BackgroundJobKey,
  intervalMs: number,
  parentRunId: string,
): Promise<void> {
  const service = createServiceClient();
  const nextAt = new Date(Date.now() + intervalMs);
  const { error } = await service.rpc("service_enqueue_background_job", {
    p_job_key: jobKey,
    p_idempotency_key: "phase16.4:" + jobKey + ":" + parentRunId,
    p_payload: {},
    p_available_at: nextAt.toISOString(),
  });
  if (error) jobFailure("job_reschedule_failed", true);
}

const notificationDelivery: BackgroundJobHandler = async (context) => {
  const notificationId = payloadUuid(context.payload.notification_id);
  if (!notificationId) jobFailure("notification_payload_invalid", false);
  if (context.signal.aborted) jobFailure("job_aborted", true);

  const service = createServiceClient();
  const { error } = await service.rpc("service_process_notification_delivery", {
    p_notification_id: notificationId,
  });
  if (error) jobFailure("notification_delivery_failed", true);
};

const announcementPublish: BackgroundJobHandler = async (context) => {
  const announcementId = payloadUuid(context.payload.announcement_id);
  if (!announcementId) jobFailure("announcement_payload_invalid", false);
  if (context.signal.aborted) jobFailure("job_aborted", true);

  const service = createServiceClient();
  const { error } = await service.rpc("service_process_announcement_job", {
    p_announcement_id: announcementId,
    p_job_run_id: context.runId,
  });
  if (error) jobFailure("announcement_processing_failed", true);
};

const emailOutbox: BackgroundJobHandler = async (context) => {
  const outboxId = payloadUuid(context.payload.outbox_id);
  if (!outboxId) jobFailure("email_outbox_payload_invalid", false);
  if (context.signal.aborted) jobFailure("job_aborted", true);

  const result = await processEmailOutbox(1, outboxId);
  if (!result.ok) {
    jobFailure(
      result.reason === "smtp_not_configured" ? "smtp_not_configured" : "email_outbox_unavailable",
      true,
    );
  }
};

const reservationExpiry: BackgroundJobHandler = async (context) => {
  if (context.signal.aborted) jobFailure("job_aborted", true);
  const service = createServiceClient();
  const { error } = await service.rpc("service_expire_task_reservations", { p_batch: 100 });
  if (error) jobFailure("reservation_expiry_failed", true);
  await enqueueNextRun("reservations.expire", 60_000, context.runId);
};

const reportTriage: BackgroundJobHandler = async (context) => {
  if (context.signal.aborted) jobFailure("job_aborted", true);
  const service = createServiceClient();
  const { error } = await service.rpc("service_triage_open_reports", { p_batch: 50 });
  if (error) jobFailure("report_triage_failed", true);
  await enqueueNextRun("reports.triage", 5 * 60_000, context.runId);
};

const analyticsRefresh: BackgroundJobHandler = async (context) => {
  if (context.signal.aborted) jobFailure("job_aborted", true);
  const service = createServiceClient();
  const { error } = await service.rpc("service_refresh_analytics_statistics");
  if (error) jobFailure("analytics_refresh_failed", true);
  await enqueueNextRun("analytics.refresh", 24 * 60 * 60_000, context.runId);
};

const temporaryFilesCleanup: BackgroundJobHandler = async (context) => {
  if (context.signal.aborted) jobFailure("job_aborted", true);
  const service = createServiceClient();
  const { data, error } = await service.rpc("service_claim_temporary_file_cleanup", {
    p_batch: 10,
    p_lease_seconds: 90,
  });
  if (error) jobFailure("temporary_cleanup_claim_failed", true);

  const rows = Array.isArray(data) ? data as TemporaryFileClaim[] : [];
  let retryScheduled = false;

  for (const row of rows) {
    if (context.signal.aborted) jobFailure("job_aborted", true);
    const removed = await service.storage.from("temporary-files").remove([row.object_path]);
    const detail = String(removed.error?.message ?? "");
    const alreadyMissing = removed.error !== null && /(not found|nosuchkey|404)/i.test(detail);
    const succeeded = removed.error === null || alreadyMissing;

    const finished = await service.rpc("service_finish_temporary_file_cleanup", {
      p_cleanup_id: row.cleanup_id,
      p_lease_token: row.lease_token,
      p_succeeded: succeeded,
      p_error_code: succeeded ? null : "storage_remove_failed",
    });
    if (finished.error || finished.data === "lease_lost") {
      jobFailure("temporary_cleanup_finish_failed", true);
    }
    if (finished.data === "retry_scheduled") retryScheduled = true;
  }

  const nextDelay = rows.length >= 10 ? 60_000 : (retryScheduled ? 5 * 60_000 : 60 * 60_000);
  await enqueueNextRun("temporary_files.cleanup", nextDelay, context.runId);
};

/** Only server-reviewed, bounded handlers may be claimed by the worker. */
export const BACKGROUND_JOB_HANDLERS: Partial<Record<BackgroundJobKey, BackgroundJobHandler>> = Object.freeze({
  "notifications.delivery": notificationDelivery,
  "announcements.publish": announcementPublish,
  "email.outbox": emailOutbox,
  "reservations.expire": reservationExpiry,
  "temporary_files.cleanup": temporaryFilesCleanup,
  "reports.triage": reportTriage,
  "analytics.refresh": analyticsRefresh,
});
