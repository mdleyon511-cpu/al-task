// Framework-independent auth flows. Server Actions / route handlers are thin
// wrappers around these functions, which makes them testable with mocks
// (no network, no Supabase). Imports use explicit .ts extensions so that Node's
// type-stripping test runner can load them (tsconfig: allowImportingTsExtensions).
import type { VerifyResult } from "./captcha.ts";
import type { Limiter } from "./rate-limit.ts";
import { safeNextPath } from "./redirect.ts";
import {
  normaliseEmail,
  PROFILE_COLUMNS,
  validateEmail,
  validateLogin,
  validateProfile,
  validateReset,
  validateSignup,
  type FieldErrors,
} from "./validation.ts";

export type ActionState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: FieldErrors;
  /** Tells the client to fetch a fresh CAPTCHA challenge. */
  refreshCaptcha?: boolean;
  /** Set by login/reset; the Server Action performs the actual redirect. */
  redirectTo?: string;
  cooldownSec?: number;
  /** Non-sensitive values echoed back so the form can refill (never passwords). */
  values?: Record<string, string>;
  /** Profile form only: the last values known to be saved in the database. */
  saved?: Record<string, string>;
  /** Unique per response; lets the UI restart timers without render-time state updates. */
  stamp?: number;
};

type AuthError = { message: string; code?: string; status?: number } | null;

export type AuthClient = {
  auth: {
    signUp(args: {
      email: string;
      password: string;
      options?: { emailRedirectTo?: string };
    }): Promise<{ data: { session: unknown | null; user: unknown | null }; error: AuthError }>;
    signInWithPassword(args: { email: string; password: string }): Promise<{ data: unknown; error: AuthError }>;
    signOut(): Promise<{ error: AuthError }>;
    resend(args: { type: "signup"; email: string; options?: { emailRedirectTo?: string } }): Promise<{ data: unknown; error: AuthError }>;
    resetPasswordForEmail(email: string, options?: { redirectTo?: string }): Promise<{ data: unknown; error: AuthError }>;
    updateUser(attrs: { password: string }): Promise<{ data: unknown; error: AuthError }>;
    verifyOtp(args: { token_hash: string; type: "signup" | "email" | "recovery" | "email_change" } | { email: string; token: string; type: "email" | "recovery" }): Promise<{ data: unknown; error: AuthError }>;
    exchangeCodeForSession(code: string): Promise<{ data: unknown; error: AuthError }>;
    getUser(): Promise<{ data: { user: { id: string; email?: string | null } | null }; error: AuthError }>;
  };
};

export type ProfileClient = {
  from(table: "profiles"): {
    update(values: Record<string, unknown>): {
      eq(column: "id", value: string): {
        select(columns: string): {
          maybeSingle(): Promise<{ data: unknown | null; error: { message: string; code?: string } | null }>;
        };
      };
    };
  };
};

type Raw = Record<string, unknown>;

const GENERIC_ERROR = "Something went wrong. Please try again.";
const TOO_MANY = (s: number) => `Too many attempts. Please wait ${s} seconds and try again.`;

async function throttled(limiter: Limiter, key: string | null, limit: number, windowMs: number): Promise<ActionState | null> {
  if (key === null) return null; // no trusted client IP: IP-keyed limit is skipped (see docs, trust model)
  const r = await limiter.hit(key, limit, windowMs);
  return r.ok ? null : { status: "error", message: TOO_MANY(r.retryAfterSec), cooldownSec: r.retryAfterSec };
}
const ipKey = (prefix: string, ip: string | null) => (ip ? `${prefix}:${ip}` : null);

