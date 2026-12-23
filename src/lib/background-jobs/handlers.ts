import "server-only";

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

/**
 * Handlers are added in Phase 16.3 after each existing subsystem has an
 * idempotent adapter. Empty by design in Phase 16.2: unknown/unwired jobs
 * are never claimed and cannot be consumed by a placeholder handler.
 */
export const BACKGROUND_JOB_HANDLERS: Partial<Record<BackgroundJobKey, BackgroundJobHandler>> = Object.freeze({});
