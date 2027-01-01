import { NextResponse } from "next/server";
import { authorizeCron, runScheduler } from "@/lib/notifications/core/cron";
import { createServiceClient } from "@/lib/supabase/service";
import { logOperationalEvent } from "@/lib/observability/logger";

/** Scheduler: publishes due scheduled announcements, delivers bounded batches, expires finished ones. Protected by CRON_SECRET. */
async function handle(req: Request) {
  const auth = authorizeCron(req.headers.get("authorization"), process.env.CRON_SECRET);
  if (!auth.ok) return NextResponse.json({ ok: false }, { status: auth.status, headers: { "Cache-Control": "no-store" } });
  try {
    const out = await runScheduler(createServiceClient());
    return NextResponse.json(out.ok ? { ok: true, result: out.result } : { ok: false }, { status: out.ok ? 200 : 500, headers: { "Cache-Control": "no-store" } });
  } catch {
    logOperationalEvent("error", "announcement_scheduler_failed", {
      route: "/api/cron/announcements",
      routeType: "route",
      method: req.method,
      outcome: "failed",
      failureCode: "scheduler_failed",
    });
    return NextResponse.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
export const GET = handle;   // Vercel Cron issues GET
export const POST = handle;