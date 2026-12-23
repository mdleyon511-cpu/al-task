import { NextResponse } from "next/server";
import { authorizeCron } from "@/lib/notifications/core/cron";
import { serviceConfigured } from "@/lib/supabase/service";
import { processBackgroundJobBatch } from "@/lib/background-jobs/worker";

/** Protected bounded worker entry point. Configure an external schedule only after the host's limits are confirmed. */
async function handle(request: Request) {
  const auth = authorizeCron(request.headers.get("authorization"), process.env.CRON_SECRET);
  if (!auth.ok) {
    return NextResponse.json({ ok: false }, {
      status: auth.status,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  }
  if (!serviceConfigured()) {
    return NextResponse.json({ ok: false }, {
      status: 503,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  }

  try {
    const result = await processBackgroundJobBatch(10);
    return NextResponse.json(result, {
      status: result.ok ? (result.failed > 0 || result.deadLettered > 0 ? 207 : 200) : 503,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    console.error("[altask] background job worker batch failed");
    return NextResponse.json({ ok: false }, {
      status: 503,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  }
}

export const GET = handle;
export const POST = handle;
