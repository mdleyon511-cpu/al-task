// Account verification flows (bio code + screenshot). Pure module with injected dependencies, like networks/core/flows.ts.
// Trust model (see docs/VERIFICATION_CAPABILITY_MATRIX.md):
//   * The worker proves nothing by uploading an image: OCR is a hint, never proof. Automatic verification happens only when an
//     official adapter reads the PUBLIC profile and finds the code in the bio.
//   * Networks without a reliable adapter (16 of 20) -> secure manual review, no attempt consumed, Admin decides with a signed URL.
//   * The three-attempt limit lives in the database (trigger on network_account_verification_attempts); this code only reports it.
//   * The user id always comes from the verified session. The plain code is shown once and never stored: only its SHA-256 is.
import { randomUUID } from "node:crypto";
import { ADAPTERS, sameIdentity, type AdapterCtx, type AdapterOutcome } from "./adapters.ts";
import { capabilityFor } from "./capability.ts";
import { codeMatchesHash, expiryFrom, generateCode, hashCode, type RandomBytes } from "./code.ts";
import { IMAGE_ERROR_TEXT, validateImage } from "./image.ts";
import { matchScreenshot, type OcrEngine } from "./ocr.ts";

export type QueryResult = { data: unknown; error: { message?: string; code?: string } | null };
export interface UserClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<QueryResult>;
  from(table: string): { select(columns: string): { eq(col: string, val: string): { maybeSingle(): PromiseLike<QueryResult> } } };
}
export interface ServiceClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<QueryResult>;
  /** network_account_verification_requests row (code_hash is not readable by workers). */
  requestRow(requestId: string): PromiseLike<QueryResult>;
  /** Inserts into network_account_verification_attempts (column-grant insert) and returns attempt_number. */
  insertAttempt(row: { request_id: string; screenshot_path: string; result: "matched" | "not_matched"; failure_reason?: string }): PromiseLike<QueryResult>;
}
export interface EvidenceStorage { upload(path: string, bytes: Uint8Array, mime: string): Promise<boolean>; remove(path: string): Promise<void> }
export type Limiter = { hit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } | Promise<{ ok: boolean; retryAfterSec: number }> };
export type FlowUser = { id: string; emailConfirmed: boolean } | null;

export type VerifyDeps = {
  user: FlowUser; client: UserClient; service: ServiceClient; storage: EvidenceStorage; limiter: Limiter; ip: string | null;
  ocr: OcrEngine | null; adapterCtx: AdapterCtx; /** Server-side logging hook for unexpected failures (never shown to the user). */ onError?: (e: unknown) => void; random?: RandomBytes; now?: () => Date; uuid?: () => string;
};

export type StartState = { status: "idle" } | { status: "error"; message: string; stamp: number }
  | { status: "code"; code: string; expiresAt: string; attemptsRemaining: number; stamp: number };
export type SubmitState = { status: "idle" } | { status: "error"; message: string; stamp: number }
  | { status: "verified" | "retry" | "manual_review"; message: string; attemptsRemaining: number | null; stamp: number };
export const IDLE = { status: "idle" } as const;

const GENERIC = "Something went wrong. Please try again.";
const SIGN_IN = "Your session has expired. Please sign in again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const START_LIMIT = { max: 10, windowMs: 10 * 60_000 };
export const SUBMIT_LIMIT = { max: 10, windowMs: 10 * 60_000 };

export function mapVerifyError(e: { message?: string; code?: string } | null | undefined): string {
  const m = String(e?.message ?? "");
  const has = (t: string) => new RegExp(`(^|[^a-z0-9_])${t}($|[^a-z0-9_])`).test(m);
  if (has("verification_attempts_exhausted")) return "You have used all 3 automatic attempts. Your account is in manual review.";
  if (has("network_account_not_pending")) return "This account is not waiting for verification.";
  if (has("verification_request_closed") || has("verification_request_not_open")) return "This verification request is closed.";
  if (has("verification_code_expired")) return "Your code expired. Get a new code and try again.";
  if (has("duplicate_evidence")) return "This screenshot was already submitted. Please take a new one.";
  if (has("network_account_not_found")) return "This account was not found.";
  return GENERIC;
}

