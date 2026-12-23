// Arithmetic CAPTCHA core. Pure apart from node:crypto; no framework imports.
//
// Design: the challenge (operands, answer, expiry, nonce) is sealed with
// AES-256-GCM using a server-only secret and handed to the browser only as an
// opaque HttpOnly cookie value. The browser receives the QUESTION TEXT only,
// never the answer. Verification happens on the server.
//
// Production consumes the nonce through verifyChallengeWithStore and a shared
// database RPC. The synchronous createConsumedStore/verifyChallenge helpers are
// retained for isolated unit tests; production does not use process-local state.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const CAPTCHA_TTL_MS = 5 * 60 * 1000;
export const CAPTCHA_COOKIE = "altask_captcha";

export type Challenge = { question: string; sealed: string };
export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing" | "malformed" | "expired" | "replayed" | "wrong" | "unavailable" };

export type ConsumedStore = {
  has(nonce: string, now?: number): boolean;
  /**
   * Records a consumed nonce. Returns false (and records nothing) when the
   * store is full of still-valid entries: an unexpired nonce is NEVER evicted.
   */
  add(nonce: string, expiresAt: number, now?: number): boolean;
};

export function createConsumedStore(max = 5000): ConsumedStore {
  const map = new Map<string, number>(); // nonce -> expiry (ms)
  const purgeExpired = (now: number) => {
    for (const [k, exp] of map) if (exp <= now) map.delete(k);
  };
  return {
    has(nonce, now = Date.now()) {
      const exp = map.get(nonce);
      if (exp === undefined) return false;
      if (exp <= now) {
        // Expired entries are irrelevant: the challenge itself is expired too.
        map.delete(nonce);
        return false;
      }
      return true;
    },
    add(nonce, expiresAt, now = Date.now()) {
      if (map.size >= max) purgeExpired(now);
      if (map.size >= max) return false; // full of live entries: fail closed
      map.set(nonce, expiresAt);
      return true;
    },
  };
}

function keyFrom(secret: string): Buffer {
  if (typeof secret !== "string" || secret.length < 32)
    throw new Error("CAPTCHA_SECRET must be set to a random string of at least 32 characters.");
  return createHash("sha256").update(secret).digest();
}

function seal(secret: string, payload: object): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64url");
}

function open(secret: string, sealed: string): Record<string, unknown> | null {
  try {
    const buf = Buffer.from(sealed, "base64url");
    if (buf.length < 12 + 16 + 2) return null;
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    const dec = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
    const obj = JSON.parse(dec.toString("utf8"));
    return obj && typeof obj === "object" ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function createChallenge(secret: string, now: number = Date.now()): Challenge {
  const ops = ["+", "-", "×"] as const;
  const op = ops[randomInt(0, ops.length)];
  let a = randomInt(2, 13);
  let b = randomInt(2, 10);
  if (op === "-" && b > a) [a, b] = [b, a];
  const answer = op === "+" ? a + b : op === "-" ? a - b : a * b;
  const sealed = seal(secret, {
    ans: answer,
    exp: now + CAPTCHA_TTL_MS,
    n: randomBytes(12).toString("base64url"),
  });
  return { question: `${a} ${op} ${b} = ?`, sealed };
}

export function verifyChallenge(
  secret: string,
  sealed: string | undefined | null,
  answerRaw: unknown,
  store: ConsumedStore,
  now: number = Date.now(),
): VerifyResult {
  if (!sealed) return { ok: false, reason: "missing" };
  const p = open(secret, sealed);
  if (!p || typeof p.ans !== "number" || typeof p.exp !== "number" || typeof p.n !== "string")
    return { ok: false, reason: "malformed" };
  if (store.has(p.n, now)) return { ok: false, reason: "replayed" };
  if (now > p.exp) return { ok: false, reason: "expired" };

  // Any attempt that reaches this point consumes the challenge (wrong or
  // malformed answers too), so a challenge cannot be brute-forced. If the
  // consumed-nonce store cannot record it, fail closed instead of accepting
  // an answer whose replay could not be prevented.
  if (!store.add(p.n, p.exp, now)) return { ok: false, reason: "unavailable" };

  const given = typeof answerRaw === "string" ? answerRaw.trim() : "";
  if (!/^-?\d{1,4}$/.test(given)) return { ok: false, reason: "wrong" };
  const a = Buffer.from(String(parseInt(given, 10)));
  const b = Buffer.from(String(p.ans));
  const equal = a.length === b.length && timingSafeEqual(a, b);
  return equal ? { ok: true } : { ok: false, reason: "wrong" };
}

/** Test helper: reads the answer out of a sealed challenge. Never used by app code. */
export function __peekAnswerForTests(secret: string, sealed: string): number | null {
  const p = open(secret, sealed);
  return p && typeof p.ans === "number" ? p.ans : null;
}


export type SharedConsumedStore = {
  /** Atomic and globally shared. Returns unavailable rather than accepting without replay protection. */
  consume(nonce: string, expiresAt: number, now?: number): Promise<"consumed" | "replayed" | "unavailable">;
};

/** Verifies a CAPTCHA using a persistent, atomic nonce store shared by all server instances. */
export async function verifyChallengeWithStore(
  secret: string,
  sealed: string | undefined | null,
  answerRaw: unknown,
  store: SharedConsumedStore,
  now: number = Date.now(),
): Promise<VerifyResult> {
  if (!sealed) return { ok: false, reason: "missing" };
  const p = open(secret, sealed);
  if (!p || typeof p.ans !== "number" || typeof p.exp !== "number" || typeof p.n !== "string")
    return { ok: false, reason: "malformed" };
  if (now >= p.exp) return { ok: false, reason: "expired" };

  let consumed: "consumed" | "replayed" | "unavailable";
  try {
    consumed = await store.consume(p.n, p.exp, now);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (consumed === "unavailable") return { ok: false, reason: "unavailable" };
  if (consumed === "replayed") return { ok: false, reason: "replayed" };

  const given = typeof answerRaw === "string" ? answerRaw.trim() : "";
  if (!/^-?\d{1,4}$/.test(given)) return { ok: false, reason: "wrong" };
  const a = Buffer.from(String(parseInt(given, 10)));
  const b = Buffer.from(String(p.ans));
  const equal = a.length === b.length && timingSafeEqual(a, b);
  return equal ? { ok: true } : { ok: false, reason: "wrong" };
}
