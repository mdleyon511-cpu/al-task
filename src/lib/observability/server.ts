import "server-only";

import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/service";
import { logOperationalEvent } from "./logger";

type RequestErrorContext = {
  routePath: string;
  routeType: "render" | "route" | "action" | "proxy";
};

type RequestErrorRequest = {
  method: string;
};

function safeRoute(value: unknown): string {
  if (typeof value !== "string" || value.length > 180 || !/^[a-zA-Z0-9_./\[\]-]+$/.test(value)) {
    return "/unknown";
  }
  return value;
}

function safeErrorName(value: unknown): string {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,59}$/.test(value)
    ? value
    : "Error";
}

/** Store only low-sensitivity error metadata; never persist messages, stacks, cookies, headers or request query strings. */
export async function recordRequestError(
  error: unknown,
  request: RequestErrorRequest,
  context: RequestErrorContext,
): Promise<void> {
  const route = safeRoute(context.routePath);
  const routeType = context.routeType;
  const method = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(request.method) ? request.method : "OTHER";
  const errorName = safeErrorName(error instanceof Error ? error.name : "Error");
  const digestValue = error && typeof error === "object" && "digest" in error
    ? (error as { digest?: unknown }).digest
    : null;
  const digest = typeof digestValue === "string" && /^[A-Za-z0-9_.:-]{1,120}$/.test(digestValue) ? digestValue : null;
  const eventKey = createHash("sha256")
    .update([route, routeType, method, errorName, digest ?? ""].join("\u0000"))
    .digest("hex");

  try {
    const { error: rpcError } = await createServiceClient().rpc("service_record_platform_error", {
      p_event_key: eventKey,
      p_route_path: route,
      p_route_type: routeType,
      p_method: method,
      p_error_name: errorName,
      p_error_digest: digest,
    });
    if (rpcError) throw new Error("platform_error_record_failed");
  } catch {
    logOperationalEvent("error", "platform_error_store_unavailable", {
      route,
      routeType,
      method,
      outcome: "degraded",
      failureCode: "error_store_unavailable",
    });
  }
}