const err = (message: string) => ({ status: "error" as const, message, stamp: Date.now() });

async function gate(d: VerifyDeps, key: string, lim: { max: number; windowMs: number }): Promise<ReturnType<typeof err> | null> {
  if (!d.user) return err(SIGN_IN);
  if (!d.user.emailConfirmed) return err("Please confirm your e-mail address first.");
  const r = await d.limiter.hit(`${key}:${d.user.id}`, lim.max, lim.windowMs);
  if (!r.ok) return err(`Too many attempts. Please wait ${r.retryAfterSec} seconds and try again.`);
  if (d.ip) {
    const r2 = await d.limiter.hit(`${key}-ip:${d.ip}`, lim.max * 5, lim.windowMs);
    if (!r2.ok) return err(`Too many attempts. Please wait ${r2.retryAfterSec} seconds and try again.`);
  }
  return null;
}

type Acc = { id: string; user_id: string; network_id: string; status: string; normalized_identifier: string };
async function loadAccount(d: VerifyDeps, accountId: string): Promise<{ acc: Acc; slug: string } | string> {
  const a = await d.client.from("user_network_accounts").select("id,user_id,network_id,status,normalized_identifier").eq("id", accountId).maybeSingle();
  const acc = a.data as Acc | null;
  // RLS already limits rows to the owner; the explicit check makes a wrong client wiring fail closed.
  if (a.error || !acc || acc.user_id !== d.user!.id) return "This account was not found.";
  if (acc.status !== "pending") return "This account is not waiting for verification.";
  const n = await d.client.from("networks").select("slug").eq("id", acc.network_id).maybeSingle();
  const slug = (n.data as { slug?: string } | null)?.slug;
  if (n.error || !slug) return GENERIC;
  return { acc, slug };
}

/** Issues (or renews) the bio code. The plain code is returned to this one response only. */
export async function startVerificationFlow(d: VerifyDeps, raw: { accountId?: unknown }): Promise<StartState> {
  const blocked = await gate(d, "verify-start", START_LIMIT);
  if (blocked) return blocked;
  const accountId = typeof raw.accountId === "string" ? raw.accountId : "";
  if (!UUID.test(accountId)) return err("This account was not found.");
  try {
    const loaded = await loadAccount(d, accountId);
    if (typeof loaded === "string") return err(loaded);
    const code = generateCode(d.random);
    const expires = expiryFrom((d.now ?? (() => new Date()))());
    const r = await d.service.rpc("issue_verification_code", { p_account_id: accountId, p_code_hash: hashCode(code), p_expires_at: expires.toISOString() });
    if (r.error) return err(mapVerifyError(r.error));
    const row = (Array.isArray(r.data) ? r.data[0] : r.data) as { attempts_used?: number } | null;
    const used = Number(row?.attempts_used ?? 0);
    return { status: "code", code, expiresAt: expires.toISOString(), attemptsRemaining: Math.max(0, 3 - used), stamp: Date.now() };
  } catch (e) {
    d.onError?.(e);
    return err(GENERIC);
  }
}

export type SubmitInput = { accountId: unknown; file: { bytes: Uint8Array } | null };

