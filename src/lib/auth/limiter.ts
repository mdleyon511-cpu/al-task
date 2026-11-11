import "server-only";
import { headers } from "next/headers";
import { isIP } from "node:net";
import { createLimiter, type Limiter } from "./core/rate-limit";
import { createConsumedStore, type ConsumedStore } from "./core/captcha";

const g = globalThis as unknown as { __altaskLimiter?: Limiter; __altaskCaptchaStore?: ConsumedStore };

// Process-local singletons (survive hot reload). They are NOT shared between
// server instances: limits are best-effort and CAPTCHA consumption is not
// globally strict. Supabase Auth's own rate limits stay enabled and remain the
// real protection. See docs/phase-03-plan.md ("Trust model").
export const limiter: Limiter = (g.__altaskLimiter ??= createLimiter());
export const captchaStore: ConsumedStore = (g.__altaskCaptchaStore ??= createConsumedStore());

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
