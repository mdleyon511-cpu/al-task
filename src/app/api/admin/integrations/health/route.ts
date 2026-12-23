import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";
import { loadAdminPermissions } from "@/lib/phase06/server";
import { clientIp, limiter } from "@/lib/auth/limiter";
import { runIntegrationHealth } from "@/lib/integrations/health";

function reply(body: Record<string, unknown>, status: number, extraHeaders?: HeadersInit) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0", ...extraHeaders },
  });
}

/** Super Admin-only live health probe. It never accepts provider URLs, payloads or credentials from the browser. */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("x-al-task-action") !== "integration-health") {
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
      return reply({ message: "Sign in with a verified Admin account before checking integrations." }, 401);
    }
    const permissions = await loadAdminPermissions(supabase, user.id);
    if (!permissions.has("email.smtp_manage")) {
      return reply({ message: "You do not have permission to inspect platform integrations." }, 403);
    }

    const accountLimit = await limiter.hit("integration-health:" + user.id, 3, 5 * 60_000);
    if (!accountLimit.ok) {
      return reply(
        { message: "Too many health checks. Please wait before trying again." },
        429,
        { "Retry-After": String(accountLimit.retryAfterSec) },
      );
    }
    const ip = await clientIp();
    if (ip) {
      const ipLimit = await limiter.hit("integration-health-ip:" + ip, 10, 5 * 60_000);
      if (!ipLimit.ok) {
        return reply(
          { message: "Too many health checks. Please wait before trying again." },
          429,
          { "Retry-After": String(ipLimit.retryAfterSec) },
        );
      }
    }
    const result = await runIntegrationHealth(supabase, user.id);
    return reply(result as unknown as Record<string, unknown>, 200);
  } catch {
    console.warn("[altask:integration-health]", { integration: "health-route", outcome: "failed", failureCode: "route_error" });
    return reply({ message: "Integration health checks could not be completed. Please try again later." }, 503);
  }
}
