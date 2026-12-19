// Phase 11.4: pure validation for account security actions.
import { normaliseEmail, validateEmail, validatePassword } from "../auth/core/validation.ts";

export type SecurityFieldErrors = Record<string, string>;

export function validatePasswordChange(raw: Record<string, unknown>): SecurityFieldErrors {
  const errors: SecurityFieldErrors = {};
  const current = raw.currentPassword;
  const next = raw.newPassword;
  const confirm = raw.confirmPassword;

  if (typeof current !== "string" || current.length === 0) {
    errors.currentPassword = "Enter your current password.";
  } else if (current.length > 72) {
    errors.currentPassword = "The current password is too long.";
  }

  const passwordError = validatePassword(next);
  if (passwordError) errors.newPassword = passwordError;
  else if (next === current) errors.newPassword = "Choose a password different from your current one.";

  if (typeof next === "string" && next !== confirm) {
    errors.confirmPassword = "The new passwords do not match.";
  }

  return errors;
}

export function validateEmailChange(
  raw: Record<string, unknown>,
  currentEmail: string | null,
): { email: string | null; errors: SecurityFieldErrors } {
  const errors: SecurityFieldErrors = {};
  const emailError = validateEmail(raw.newEmail);
  const email = normaliseEmail(raw.newEmail);

  if (emailError) errors.newEmail = emailError;
  else if (currentEmail && email === normaliseEmail(currentEmail)) {
    errors.newEmail = "Enter an email address different from your current one.";
  }

  if (typeof raw.currentPassword !== "string" || raw.currentPassword.length === 0) {
    errors.currentPassword = "Enter your current password to verify this change.";
  } else if ((raw.currentPassword as string).length > 72) {
    errors.currentPassword = "The current password is too long.";
  }

  return { email: Object.keys(errors).length ? null : email, errors };
}
