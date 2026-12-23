import { NextResponse } from "next/server";
import { newChallenge } from "@/lib/auth/captcha-server";
import { limitCaptchaIssue } from "@/lib/auth/core/captcha-limit";
import { clientIp, limiter } from "@/lib/auth/limiter";

// Issues a fresh arithmetic challenge. The response contains only the question
// text; the answer exists solely inside the encrypted HttpOnly cookie.
export async function GET() {
  // null when no trusted client-IP header is configured: then no per-IP limit is applied
  // (never a shared "unknown" bucket). See core/captcha-limit.ts.
  const ip = await clientIp();
  const r = await limitCaptchaIssue(limiter, ip);
  if (!r.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(r.retryAfterSec), "Cache-Control": "no-store" } });
  }
  try {
    const c = newChallenge();
    const res = NextResponse.json({ question: c.question }, { headers: { "Cache-Control": "no-store" } });
    res.cookies.set(c.cookie.name, c.cookie.value, c.cookie.options);
    return res;
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
