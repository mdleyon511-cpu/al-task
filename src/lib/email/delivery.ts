import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { isSafeRecipientEmail } from "@/lib/email/core/address";
import { siteUrl } from "@/lib/auth/site";
import { getSmtpPublicStatus, sendTransactionalEmail } from "@/lib/email/smtp";
import { renderNotificationEmail } from "@/lib/email/core/notification-template";
import { classifyEmailFailure, isRetryableEmailFailureCode, isSafeEmailFailureCode } from "@/lib/email/core/failure";

type OutboxItem = {
  outbox_id: string;
  notification_id: string;
  user_id: string;
  category: string;
  notification_type: string;
  title: string;
  message: string;
  destination: string | null;
  attempt_count: number;
  lease_token: string;
};

export type EmailDeliverySummary = {
  ok: boolean;
  reason?: "smtp_not_configured" | "outbox_unavailable";
  claimed: number;
  sent: number;
  retryScheduled: number;
  failed: number;
  skipped: number;
  leaseLost: number;
};

async function finish(
  service: ReturnType<typeof createServiceClient>,
  item: OutboxItem,
  status: "sent" | "failed" | "skipped",
  code: string | null,
): Promise<string | null> {
  const safeCode = isSafeEmailFailureCode(code) ? code : null;
  const retryable = status === "failed" && safeCode !== null && isRetryableEmailFailureCode(safeCode);
  const { data, error } = await service.rpc("service_finish_email_outbox_v2", {
    p_id: item.outbox_id,
    p_lease_token: item.lease_token,
    p_status: status,
    p_error_code: safeCode,
    p_retryable: retryable,
  });
  if (error || typeof data !== "string") return null;
  return data;
}

/**
 * Bounded server-side dispatcher. When an item id is supplied, only that
 * canonical outbox row can be claimed; the legacy cron may still drain batches.
 */
export async function processEmailOutbox(batch = 3, outboxId?: string): Promise<EmailDeliverySummary> {
  const empty: EmailDeliverySummary = {
    ok: false, claimed: 0, sent: 0, retryScheduled: 0, failed: 0, skipped: 0, leaseLost: 0,
  };
  if (!getSmtpPublicStatus().configured) {
    return { ...empty, reason: "smtp_not_configured" };
  }

  const service = createServiceClient();
  const { data, error } = await service.rpc("service_claim_email_outbox_v2", {
    p_batch: Math.min(Math.max(Math.trunc(batch) || 3, 1), 3),
    p_outbox_id: outboxId ?? null,
  });
  if (error) return { ...empty, reason: "outbox_unavailable" };

  const items = Array.isArray(data) ? data as OutboxItem[] : [];
  const summary: EmailDeliverySummary = {
    ok: true, claimed: items.length, sent: 0, retryScheduled: 0, failed: 0, skipped: 0, leaseLost: 0,
  };
  let origin: string | null = null;

  for (const item of items) {
    let status: "sent" | "failed" | "skipped" = "failed";
    let errorCode: string | null = null;
    try {
      const { data: response, error: lookupError } = await service.auth.admin.getUserById(item.user_id);
      if (lookupError) {
        errorCode = "recipient_lookup_failed";
        throw new Error("RECIPIENT_LOOKUP_FAILED");
      }

      const user = response.user;
      if (!user || !user.email || !user.email_confirmed_at) {
        status = "skipped";
      } else if (!isSafeRecipientEmail(user.email) || user.email.length > 254) {
        status = "skipped";
        errorCode = "recipient_invalid";
      } else {
        origin ??= await siteUrl();
        const rendered = renderNotificationEmail({
          notificationType: item.notification_type,
          category: item.category,
          title: item.title,
          message: item.message,
          destination: item.destination,
          siteOrigin: origin,
        });
        await sendTransactionalEmail({ ...rendered, to: user.email });
        status = "sent";
      }
    } catch (failure) {
      status = "failed";
      errorCode = errorCode ?? classifyEmailFailure(failure);
    }

    const result = await finish(service, item, status, errorCode);
    if (result === null) {
      summary.ok = false;
      summary.failed += 1;
      continue;
    }
    if (result === "sent") summary.sent += 1;
    else if (result === "skipped") summary.skipped += 1;
    else if (result === "retry_scheduled") summary.retryScheduled += 1;
    else if (result === "failed") summary.failed += 1;
    else if (result === "lease_lost") summary.leaseLost += 1;
    else {
      summary.ok = false;
      summary.failed += 1;
    }
  }

  return summary;
}
