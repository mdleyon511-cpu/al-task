// Per-IP limit for issuing CAPTCHA challenges. Pure module.
//
// The limit is applied ONLY for a trusted, valid client IP (see clientIp() and
// TRUSTED_IP_HEADER). Without one there is deliberately NO limit and NO shared
// bucket: a single bucket for "unknown" would let one visitor lock every other
// visitor out of sign-up. Issuing a challenge is cheap and stores nothing on the
// server (the consumed-nonce store is only written when an answer is verified),
// so skipping the limit does not let issuance exhaust server state. Supabase
// Auth's own rate limits stay enabled and remain the real protection.
import type { Limiter } from "./rate-limit.ts";

export const CAPTCHA_ISSUE_LIMIT = 30;
export const CAPTCHA_ISSUE_WINDOW_MS = 10 * 60_000;

export async function limitCaptchaIssue(
  limiter: Limiter,
  ip: string | null | undefined,
  now?: number,
): Promise<{ ok: boolean; retryAfterSec: number }> {
  if (typeof ip !== "string" || ip.length === 0) return { ok: true, retryAfterSec: 0 };
  return await limiter.hit(`captcha:${ip}`, CAPTCHA_ISSUE_LIMIT, CAPTCHA_ISSUE_WINDOW_MS, now);
}
