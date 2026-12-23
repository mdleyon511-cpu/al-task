// Phase 11.4: account security flows. Identity is taken only from the Auth session.
import { fail, gate, ok, type ActionState, type Limiter } from "../common/core/flow.ts";
import { validateEmailChange, validatePasswordChange } from "./core.ts";

type SecurityAuthError = { code?: string; status?: number; message?: string } | null;
type SecurityAuthResult = { error: SecurityAuthError };

export type SecurityAuthClient = {
  signInWithPassword(args: { email: string; password: string }): Promise<SecurityAuthResult>;
  updateUser(attrs: {
    password?: string;
    email?: string;
    options?: { emailRedirectTo?: string };
  }): Promise<SecurityAuthResult>;
  signOut(options: { scope: "others" }): Promise<SecurityAuthResult>;
};

export type SecurityUser = {
  id: string;
  email: string | null;
  emailConfirmed: boolean;
} | null;

export type SecurityDeps = {
  auth: SecurityAuthClient;
  user: SecurityUser;
  limiter: Limiter;
  ip: string | null;
};

const GENERIC = "We couldn't complete this security change. Please try again.";
const RATE_LIMITED = "Too many security changes were requested. Wait a little and try again.";

function authenticationMessage(error: SecurityAuthError): string {
  if (error?.status === 429 || error?.code === "over_request_rate_limit") return RATE_LIMITED;
  if (error?.code === "invalid_credentials") return "The current password is incorrect. Check it and try again.";
  return GENERIC;
}

async function verifyCurrentPassword(
  deps: SecurityDeps,
  password: string,
): Promise<ActionState<never> | null> {
  if (!deps.user?.email) return fail("Your account does not have an email/password sign-in address.");
  try {
    const { error } = await deps.auth.signInWithPassword({ email: deps.user.email, password });
    return error ? fail(authenticationMessage(error), { currentPassword: "The current password could not be verified." }) : null;
  } catch {
    return fail(GENERIC);
  }
}

export async function changePasswordFlow(
  deps: SecurityDeps,
  raw: Record<string, unknown>,
): Promise<ActionState<undefined>> {
  const blocked = await gate(deps, "account-security-password", { max: 5, windowMs: 10 * 60_000 });
  if (blocked) return blocked;

  const errors = validatePasswordChange(raw);
  if (Object.keys(errors).length) return fail("Review the highlighted fields and try again.", errors);

  const currentPassword = raw.currentPassword as string;
  const newPassword = raw.newPassword as string;
  const verified = await verifyCurrentPassword(deps, currentPassword);
  if (verified) return verified;

  try {
    const { error } = await deps.auth.updateUser({ password: newPassword });
    if (error?.code === "weak_password") {
      return fail("Choose a stronger password that meets the account password rules.", {
        newPassword: "This password was rejected as too weak or too common.",
      });
    }
    if (error?.code === "same_password") {
      return fail("Choose a password you have not used before.", {
        newPassword: "Use a different password.",
      });
    }
    if (error) return fail(error.status === 429 ? RATE_LIMITED : GENERIC);
    return ok("Your password has been changed.");
  } catch {
    return fail(GENERIC);
  }
}

export async function changeEmailFlow(
  deps: SecurityDeps,
  raw: Record<string, unknown>,
  emailRedirectTo: string,
): Promise<ActionState<undefined>> {
  const blocked = await gate(deps, "account-security-email", { max: 3, windowMs: 15 * 60_000 });
  if (blocked) return blocked;
  if (!deps.user?.email) return fail("Your account email could not be loaded. Sign in again.");

  const checked = validateEmailChange(raw, deps.user.email);
  if (!checked.email) return fail("Review the highlighted fields and try again.", checked.errors);

  const verified = await verifyCurrentPassword(deps, raw.currentPassword as string);
  if (verified) return verified;

  try {
    const { error } = await deps.auth.updateUser({
      email: checked.email,
      options: { emailRedirectTo },
    });
    if (error?.code === "email_exists" || error?.code === "user_already_exists") {
      return fail("That email address is already associated with an account.", {
        newEmail: "Choose another email address.",
      });
    }
    if (error?.status === 429 || error?.code === "over_email_send_rate_limit") {
      return fail("Too many email change requests. Wait before trying again.");
    }
    if (error) return fail(GENERIC);
    return ok("Email change requested. Follow the confirmation instructions sent by AL Task before the new address becomes active.");
  } catch {
    return fail(GENERIC);
  }
}

export async function signOutOtherSessionsFlow(
  deps: SecurityDeps,
): Promise<ActionState<undefined>> {
  const blocked = await gate(deps, "account-security-sessions", { max: 3, windowMs: 10 * 60_000 });
  if (blocked) return blocked;

  try {
    const { error } = await deps.auth.signOut({ scope: "others" });
    if (error) return fail(error.status === 429 ? RATE_LIMITED : GENERIC);
    return ok("Other active sessions have been signed out. This browser session remains active.");
  } catch {
    return fail(GENERIC);
  }
}
