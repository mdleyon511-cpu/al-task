// OCR matching. Pure module. OCR text is only a HINT: it can be fooled (an edited image shows any text), so on its own it never
// verifies an account. It is used to (a) tell the worker early that the code is not visible, (b) give the Admin reviewer hints,
// and (c) cross-check what an official adapter found. The decision rules live in pipeline.ts.
import { canonicalCode } from "./code.ts";

export type OcrResult = { text: string; confidence: number };
/** Engines are injected: tesseract.js in production (see ocr-tesseract.ts), anything in tests. May throw -> treated as "unavailable". */
export interface OcrEngine { recognize(bytes: Uint8Array, mime: string): Promise<OcrResult> }

export type OcrMatch = { status: "ok" | "unclear" | "unavailable"; codeFound: boolean; usernameFound: boolean; confidence: number | null };

export const MIN_CONFIDENCE = 40; // below this the text is treated as unreadable

const fold = (s: string) => s.normalize("NFKC").toLowerCase();

/** The code may be wrapped over lines or broken by spaces/hyphens: compare the canonical forms with separators removed. */
export function findCode(text: string, code: string): boolean {
  const want = canonicalCode(code);
  if (want.length < 12) return false;
  return canonicalCode(text).includes(want);
}

/** Username is compared case-insensitively without a leading "@"; it must not be a fragment of a longer handle. */
export function findUsername(text: string, username: string): boolean {
  const u = fold(username.replace(/^@/, "")).trim();
  if (u.length < 2) return false;
  const esc = u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}._-])@?${esc}(?![\\p{L}\\p{N}_-])`, "u").test(fold(text));
}

export async function matchScreenshot(engine: OcrEngine | null, bytes: Uint8Array, mime: string, hasCode: (text: string) => boolean, username: string): Promise<OcrMatch> {
  if (!engine) return { status: "unavailable", codeFound: false, usernameFound: false, confidence: null };
  let r: OcrResult;
  try { r = await engine.recognize(bytes, mime); } catch { return { status: "unavailable", codeFound: false, usernameFound: false, confidence: null }; }
  const confidence = Number.isFinite(r.confidence) ? Math.max(0, Math.min(100, Math.round(r.confidence))) : 0;
  if (confidence < MIN_CONFIDENCE || !r.text.trim()) return { status: "unclear", codeFound: false, usernameFound: false, confidence };
  return { status: "ok", codeFound: hasCode(r.text), usernameFound: findUsername(r.text, username), confidence };
}