export async function submitScreenshotFlow(d: VerifyDeps, raw: SubmitInput): Promise<SubmitState> {
  const blocked = await gate(d, "verify-shot", SUBMIT_LIMIT);
  if (blocked) return blocked;
  const accountId = typeof raw.accountId === "string" ? raw.accountId : "";
  if (!UUID.test(accountId)) return err("This account was not found.");
  if (!raw.file) return err("Choose a screenshot to upload.");
  const uuid = d.uuid ?? randomUUID;
  let storedPath: string | null = null;
  try {
    // Keep the hourly evidence budget on the same atomic, HMAC-backed store as all other production limits.
    // The old consume_rate_limit RPC is not present in the hosted catalog and must not be recreated.
    const budget = await d.limiter.hit(`verify-shot-hour:${d.user!.id}`, 12, 60 * 60_000);
    if (!budget.ok) return err(`Too many screenshots in the last hour. Please wait ${budget.retryAfterSec} seconds and try again.`);

    const loaded = await loadAccount(d, accountId);
    if (typeof loaded === "string") return err(loaded);
    const { acc, slug } = loaded;

    const st = await d.client.rpc("get_my_verification_state", { p_account_id: accountId });
    const state = (Array.isArray(st.data) ? st.data[0] : st.data) as { request_id: string; status: string; attempts_remaining: number; code_expired: boolean } | null;
    if (st.error || !state) return err("Get a verification code first.");
    if (state.status !== "pending") return err("This verification request is closed.");
    if (state.code_expired) return err("Your code expired. Get a new code and try again.");
    if (state.attempts_remaining <= 0) return err("You have used all 3 automatic attempts. Your account is in manual review.");

    const v = validateImage(raw.file.bytes);
    if (!v.ok) return err(IMAGE_ERROR_TEXT[v.error]);
    const img = v.image;

    const dup = await d.service.rpc("is_screenshot_duplicate", { p_sha256: img.sha256 });
    if (dup.error) return err(GENERIC);
    if (dup.data === true) return err("This screenshot was already submitted. Please take a new one.");

    const reqRow = await d.service.requestRow(state.request_id);
    const hash = (reqRow.data as { code_hash?: string; user_id?: string } | null)?.code_hash;
    if (reqRow.error || !hash || (reqRow.data as { user_id?: string }).user_id !== d.user!.id) return err(GENERIC);
    const hasCode = (t: string) => codeMatchesHash(t, hash);

    storedPath = `${d.user!.id}/${state.request_id}/${uuid()}.${img.ext}`;
    if (!(await d.storage.upload(storedPath, img.bytes, img.mime))) { storedPath = null; return err("The screenshot could not be saved. Please try again."); }

    const ocr = await matchScreenshot(d.ocr, img.bytes, img.mime, hasCode, acc.normalized_identifier);
    const cap = capabilityFor(slug);
    const adapter = cap?.adapter ? ADAPTERS[slug] : undefined;
    let outcome: AdapterOutcome = adapter ? await adapter({ identifier: acc.normalized_identifier, hasCode }, d.adapterCtx) : { outcome: "unsupported" };
    if (outcome.outcome === "verified" && !sameIdentity(slug, acc.normalized_identifier, outcome.facts.observedIdentifier)) {
      outcome = { outcome: "mismatch", reason: "identity_mismatch", facts: outcome.facts };
    }

    // A temporary outage is nobody's fault: nothing is recorded, no attempt is consumed, the image is not kept.
    if (outcome.outcome === "unavailable" && cap?.mode !== "manual") {
      await d.storage.remove(storedPath); storedPath = null;
      return err("We could not check the profile right now. Please try again in a few minutes.");
    }

    let decision: "verified" | "retry" | "manual_review";
    let attemptNumber: number | null = null;
    let adapterOutcome: "verified" | "mismatch" | "unsupported" | "unavailable" | "ocr_only" = outcome.outcome;
    let remaining: number | null = null;

    if (outcome.outcome === "verified" || outcome.outcome === "mismatch") {
      const facts = outcome.facts;
      let matched = outcome.outcome === "verified" && !!facts;
      let reason: string | undefined = outcome.outcome === "mismatch" ? outcome.reason : undefined;
      if (matched && facts) {
        const ev = await d.service.rpc("record_network_account_evidence", {
          p_account_id: accountId, p_profile_photo_present: facts.photoPresent, p_profile_is_public: facts.isPublic,
          p_public_post_count: facts.publicPostCount, p_observed_identifier: facts.observedIdentifier || acc.normalized_identifier, p_screenshot_path: storedPath,
        });
        if (ev.error) matched = false, reason = "evidence_not_recorded";
      }
      const ins = await d.service.insertAttempt({ request_id: state.request_id, screenshot_path: storedPath, result: matched ? "matched" : "not_matched", failure_reason: matched ? undefined : reason });
      if (ins.error && matched && /verification_evidence_required/.test(String(ins.error.message))) {
        // The profile read fine but does not meet the requirements (photo / public / enough public activity): counts as a failed attempt.
        const again = await d.service.insertAttempt({ request_id: state.request_id, screenshot_path: storedPath, result: "not_matched", failure_reason: "requirements_not_met" });
        if (again.error) throw Object.assign(new Error("attempt"), { cause: again.error });
        matched = false;
        attemptNumber = Number((again.data as { attempt_number?: number } | null)?.attempt_number ?? 0) || null;
      } else if (ins.error) {
        throw Object.assign(new Error("attempt"), { cause: ins.error });
      } else {
        attemptNumber = Number((Array.isArray(ins.data) ? ins.data[0] : ins.data as { attempt_number?: number } | null)?.attempt_number ?? 0) || null;
      }
      if (matched) { decision = "verified"; adapterOutcome = "verified"; }
      else { adapterOutcome = "mismatch"; decision = attemptNumber !== null && attemptNumber >= 3 ? "manual_review" : "retry"; remaining = attemptNumber === null ? null : Math.max(0, 3 - attemptNumber); }
    } else {
      // unsupported (or manual-only) network, or an adapter that cannot read the profile: secure manual review, attempt NOT consumed.
      if (outcome.outcome === "unsupported" && ocr.status === "ok" && ocr.codeFound && ocr.usernameFound) adapterOutcome = "ocr_only";
      const esc = await d.service.rpc("escalate_verification_to_manual_review", { p_request_id: state.request_id, p_reason: adapterOutcome });
      if (esc.error) throw Object.assign(new Error("escalate"), { cause: esc.error });
      decision = "manual_review";
    }

    let auditWriteFailed = false;
    try {
      const rec = await d.service.rpc("record_network_account_screenshot", {
        p_request_id: state.request_id, p_storage_path: storedPath, p_sha256: img.sha256, p_mime: img.mime, p_size: img.size, p_width: img.width, p_height: img.height,
        p_ocr_status: ocr.status, p_ocr_code_found: ocr.codeFound, p_ocr_username_found: ocr.usernameFound, p_ocr_confidence: ocr.confidence,
        p_adapter: cap?.adapter ?? "manual", p_outcome: adapterOutcome, p_decision: decision, p_attempt_number: attemptNumber,
      });
      auditWriteFailed = !!rec.error;
    } catch {
      auditWriteFailed = true;
    }
    // The verification attempt/decision may already be committed. Preserve its private evidence file
    // and return the decision; only emit a safe operational marker if metadata logging failed.
    if (auditWriteFailed) {
      try { d.onError?.(new Error("verification_screenshot_audit_write_failed")); } catch { /* logging must never change the decision */ }
    }

    if (decision === "verified") return { status: "verified", message: "Your account is verified.", attemptsRemaining: null, stamp: Date.now() };
    if (decision === "manual_review") return { status: "manual_review", message: adapterOutcome === "mismatch" ? "Automatic verification did not succeed after 3 attempts. Our team will review your account manually." : "Your screenshot was received. Our team will review this account manually.", attemptsRemaining: 0, stamp: Date.now() };
    return { status: "retry", message: `We could not find your code on the profile. Check the bio, then try again. ${remaining ?? 0} automatic ${remaining === 1 ? "attempt" : "attempts"} left.`, attemptsRemaining: remaining, stamp: Date.now() };
  } catch (e) {
    d.onError?.(e);
    const cause = (e as { cause?: { message?: string; code?: string } }).cause;
    if (storedPath) { try { await d.storage.remove(storedPath); } catch { /* best effort */ } }
    return err(cause ? mapVerifyError(cause) : GENERIC);
  }
}