// ------------------------------------------------------------------ sign up
export async function signUpFlow(
  deps: {
    client: AuthClient;
    verifyCaptcha: (answer: unknown) => VerifyResult | Promise<VerifyResult>;
    limiter: Limiter;
    ip: string | null;
    emailRedirectTo: string;
  },
  raw: Raw,
): Promise<ActionState> {
  const t = await throttled(deps.limiter, ipKey("signup", deps.ip), 5, 10 * 60_000);
  if (t) return t;

  const fieldErrors = validateSignup({
    email: raw.email,
    password: raw.password,
    confirmPassword: raw.confirmPassword,
  });
  if (Object.keys(fieldErrors).length) return { status: "error", fieldErrors, refreshCaptcha: true };

  const cap = await deps.verifyCaptcha(raw.captcha);
  if (!cap.ok) {
    if (cap.reason === "unavailable")
      return { status: "error", refreshCaptcha: true, message: "Verification is temporarily unavailable. Please try again in a few minutes." };
    return {
      status: "error",
      refreshCaptcha: true,
      fieldErrors: {
        captcha:
          cap.reason === "expired"
            ? "The question expired. Answer the new one."
            : "Incorrect answer. Answer the new question.",
      },
    };
  }

  const perEmail = await deps.limiter.hit(`signup-email:${normaliseEmail(raw.email)}`, 3, 10 * 60_000);
  if (!perEmail.ok) return { status: "error", refreshCaptcha: true, message: TOO_MANY(perEmail.retryAfterSec), cooldownSec: perEmail.retryAfterSec };

  const { data, error } = await deps.client.auth.signUp({
    email: normaliseEmail(raw.email),
    password: raw.password as string,
    options: { emailRedirectTo: deps.emailRedirectTo },
  });

  if (error) {
    if (error.code === "weak_password")
      return { status: "error", refreshCaptcha: true, fieldErrors: { password: "That password is too weak or too common. Choose a stronger one." } };
    if (error.code === "over_email_send_rate_limit" || error.status === 429)
      return { status: "error", refreshCaptcha: true, message: "Too many emails were requested. Please wait a few minutes and try again." };
    return { status: "error", refreshCaptcha: true, message: GENERIC_ERROR };
  }

  // Email confirmation is required: no session is expected. The same message is
  // shown whether or not the address already has an account (anti-enumeration).
  if (data.session) {
    // Unexpected (confirmation disabled in the project): never claim "check your email".
    return { status: "success", message: "Account created. You are signed in.", redirectTo: "/profile/setup" };
  }
  return {
    status: "success",
    message: "Check your email. If this address can be registered, we have sent a confirmation link. You can sign in after confirming it.",
  };
}

// -------------------------------------------------------------------- login
// Invalid password, unknown address and unconfirmed address all produce the SAME
// generic response, so the form cannot be used to learn whether an account exists
// or is verified. Unconfirmed users are pointed to the resend flow generically.
export const LOGIN_ERROR = "Invalid email or password. If you have just registered, confirm your email first (you can request a new confirmation link).";

export async function loginFlow(
  deps: { client: AuthClient; limiter: Limiter; ip: string | null },
  raw: Raw,
  next?: string | null,
): Promise<ActionState> {
  const t = await throttled(deps.limiter, ipKey("login", deps.ip), 10, 60_000);
  if (t) return t;

  const fieldErrors = validateLogin({ email: raw.email, password: raw.password });
  if (Object.keys(fieldErrors).length) return { status: "error", fieldErrors };

  const email = normaliseEmail(raw.email);
  // Per-address limit (also the only limit when no trusted client IP is known).
  const te = await throttled(deps.limiter, `login-email:${email}`, 10, 60_000);
  if (te) return te;

  const { error } = await deps.client.auth.signInWithPassword({ email, password: raw.password as string });
  if (error) {
    if (error.status === 429 || error.code === "over_request_rate_limit")
      return { status: "error", message: "Too many attempts. Please wait a moment and try again." };
    return { status: "error", message: LOGIN_ERROR };
  }
  return { status: "success", redirectTo: safeNextPath(next) };
}

// ----------------------------------------------------- resend confirmation
export async function resendConfirmationFlow(
  deps: { client: AuthClient; limiter: Limiter; ip: string | null; emailRedirectTo: string },
  raw: Raw,
): Promise<ActionState> {
  const neutral: ActionState = {
    status: "success",
    message: "If this address is waiting for confirmation, a new link is on its way.",
    cooldownSec: 60,
  };
  const t = await throttled(deps.limiter, ipKey("resend-ip", deps.ip), 5, 10 * 60_000);
  if (t) return t;
  const emailError = validateEmail(raw.email);
  if (emailError) return { status: "error", fieldErrors: { email: emailError } };
  const email = normaliseEmail(raw.email);
  if (!(await deps.limiter.hit(`resend-email:${email}`, 1, 60_000)).ok) return neutral;
  // Errors (unknown, already confirmed, provider limits) are deliberately hidden.
  await deps.client.auth.resend({ type: "signup", email, options: { emailRedirectTo: deps.emailRedirectTo } });
  return neutral;
}

