import "server-only";

import { randomUUID } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/service";
import {
  BACKGROUND_JOB_HANDLERS,
  type BackgroundJobContext,
  type BackgroundJobKey,
} from "./handlers";

export class BackgroundJobFailure extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, retryable = true) {
    super("Background job failed");
    this.name = "BackgroundJobFailure";
    this.code = /^[a-z][a-z0-9_]{2,63}$/.test(code) ? code : "job_handler_failed";
    this.retryable = retryable;
  }
}

type ClaimedJob = {
  job_run_id: string;
  job_key: BackgroundJobKey;
  payload: Record<string, unknown>;
  payload_version: number;
  attempt_count: number;
  max_attempts: number;
  timeout_seconds: number;
  attempt_number: number;
  lease_token: string;
  lease_expires_at: string;
};

type RecoveryRow = { requeued: number; dead_lettered: number; attempts_closed: number };

export type BackgroundJobBatchSummary = {
  ok: boolean;
  claimed: number;
  completed: number;
  retryScheduled: number;
  failed: number;
  deadLettered: number;
  leaseLost: number;
  recovered: number;
  recoveredDeadLettered: number;
};

const MAX_BATCH = 25;
const HEARTBEAT_MS = 20_000;
const LEASE_SECONDS = 60;

function firstRow<T>(value: unknown): T | null {
  if (Array.isArray(value)) return (value[0] as T | undefined) ?? null;
  return value && typeof value === "object" ? value as T : null;
}

function safeFailure(error: unknown, timedOut: boolean): { code: string; retryable: boolean } {
  if (timedOut) return { code: "job_timeout", retryable: true };
  if (error instanceof BackgroundJobFailure) {
    return { code: error.code, retryable: error.retryable };
  }
  if (error && typeof error === "object") {
    const candidate = error as { code?: unknown; retryable?: unknown };
    if (
      typeof candidate.code === "string" &&
      /^[a-z][a-z0-9_]{2,63}$/.test(candidate.code) &&
      typeof candidate.retryable === "boolean"
    ) {
      return { code: candidate.code, retryable: candidate.retryable };
    }
  }
  return { code: "job_handler_failed", retryable: true };
}

/** Executes only the handler keys that are explicitly wired in the server-only registry. */
export async function processBackgroundJobBatch(batch = 10): Promise<BackgroundJobBatchSummary> {
  const summary: BackgroundJobBatchSummary = {
    ok: true, claimed: 0, completed: 0, retryScheduled: 0, failed: 0,
    deadLettered: 0, leaseLost: 0, recovered: 0, recoveredDeadLettered: 0,
  };
  const service = createServiceClient();
  const safeBatch = Math.min(Math.max(Math.trunc(batch) || 10, 1), MAX_BATCH);
  const handlers = BACKGROUND_JOB_HANDLERS;
  const jobKeys = Object.keys(handlers) as BackgroundJobKey[];

  const recovery = await service.rpc("service_recover_expired_background_jobs", {
    p_batch: safeBatch,
  });
  if (recovery.error) return { ...summary, ok: false };
  const recoveryRow = firstRow<RecoveryRow>(recovery.data);
  summary.recovered = Number(recoveryRow?.requeued ?? 0);
  summary.recoveredDeadLettered = Number(recoveryRow?.dead_lettered ?? 0);

  // Until Phase 16.3 registers real subsystem handlers, there is deliberately
  // no claim request. This prevents registered-but-unwired jobs being lost.
  if (jobKeys.length === 0) return summary;

  const claim = await service.rpc("service_claim_background_jobs", {
    p_worker_id: randomUUID(),
    p_batch: safeBatch,
    p_lease_seconds: LEASE_SECONDS,
    p_job_keys: jobKeys,
  });
  if (claim.error) return { ...summary, ok: false };

  const jobs = Array.isArray(claim.data) ? claim.data as ClaimedJob[] : [];
  summary.claimed = jobs.length;

  for (const job of jobs) {
    const handler = handlers[job.job_key];
    if (!handler) {
      // Defensive invariant: the database claim filter and server registry agree.
      summary.leaseLost += 1;
      continue;
    }

    const controller = new AbortController();
    let timedOut = false;
    let leaseLost = false;
    let rejectExecution: ((reason: BackgroundJobFailure) => void) | null = null;
    const abortPromise = new Promise<never>((_, reject) => {
      rejectExecution = reject;
    });
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      rejectExecution?.(new BackgroundJobFailure("job_timeout", true));
    }, Math.max(1, job.timeout_seconds) * 1000);

    const loseLease = () => {
      if (leaseLost) return;
      leaseLost = true;
      controller.abort();
      rejectExecution?.(new BackgroundJobFailure("worker_lease_lost", false));
    };

    const heartbeatTimer = setInterval(() => {
      void service.rpc("service_heartbeat_background_job", {
        p_run_id: job.job_run_id,
        p_lease_token: job.lease_token,
        p_extend_seconds: LEASE_SECONDS,
      }).then(({ data, error }) => {
        if (error || data !== true) loseLease();
      }, () => {
        loseLease();
      });
    }, HEARTBEAT_MS);

    let outcome: "succeeded" | "failed" = "succeeded";
    let errorCode: string | null = null;
    let retryable = false;

    try {
      const context: BackgroundJobContext = {
        runId: job.job_run_id,
        jobKey: job.job_key,
        payload: job.payload,
        payloadVersion: job.payload_version,
        attemptNumber: job.attempt_number,
        attemptCount: job.attempt_count,
        maxAttempts: job.max_attempts,
        timeoutSeconds: job.timeout_seconds,
        signal: controller.signal,
      };
      // Promise.race guarantees the batch regains control even if a handler
      // is slow to observe AbortSignal. Fencing still prevents stale completion.
      await Promise.race([handler(context), abortPromise]);
      if (timedOut) throw new BackgroundJobFailure("job_timeout", true);
      if (leaseLost) throw new BackgroundJobFailure("worker_lease_lost", false);
    } catch (error) {
      if (leaseLost) {
        summary.leaseLost += 1;
        outcome = "failed";
      } else {
        const failure = safeFailure(error, timedOut);
        outcome = "failed";
        errorCode = failure.code;
        retryable = failure.retryable;
      }
    } finally {
      clearTimeout(timeoutTimer);
      clearInterval(heartbeatTimer);
    }

    if (leaseLost) continue;

    const finished = await service.rpc("service_finish_background_job", {
      p_run_id: job.job_run_id,
      p_lease_token: job.lease_token,
      p_outcome: outcome,
      p_error_code: errorCode,
      p_retryable: retryable,
    });
    if (finished.error || finished.data !== true) {
      summary.leaseLost += 1;
      summary.ok = summary.ok && !finished.error;
      continue;
    }

    if (outcome === "succeeded") {
      summary.completed += 1;
    } else if (retryable && job.attempt_count < job.max_attempts) {
      summary.retryScheduled += 1;
    } else if (retryable) {
      summary.deadLettered += 1;
    } else {
      summary.failed += 1;
    }
  }

  return summary;
}
