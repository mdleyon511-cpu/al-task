const SAFE_RECIPIENT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Accept ordinary mailbox addresses; reject whitespace, header breaks and overlong input. */
export function isSafeRecipientEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && SAFE_RECIPIENT_EMAIL.test(value);
}