// ------------------------------------------------------- verify email OTP
export async function verifyEmailCodeFlow(
  deps: { client: AuthClient; limiter: Limiter; ip: string | null; mode: "signup" | "recovery" },
  raw: Raw,
): Promise<ActionState> {
  const emailError = validateEmail(raw.email);
  if (emailError) return { status: "error", fieldErrors: { email: emailError } };
  const email = normaliseEmail(raw.email);
  const ipLimit = await throttled(deps.limiter, ipKey("verify-" + deps.mode + "-ip", deps.ip), 10, 10 * 60_000);
  if (ipLimit) return { ...ipLimit, values: { email } };

  const token = typeof raw.token === "string" ? raw.token : "";
  if (!/^\d{6}$/.test(token)) {
    return { status: "error", fieldErrors: { token: "Enter the 6-digit code from your email." }, values: { email } };
  }

  const addressLimit = await deps.limiter.hit("verify-" + deps.mode + "-email:" + email, 6, 10 * 60_000);
  if (!addressLimit.ok) {
    return { status: "error", message: TOO_MANY(addressLimit.retryAfterSec), cooldownSec: addressLimit.retryAfterSec, values: { email } };
  }

  const { error } = await deps.client.auth.verifyOtp({
    email,
    token,
    type: deps.mode === "signup" ? "email" : "recovery",
  });
  if (error) {
    return { status: "error", message: "The code is invalid or has expired. Request a new email and try again.", values: { email } };
  }
  return { status: "success", message: "Email verified.", redirectTo: deps.mode === "signup" ? "/profile/setup" : "/reset-password" };
}

// ----------------------------------------------------------- forgot password
export async function forgotPasswordFlow(
  deps: { client: AuthClient; limiter: Limiter; ip: string | null; redirectTo: string },
  raw: Raw,
): Promise<ActionState> {
  const neutral: ActionState = {
    status: "success",
    message: "If an account exists for that address, a password reset link is on its way.",
    cooldownSec: 60,
  };
  const t = await throttled(deps.limiter, ipKey("forgot-ip", deps.ip), 5, 10 * 60_000);
  if (t) return t;

  const emailError = validateEmail(raw.email);
  if (emailError) return { status: "error", fieldErrors: { email: emailError } };

  const email = normaliseEmail(raw.email);
  // Per-address cooldown: answer neutrally without contacting Supabase.
  if (!(await deps.limiter.hit(`forgot-email:${email}`, 1, 60_000)).ok) return neutral;

  // Errors (including unknown address) are deliberately not surfaced.
  await deps.client.auth.resetPasswordForEmail(email, { redirectTo: deps.redirectTo });
  return neutral;
}

// ------------------------------------------------------------ reset password
export async function resetPasswordFlow(
  deps: { client: AuthClient; limiter: Limiter; ip: string | null },
  raw: Raw,
): Promise<ActionState> {
  const t = await throttled(deps.limiter, ipKey("reset", deps.ip), 10, 10 * 60_000);
  if (t) return t;

  const fieldErrors = validateReset({ password: raw.password, confirmPassword: raw.confirmPassword });
  if (Object.keys(fieldErrors).length) return { status: "error", fieldErrors };

  // A valid recovery session is required; verified with the Auth server.
  const { data: u, error: ue } = await deps.client.auth.getUser();
  if (ue || !u.user)
    return { status: "error", message: "This reset link is invalid or has expired. Request a new one." };

  const { error } = await deps.client.auth.updateUser({ password: raw.password as string });
  if (error) {
    if (error.code === "weak_password")
      return { status: "error", fieldErrors: { password: "That password is too weak or too common. Choose a stronger one." } };
    if (error.code === "same_password")
      return { status: "error", fieldErrors: { password: "Choose a password you have not used before." } };
    return { status: "error", message: "Could not update the password. The link may have expired; request a new one." };
  }
  await deps.client.auth.signOut(); // force a fresh login with the new password
  return { status: "success", redirectTo: "/login?notice=password-updated" };
}

