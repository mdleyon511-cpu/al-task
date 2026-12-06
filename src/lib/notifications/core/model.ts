// Notification & announcement model: categories, safe destinations, statuses, input validation. Pure module (no I/O).
// Mirrors supabase/migrations/20261208120100_phase08_notifications_announcements.sql; the database re-checks everything.

export const CATEGORIES = [
  { id: "account_verification", label: "Account verification" },
  { id: "task_updates", label: "Task updates" },
  { id: "campaign_updates", label: "Campaign updates" },
  { id: "pro_campaign_updates", label: "Pro campaign updates" },
  { id: "support_updates", label: "Support replies" },
  { id: "account_security", label: "Account security" },
  { id: "wallet_updates", label: "Wallet updates" },
  { id: "announcements", label: "Announcements" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];
export const CATEGORY_IDS: readonly string[] = CATEGORIES.map((c) => c.id);
export const isCategory = (v: unknown): v is CategoryId => typeof v === "string" && CATEGORY_IDS.includes(v);
export const categoryLabel = (id: unknown): string => CATEGORIES.find((c) => c.id === id)?.label ?? "Notification";

export const FILTERS = [{ id: "all", label: "All" }, { id: "unread", label: "Unread" }] as const;
export type Filter = (typeof FILTERS)[number]["id"];
export const isFilter = (v: unknown): v is Filter => v === "all" || v === "unread";

export const LIMITS = { pageSize: 20, titleMin: 3, titleMax: 120, bodyMax: 2000, groupNameMin: 2, groupNameMax: 80, groupDescMax: 300, usernamesMax: 100 } as const;

/**
 * Only internal user routes are ever followed from a notification. Same rule as the database check constraint:
 * /worker|/advertiser|/account, safe path characters, no "..", no scheme, no protocol-relative or backslash forms.
 * Anything else becomes null (the notification then simply does not link anywhere).
 */
const DEST_RE = /^\/(worker|advertiser|account)(\/[A-Za-z0-9._~-]+)*(\?[A-Za-z0-9=&_.~%-]*)?$/;
export function safeDestination(v: unknown): string | null {
  if (typeof v !== "string" || v.length === 0 || v.length > 300) return null;
  if (!DEST_RE.test(v)) return null;
  if (/(^|\/)\.\.?(\/|\?|$)/.test(v)) return null;
  return v;
}

export function parseListQuery(sp: Record<string, string | string[] | undefined>): { filter: Filter; category: CategoryId | null; page: number } {
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined; };
  const f = one("filter"); const c = one("category"); const p = Number.parseInt(one("page") ?? "1", 10);
  return { filter: isFilter(f) ? f : "all", category: isCategory(c) ? c : null, page: Number.isFinite(p) && p >= 1 && p <= 10_000 ? p : 1 };
}

// ---- announcements ----
export const ANNOUNCEMENT_STATUSES = ["draft", "scheduled", "publishing", "published", "expired", "archived"] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];
export const isAnnouncementStatus = (v: unknown): v is AnnouncementStatus => typeof v === "string" && (ANNOUNCEMENT_STATUSES as readonly string[]).includes(v);
export const STATUS_LABEL: Record<AnnouncementStatus, string> = { draft: "Draft", scheduled: "Scheduled", publishing: "Publishing", published: "Published", expired: "Expired", archived: "Archived" };
export const statusLabel = (s: unknown): string => STATUS_LABEL[s as AnnouncementStatus] ?? "Draft";

/** What an admin may still do, by status. The database enforces the same matrix. */
export const canEdit = (s: AnnouncementStatus) => s === "draft" || s === "scheduled";
export const canSchedule = (s: AnnouncementStatus) => s === "draft";
export const canUnschedule = (s: AnnouncementStatus) => s === "scheduled";
export const canPublish = (s: AnnouncementStatus) => s === "draft" || s === "scheduled";
export const canExpire = (s: AnnouncementStatus) => s === "publishing" || s === "published";
export const canArchive = (s: AnnouncementStatus) => s === "draft" || s === "expired";
export const canRetry = (s: AnnouncementStatus) => s === "publishing" || s === "published";

export type Check<T> = { ok: true; value: T } | { ok: false; error: string };
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim() : "");
export function validateTitle(v: unknown): Check<string> {
  const t = clean(v);
  if (t.length < LIMITS.titleMin) return { ok: false, error: `Enter a title of at least ${LIMITS.titleMin} characters.` };
  if (t.length > LIMITS.titleMax) return { ok: false, error: `The title can have at most ${LIMITS.titleMax} characters.` };
  return { ok: true, value: t };
}
export function validateBody(v: unknown): Check<string> {
  const t = clean(v);
  if (!t) return { ok: false, error: "Enter the announcement text." };
  if (t.length > LIMITS.bodyMax) return { ok: false, error: `The text can have at most ${LIMITS.bodyMax} characters.` };
  return { ok: true, value: t };
}
export function validateGroupName(v: unknown): Check<string> {
  const t = clean(v);
  if (t.length < LIMITS.groupNameMin || t.length > LIMITS.groupNameMax) return { ok: false, error: `Use ${LIMITS.groupNameMin}–${LIMITS.groupNameMax} characters for the group name.` };
  return { ok: true, value: t };
}
export function validateDescription(v: unknown): Check<string> {
  const t = clean(v);
  return t.length > LIMITS.groupDescMax ? { ok: false, error: `The description can have at most ${LIMITS.groupDescMax} characters.` } : { ok: true, value: t };
}
/** `datetime-local` value (interpreted as UTC) -> ISO string; empty -> null. */
export function parseUtcDateTime(v: unknown): Check<string | null> {
  if (typeof v !== "string" || v.trim() === "") return { ok: true, value: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return { ok: false, error: "Enter a valid date and time." };
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return { ok: false, error: "Enter a valid date and time." };
  return { ok: true, value: d.toISOString() };
}
export function parseUsernames(v: unknown): Check<string[]> {
  if (typeof v !== "string") return { ok: false, error: "Enter at least one username." };
  const list = Array.from(new Set(v.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)));
  if (list.length === 0) return { ok: false, error: "Enter at least one username." };
  if (list.length > LIMITS.usernamesMax) return { ok: false, error: `Add at most ${LIMITS.usernamesMax} usernames at a time.` };
  if (list.some((x) => x.length > 40 || !/^[a-z0-9._-]+$/.test(x))) return { ok: false, error: "A username contains characters that are not allowed." };
  return { ok: true, value: list };
}
