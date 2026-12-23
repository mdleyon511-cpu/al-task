import { createHmac } from "node:crypto";
import type { Limiter, RateLimitResult } from "./rate-limit.ts";

type RateLimitRpc = (
  functionName: "service_hit_rate_limit",
  args: { p_bucket_hash: string; p_limit: number; p_window_ms: number },
) => Promise<unknown>;

type SharedLimitRow = { allowed?: unknown; retry_after_sec?: unknown };

/**
 * Cross-instance limiter backed by an atomic Postgres RPC.
 * Raw email, user and IP keys never leave the process: only a keyed SHA-256 digest is stored.
 */
export function createSharedLimiter(
  rpc: RateLimitRpc,
  secret: () => string,
  onUnavailable?: () => void,
): Limiter {
  const unavailable = (): RateLimitResult => {
    try { onUnavailable?.(); } catch { /* logging must never open the gate */ }
    return { ok: false, retryAfterSec: 30 };
  };

  return {
    async hit(key, limit, windowMs) {
      if (
        typeof key !== "string" || key.length < 1 || key.length > 512 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 1000 ||
        !Number.isSafeInteger(windowMs) || windowMs < 1000 || windowMs > 7 * 24 * 60 * 60 * 1000
      ) return { ok: false, retryAfterSec: 60 };

      try {
        const hmacSecret = secret();
        if (typeof hmacSecret !== "string" || hmacSecret.length < 32) return unavailable();
        const bucketHash = createHmac("sha256", hmacSecret).update(key, "utf8").digest("hex");
        const data = await rpc("service_hit_rate_limit", {
          p_bucket_hash: bucketHash,
          p_limit: limit,
          p_window_ms: windowMs,
        });
        const row = (Array.isArray(data) ? data[0] : data) as SharedLimitRow | null;
        if (!row || typeof row.allowed !== "boolean") return unavailable();
        const retryAfterSec = Number(row.retry_after_sec);
        if (!Number.isSafeInteger(retryAfterSec) || retryAfterSec < 0) return unavailable();
        return { ok: row.allowed, retryAfterSec: row.allowed ? 0 : Math.max(1, retryAfterSec) };
      } catch {
        return unavailable();
      }
    },
  };
}
