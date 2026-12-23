import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";
import { clientIp, limiter } from "@/lib/auth/limiter";
import { loadAdminPermissions } from "@/lib/phase06/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTION_HEADER = "background-job-retry";

function reply(body: Record<string, unknown>, status: number, extraHeaders?: HeadersInit) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0", ...extraHeaders },
  });
}

type RetryRequest = {
  itemId?: unknown;
  kind?: unknown;
  reason?: unknown;
};

type AdminRpc = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: { message?: string; code?: string } | null;
  }>;
};

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("x-al-task-action") !== ACTION_HEADER) {
    return reply({ message: "This request could not be verified. Refresh the page and try again." }, 403);
  }
  try {
    if (new URL(origin).origin !== new URL(request.url).origin) {
      return reply({ message: "This request could not be verified. Refresh the page and try again." }, 403);
    }
  } catch {
    return reply({ message: "This request could not be verified. Refresh the page and try again." }, 403);
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    const user = data.user;
    if (error || !user || !user.email_confirmed_at) {
      return reply({ message: "Sign in with a verified Admin account before retrying a job." }, 401);
    }

    const permissions = await loadAdminPermissions(supabase, user.id);
    if (!permissions.has("background_jobs.view") || !permissions.has("background_jobs.retry")) {
      return reply({ message: "You do not have permission to retry background jobs." }, 403);
    }

    const accountLimit = await limiter.hit("background-job-retry:" + user.id, 3, 5 * 60_000);
    if (!accountLimit.ok) {
      return reply(
        { message: "Too many retry requests. Please wait before trying again." },
        429,
        { "Retry-After": String(accountLimit.retryAfterSec) },
      );
    }
    const ip = await clientIp();
    if (ip) {
      const ipLimit = await limiter.hit("background-job-retry-ip:" + ip, 10, 5 * 60_000);
      if (!ipLimit.ok) {
        return reply(
          { message: "Too many retry requests. Please wait before trying again." },
          429,
          { "Retry-After": String(ipLimit.retryAfterSec) },
        );
      }
    }

    let body: RetryRequest;
    try {
      body = await request.json() as RetryRequest;
    } catch {
      return reply({ message: "The retry request was not valid JSON." }, 400);
    }

    const itemId = body.itemId;
    const kind = body.kind;
    const rawReason = body.reason;
    const reason = typeof rawReason === "string" ? rawReason.trim() : "";
    if (typeof itemId !== "string" || !UUID.test(itemId)
        || (kind !== "job" && kind !== "cleanup")
        || reason.length < 8 || reason.length > 500
        || /[\u0000-\u001f\u007f]/.test(reason)) {
      return reply({ message: "Enter a valid item and an 8–500 character audit reason." }, 400);
    }

    const db = supabase as unknown as AdminRpc;
    const result = kind === "job"
      ? await db.rpc("admin_retry_background_job", {
          p_run_id: itemId,
          p_change_reason: reason,
        })
      : await db.rpc("admin_retry_temporary_file_cleanup", {
          p_cleanup_id: itemId,
          p_change_reason: reason,
        });

    if (result.error) {
      return reply({ message: "The retry was not accepted. The item may have changed or reached its retry limit." }, 409);
    }

    revalidatePath("/admin/background-jobs");
    return reply({ message: "Retry queued. It will run when the protected worker is invoked." }, 200);
  } catch {
    console.warn("[altask:background-job-retry]", {
      integration: "background-job-retry",
      outcome: "failed",
      failureCode: "route_error",
    });
    return reply({ message: "The retry could not be completed. Please try again later." }, 503);
  }
}
