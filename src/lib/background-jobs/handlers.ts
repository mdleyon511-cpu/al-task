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

/** Only the three reviewed Phase 16.3 delivery handlers are executable. */
export const BACKGROUND_JOB_HANDLERS: Partial<Record<BackgroundJobKey, BackgroundJobHandler>> = Object.freeze({
  "notifications.delivery": notificationDelivery,
  "announcements.publish": announcementPublish,
  "email.outbox": emailOutbox,
});
