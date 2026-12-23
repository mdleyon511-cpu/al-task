import "server-only";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { CAPTCHA_COOKIE, CAPTCHA_TTL_MS, createChallenge, verifyChallengeWithStore, type VerifyResult } from "./core/captcha";
import { createServiceClient } from "@/lib/supabase/service";
import { logOperationalEvent } from "@/lib/observability/logger";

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

const sharedNonceStore = {
  async consume(nonce: string, expiresAt: number): Promise<"consumed" | "replayed" | "unavailable"> {
    try {
      const nonceHash = createHash("sha256").update(nonce, "utf8").digest("hex");
      const { data, error } = await createServiceClient().rpc("service_consume_captcha_nonce", {
        p_nonce_hash: nonceHash,
        p_expires_at: new Date(expiresAt).toISOString(),
      });
      if (error) throw new Error("captcha_nonce_rpc_failed");
      return data === true ? "consumed" : "replayed";
    } catch {
      logOperationalEvent("warn", "shared_captcha_nonce_store_unavailable");
      return "unavailable";
    }
  },
};

/** Server Action helper: verifies and consumes the cookie using the shared database nonce store. */
export async function verifyCaptchaAnswer(answer: unknown): Promise<VerifyResult> {
  const store = await cookies();
  const sealed = store.get(CAPTCHA_COOKIE)?.value;
  const result = await verifyChallengeWithStore(secret(), sealed, answer, sharedNonceStore);
  if (sealed) store.delete(CAPTCHA_COOKIE);
  return result;
}
