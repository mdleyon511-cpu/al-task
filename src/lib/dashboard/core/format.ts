// Display helpers. Pure module. Dates are shown in UTC on purpose (see stats.ts).
export function formatWhen(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Unknown date";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(new Date(ms)) + " UTC";
}

/** Name used in the welcome line. Never falls back to the e-mail address. */
export function welcomeName(username: string | null | undefined): string {
  return username && username.trim() ? username.trim() : "there";
}