// ------------------------------------------------------------ email confirm
export type ConfirmParams = { token_hash?: string | null; type?: string | null; code?: string | null; next?: string | null };
export type ConfirmResult = { ok: true; redirectTo: string } | { ok: false; reason: "invalid" | "expired" };

const OTP_TYPES = ["signup", "email", "recovery", "email_change"] as const;
type OtpType = (typeof OTP_TYPES)[number];

export async function confirmFlow(client: AuthClient, p: ConfirmParams): Promise<ConfirmResult> {
  const tokenHash = p.token_hash ?? "";
  const code = p.code ?? "";

  if (tokenHash) {
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(tokenHash)) return { ok: false, reason: "invalid" };
    if (!OTP_TYPES.includes(p.type as OtpType)) return { ok: false, reason: "invalid" };
    const type = p.type as OtpType;
    const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return { ok: false, reason: "expired" };
    return { ok: true, redirectTo: type === "recovery" ? "/reset-password" : safeNextPath(p.next, "/profile/setup") };
  }
  if (code) {
    if (!/^[A-Za-z0-9_-]{8,200}$/.test(code)) return { ok: false, reason: "invalid" };
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (error) return { ok: false, reason: "expired" };
    // A recovery redirect carries next=/reset-password.
    return { ok: true, redirectTo: p.next === "/reset-password" ? "/reset-password" : safeNextPath(p.next, "/profile/setup") };
  }
  return { ok: false, reason: "invalid" };
}

// ------------------------------------------------------------------ profile
const toStrings = (v: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(PROFILE_COLUMNS.map((k) => [k, v[k] === null || v[k] === undefined ? "" : String(v[k])]));

/** Keeps only the known profile keys, as strings. Used for values coming back from the browser. */
export function sanitiseSavedValues(v: unknown): Record<string, string> {
  return toStrings(v && typeof v === "object" ? (v as Record<string, unknown>) : {});
}

export async function updateProfileFlow(
  deps: {
    client: ProfileClient;
    userId: string | null;
    /** From an Auth-server-confirmed user (getUser), not from JWT claims alone. */
    emailConfirmed: boolean;
    limiter: Limiter;
    ip: string | null;
    today?: Date;
    /** Last values known to be saved (from the previous action state). */
    previousSaved?: Record<string, string>;
  },
  raw: Raw,
): Promise<ActionState> {
  const saved = deps.previousSaved;
  const fail = (s: ActionState): ActionState => ({ ...s, saved });
  if (!deps.userId) return fail({ status: "error", message: "Please sign in again." });
  if (!deps.emailConfirmed)
    return fail({ status: "error", message: "Please confirm your email address before editing your profile." });
  const t = await throttled(deps.limiter, `profile:${deps.userId}`, 30, 10 * 60_000);
  if (t) return fail(t);

  const typed = toStrings(raw);
  const { value, errors } = validateProfile(raw, deps.today);
  if (Object.keys(errors).length)
    return fail({ status: "error", fieldErrors: errors, message: "Please fix the highlighted fields.", values: typed });

  // Only the allow-listed columns in `value` are sent. The row is addressed by
  // the authenticated user's id; RLS enforces ownership again in the database.
  const { data, error } = await deps.client
    .from("profiles")
    .update({ ...value })
    .eq("id", deps.userId)
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") return fail({ status: "error", fieldErrors: { username: "That username is already taken." }, values: typed });
    if (error.code === "23514") return fail({ status: "error", message: "Some values are not allowed. Please check the form.", values: typed });
    return fail({ status: "error", message: GENERIC_ERROR, values: typed });
  }
  if (!data) return fail({ status: "error", message: "Profile not found.", values: typed });

  // Success: echo the NORMALISED values that were stored, and make them the new baseline.
  const stored = toStrings(value);
  return { status: "success", message: "Profile saved.", values: stored, saved: stored };
}
