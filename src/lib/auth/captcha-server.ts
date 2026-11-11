import "server-only";
import { cookies } from "next/headers";
import { CAPTCHA_COOKIE, CAPTCHA_TTL_MS, createChallenge, verifyChallenge, type VerifyResult } from "./core/captcha";
import { captchaStore } from "./limiter";

function secret(): string {
  const s = process.env.CAPTCHA_SECRET;
  if (!s) throw new Error("CAPTCHA_SECRET is not set (see .env.example).");
  return s;
}

/** Route Handler helper: returns the public question and the cookie to set. */
export function newChallenge() {
  const c = createChallenge(secret());
  return {
    question: c.question,
    cookie: {
      name: CAPTCHA_COOKIE,
      value: c.sealed,
      options: {
        httpOnly: true,
        sameSite: "lax" as const,
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: Math.floor(CAPTCHA_TTL_MS / 1000),
      },
    },
  };
}

/** Server Action helper: verifies against the cookie, always consumes it. */
export async function verifyCaptchaAnswer(answer: unknown): Promise<VerifyResult> {
  const store = await cookies();
  const sealed = store.get(CAPTCHA_COOKIE)?.value;
  const result = verifyChallenge(secret(), sealed, answer, captchaStore);
  if (sealed) store.delete(CAPTCHA_COOKIE);
  return result;
}
