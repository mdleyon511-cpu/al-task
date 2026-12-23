// Best-effort in-memory sliding-window limiter. Pure module.
// LIMITATION: per server instance only. It slows casual abuse; Supabase Auth's
// own rate limits remain the real protection.
export type RateLimitResult = { ok: boolean; retryAfterSec: number };
export type Limiter = { hit(key: string, limit: number, windowMs: number, now?: number): RateLimitResult | Promise<RateLimitResult> };

export function createLimiter(maxKeys = 5000): Limiter {
  const hits = new Map<string, number[]>();
  return {
    hit(key, limit, windowMs, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) };
      }
      recent.push(now);
      hits.delete(key);
      hits.set(key, recent);
      if (hits.size > maxKeys) {
        const first = hits.keys().next().value;
        if (first !== undefined) hits.delete(first);
      }
      return { ok: true, retryAfterSec: 0 };
    },
  };
}
