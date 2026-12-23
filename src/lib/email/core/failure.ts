const ALLOWED_FAILURE_CODES = new Set([
  "smtp_auth_failed",
  "smtp_timeout",
  "smtp_connection_failed",
  "smtp_rejected",
  "provider_error",
  "template_error",
  "recipient_lookup_failed",
  "recipient_invalid",
]);

export function classifyEmailFailure(error: unknown): string {
  const details = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = typeof details.code === "string" ? details.code : "";
  if (code === "EAUTH") return "smtp_auth_failed";
  if (["ETIMEDOUT", "ESOCKET", "ETIMEOUT"].includes(code)) return "smtp_timeout";
  if (["ECONNECTION", "EDNS", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENOTFOUND"].includes(code)) return "smtp_connection_failed";
  if (["ERECIPIENT_REJECTED", "EENVELOPE"].includes(code)) return "smtp_rejected";
  if (error instanceof Error && error.message === "INVALID_EMAIL_SITE_ORIGIN") return "template_error";
  return "provider_error";
}

export function isSafeEmailFailureCode(code: string | null): boolean {
  return code !== null && ALLOWED_FAILURE_CODES.has(code);
}

export function isRetryableEmailFailureCode(code: string): boolean {
  return [
    "smtp_timeout",
    "smtp_connection_failed",
    "provider_error",
    "recipient_lookup_failed",
  ].includes(code);
}
