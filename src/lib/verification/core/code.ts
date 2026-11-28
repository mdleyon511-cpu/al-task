// Bio verification code. Pure module (node:crypto only). The plain code is shown to the worker once and is never stored:
// the database keeps only its SHA-256 hash (network_account_verification_requests.code_hash, globally unique).
import { createHash, randomBytes } from "node:crypto";

/** Crockford base32 without I, L, O, U: no look-alike characters, so OCR and humans agree on what was written. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_CHARS = 16; // 16 x 5 bits = 80 bits of entropy
export const CODE_PREFIX = "AL";
export const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
export const MIN_TTL_MS = 10 * 60 * 1000;
export const MAX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type RandomBytes = (n: number) => Uint8Array;

/** "AL-XXXX-XXXX-XXXX-XXXX". Uses rejection-free sampling: 256 % 32 === 0, so the low 5 bits of a byte are uniform. */
export function generateCode(rand: RandomBytes = (n) => randomBytes(n)): string {
  const bytes = rand(CODE_CHARS);
  if (bytes.length < CODE_CHARS) throw new Error("random source returned too few bytes");
  let s = "";
  for (let i = 0; i < CODE_CHARS; i++) s += ALPHABET[bytes[i] & 31];
  return `${CODE_PREFIX}-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}`;
}

/** Canonical form used for hashing and matching: upper case, separators removed, OCR confusables folded (O->0, I/L->1, U->V). */
export function canonicalCode(input: string): string {
  return input.toUpperCase().replace(/[\s\-_.:·]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1").replace(/U/g, "V");
}

/** Hex SHA-256 of the canonical code (matches the database check code_hash ~ '^[0-9a-f]{64}$'). */
export function hashCode(code: string): string {
  return createHash("sha256").update(canonicalCode(code)).digest("hex");
}

const SHAPE = /^AL-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
export const isWellFormedCode = (code: string): boolean => SHAPE.test(code);

export function expiryFrom(now: Date, ttlMs: number = DEFAULT_TTL_MS): Date {
  if (!Number.isFinite(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > MAX_TTL_MS) throw new Error("invalid verification code lifetime");
  return new Date(now.getTime() + ttlMs);
}

/** Constant-time comparison of two hex digests. */
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const FOLDED_CODE = /^[0-9A-HJKMNP-TV-Z]{16}$/;
/**
 * True when `text` contains a code whose hash equals `hashHex`. The plain code is never stored, so the server cannot search for it:
 * it extracts every code-shaped token from the (canonicalised) text, hashes it, and compares in constant time.
 */
export function codeMatchesHash(text: string, hashHex: string): boolean {
  const c = canonicalCode(text); // "AL" becomes "A1" after folding, as in hashCode()
  let found = false;
  for (let i = c.indexOf("A1"); i !== -1; i = c.indexOf("A1", i + 1)) {
    const body = c.slice(i + 2, i + 18);
    if (!FOLDED_CODE.test(body)) continue;
    const h = createHash("sha256").update(c.slice(i, i + 18)).digest("hex");
    if (sameHash(h, hashHex)) found = true; // no early exit: constant work per candidate
  }
  return found;
}
