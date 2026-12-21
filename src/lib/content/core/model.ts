// Guides & Rules model: content-safety rules, limits, statuses, input validation. Pure module (no I/O).
// The SAFE_* expressions mirror private.content_is_safe() in supabase/migrations/20261215120000_phase09_guides_rules.sql;
// a test asserts the two stay identical. The database re-checks everything, this module only gives early, friendly errors.

/** Same patterns as the database function (case-insensitive where the SQL uses ~*). */
export const UNSAFE_LINK_RE = /\]\(\s*(javascript|vbscript|data|file)\s*:/i;
export const UNSAFE_TAG_RE = /<\s*\/?\s*(script|iframe|object|embed|style|svg|img|link|meta|form|input|button|base|math|video|audio|source|a|html|body|head)(\s|\/|>|$)/i;
// eslint-disable-next-line no-control-regex
export const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
/** Source strings of the three expressions as they appear in the SQL (used by the equality test). */
export const SQL_PATTERNS = {
  link: "\\]\\(\\s*(javascript|vbscript|data|file)\\s*:",
  tag: "<\\s*/?\\s*(script|iframe|object|embed|style|svg|img|link|meta|form|input|button|base|math|video|audio|source|a|html|body|head)(\\s|/|>|$)",
  control: "[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]",
} as const;

export function contentIsSafe(text: unknown): boolean {
  return typeof text === "string" && !UNSAFE_LINK_RE.test(text) && !UNSAFE_TAG_RE.test(text) && !CONTROL_RE.test(text);
}
/** Mirrors private.content_clean(): CRLF -> LF, control characters removed, outer whitespace trimmed. */
export function cleanText(text: unknown): string {
  // eslint-disable-next-line no-control-regex
  return String(text ?? "").replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

export const LIMITS = {
  titleMin: 3, guideTitleMax: 150, ruleTitleMax: 120, summaryMax: 300, guideSummaryMin: 10, guideContentMin: 10, guideContentMax: 50_000,
  ruleContentMin: 20, ruleContentMax: 60_000, noteMax: 300, changeSummaryMax: 500, changeReasonMin: 8, changeReasonMax: 500, slugMax: 80, nameMin: 2, nameMax: 80, descriptionMax: 300,
  searchMax: 100, pageSize: 12, adminPageSize: 20,
} as const;

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isSlug = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= LIMITS.slugMax && SLUG_RE.test(v);

export const KINDS = ["guide", "faq"] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (v: unknown): v is Kind => v === "guide" || v === "faq";
export const AUDIENCES = [{ id: "all", label: "Everyone" }, { id: "worker", label: "Workers" }, { id: "advertiser", label: "Advertisers" }] as const;
export const isAudience = (v: unknown): v is "all" | "worker" | "advertiser" => v === "all" || v === "worker" || v === "advertiser";
export const GUIDE_STATUSES = ["draft", "published", "archived"] as const;
export type GuideStatus = (typeof GUIDE_STATUSES)[number];
export const isGuideStatus = (v: unknown): v is GuideStatus => typeof v === "string" && (GUIDE_STATUSES as readonly string[]).includes(v);
export const GUIDE_STATUS_LABEL: Record<GuideStatus, string> = { draft: "Draft", published: "Published", archived: "Archived" };
export const RULE_STATES = { current: "Current", upcoming: "Takes effect soon", superseded: "Replaced by a newer version" } as const;

export type Check<T> = { ok: true; value: T } | { ok: false; error: string };
const bad = <T>(error: string): Check<T> => ({ ok: false, error });
const good = <T>(value: T): Check<T> => ({ ok: true, value });

function text(v: unknown, label: string, min: number, max: number, required: boolean): Check<string> {
  const t = cleanText(v);
  if (t.length === 0 && !required) return good("");
  if (t.length < min || t.length > max) return bad(required ? `${label} must be ${min}–${max} characters.` : `${label} can have at most ${max} characters.`);
  if (!contentIsSafe(t)) return bad(`${label} contains HTML or a link type that is not allowed. Use plain text and Markdown only.`);
  return good(t);
}
export const validateGuideTitle = (v: unknown) => text(v, "Title", LIMITS.titleMin, LIMITS.guideTitleMax, true);
export const validateRuleTitle = (v: unknown) => text(v, "Title", LIMITS.titleMin, LIMITS.ruleTitleMax, true);
export const validateGuideContent = (v: unknown) => text(v, "Content", LIMITS.guideContentMin, LIMITS.guideContentMax, true);
export const validateRuleContent = (v: unknown) => text(v, "Rule text", LIMITS.ruleContentMin, LIMITS.ruleContentMax, true);
export const validateChangeNote = (v: unknown) => text(v, "Change note", 0, LIMITS.noteMax, false);
export const validateChangeSummary = (v: unknown, required: boolean) => text(v, "Change summary", required ? 3 : 0, LIMITS.changeSummaryMax, required);
export const validateChangeReason = (v: unknown) => text(v, "Change reason", LIMITS.changeReasonMin, LIMITS.changeReasonMax, true);
export const validateCategoryName = (v: unknown) => text(v, "Name", LIMITS.nameMin, LIMITS.nameMax, true);
export const validateCategoryDescription = (v: unknown) => text(v, "Description", 0, LIMITS.descriptionMax, false);
export function validateGuideSummary(v: unknown, kind: Kind): Check<string> {
  const t = cleanText(v);
  if (kind === "faq" && t.length === 0) return good("");
  return text(v, "Summary", kind === "guide" ? LIMITS.guideSummaryMin : 0, LIMITS.summaryMax, kind === "guide");
}
export function validateSlug(v: unknown): Check<string> {
  const t = String(v ?? "").trim().toLowerCase();
  return isSlug(t) ? good(t) : bad("Use lowercase letters, digits and single hyphens only (for example getting-started).");
}
export function validateSortOrder(v: unknown): Check<number> {
  const t = String(v ?? "").trim();
  if (t === "") return good(0);
  const n = Number(t);
  return Number.isInteger(n) && n >= -1000 && n <= 100_000 ? good(n) : bad("Enter a whole number between -1000 and 100000.");
}

/** `<input type="datetime-local">` values are UTC by convention in the admin UI; empty = not set. */
export function parseUtcDateTime(v: unknown): Check<string | null> {
  const t = String(v ?? "").trim();
  if (t === "") return good(null);
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?Z?$/.exec(t);
  if (!m) return bad("Enter a valid date and time.");
  const [y, mo, da, h, mi, se] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] ?? 0)];
  const d = new Date(Date.UTC(y, mo - 1, da, h, mi, se));
  // Round-trip check: a rolled-over date such as 31 February is rejected, never silently moved.
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da || d.getUTCHours() !== h || d.getUTCMinutes() !== mi) return bad("Enter a valid date and time.");
  return good(d.toISOString());
}

export type HelpQuery = { q: string; category: string | null; kind: Kind | null; page: number };
export function parseHelpQuery(sp: Record<string, string | string[] | undefined>): HelpQuery {
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined; };
  const q = cleanText(one("q") ?? "").slice(0, LIMITS.searchMax);
  const c = (one("category") ?? "").trim().toLowerCase();
  const k = one("kind"); const p = Number.parseInt(one("page") ?? "1", 10);
  return { q: contentIsSafe(q) ? q : "", category: isSlug(c) ? c : null, kind: isKind(k) ? k : null, page: Number.isFinite(p) && p >= 1 && p <= 10_000 ? p : 1 };
}

/** Dates are always shown in UTC with the zone named, so every reader sees the same instant. */
export function formatDate(v: unknown): string {
  if (typeof v !== "string" || !v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "—" : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
}
export function formatDateTime(v: unknown): string {
  if (typeof v !== "string" || !v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "—" : `${d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
}
