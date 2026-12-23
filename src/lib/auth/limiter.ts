import "server-only";
import { headers } from "next/headers";
import { isIP } from "node:net";
import { createSharedLimiter } from "./core/shared-rate-limit";
import { createServiceClient } from "@/lib/supabase/service";
import { logOperationalEvent } from "@/lib/observability/logger";
import type { Limiter } from "./core/rate-limit";

const sharedRpc = async (name: "service_hit_rate_limit", args: Record<string, unknown>) => {
  const { data, error } = await createServiceClient().rpc(name, args);
  if (error) throw new Error("shared_rate_limit_rpc_failed");
  return data;
};

/** Production rate limits are atomic and shared by all application instances. */
export const limiter: Limiter = createSharedLimiter(
  sharedRpc,
  () => process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  () => logOperationalEvent("warn", "shared_rate_limit_unavailable"),
);

/**
 * Client IP for IP-keyed rate limits, or null when no trustworthy source is configured.
 *
 * Request headers such as X-Forwarded-For are client-controllable unless the
 * hosting platform overwrites them, so they are NOT used by default. Set the
 * server-only env var TRUSTED_IP_HEADER to the header your platform guarantees
 * (e.g. "x-vercel-forwarded-for" on Vercel, "cf-connecting-ip" behind Cloudflare
 * with origin locked down). Only a syntactically valid IP is accepted.
 * With no trusted header, IP-keyed limits are skipped; per-email limits still apply.
 */
export async function clientIp(): Promise<string | null> {
  const name = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (!name || !/^[a-z0-9-]{1,60}$/.test(name)) return null;
  const raw = (await headers()).get(name)?.split(",")[0]?.trim() ?? "";
  return isIP(raw) ? raw : null;
}
