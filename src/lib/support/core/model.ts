// Support ticket model: categories, statuses, priorities, labels, input validation. Pure module (no I/O).
// Mirrors the database rules in supabase/migrations/20261201120100_phase07_support_helpdesk.sql (the database re-checks everything).

export const CATEGORIES = [
  { id: "account_verification", label: "Account & Verification" },
  { id: "task_related", label: "Task Related" },
  { id: "campaign_related", label: "Campaign Related" },
  { id: "wallet_account", label: "Wallet & Account Issues" },
  { id: "technical", label: "Technical Problems" },
  { id: "other", label: "Other" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];
export const CATEGORY_IDS: readonly string[] = CATEGORIES.map((c) => c.id);
export const categoryLabel = (id: unknown): string => CATEGORIES.find((c) => c.id === id)?.label ?? "Other";

export const STATUSES = ["open", "in_progress", "waiting_for_user", "resolved", "closed"] as const;
export type TicketStatus = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<TicketStatus, string> = { open: "Open", in_progress: "In Progress", waiting_for_user: "Waiting for User", resolved: "Resolved", closed: "Closed" };
export const statusLabel = (s: unknown): string => STATUS_LABEL[s as TicketStatus] ?? "Open";
export const isStatus = (v: unknown): v is TicketStatus => typeof v === "string" && (STATUSES as readonly string[]).includes(v);
export const ACTIVE_STATUSES: readonly TicketStatus[] = ["open", "in_progress", "waiting_for_user"];

export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };
export const isPriority = (v: unknown): v is Priority => typeof v === "string" && (PRIORITIES as readonly string[]).includes(v);

export const OWNER_VIEWS = [
  { id: "open", label: "Open" }, { id: "waiting", label: "Waiting for User" }, { id: "resolved", label: "Resolved" }, { id: "closed", label: "Closed" },
] as const;
export const ADMIN_VIEWS = [
  { id: "unresolved", label: "All unresolved" }, { id: "open", label: "Open" }, { id: "in_progress", label: "In Progress" }, { id: "waiting", label: "Waiting for User" },
  { id: "urgent", label: "Urgent unresolved" }, { id: "unassigned", label: "Unassigned" }, { id: "stale", label: "Stale (no activity 72 h)" }, { id: "mine", label: "Assigned to me" }, { id: "all", label: "Everything" },
] as const;

export const LIMITS = { subjectMin: 3, subjectMax: 200, descriptionMin: 10, descriptionMax: 5000, messageMax: 5000, searchMax: 100, pageSize: 10, adminPageSize: 25 } as const;
export const MODES = ["worker", "advertiser"] as const;
export type Mode = (typeof MODES)[number];
export const isMode = (v: unknown): v is Mode => v === "worker" || v === "advertiser";

/** Human readable number, e.g. T-001042. */
export const ticketNumber = (n: unknown): string => { const v = Number(n); return Number.isFinite(v) && v > 0 ? `T-${String(Math.trunc(v)).padStart(6, "0")}` : "T-—"; };
export const modeLabel = (m: unknown): string => (m === "advertiser" ? "Advertiser" : "Worker");

const clean = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim() : "");
type R<T> = { ok: true; value: T } | { ok: false; error: string };

export function validateSubject(v: unknown): R<string> {
  const s = clean(v).replace(/\s+/g, " ");
  if (s.length < LIMITS.subjectMin) return { ok: false, error: `Subject must be at least ${LIMITS.subjectMin} characters.` };
  if (s.length > LIMITS.subjectMax) return { ok: false, error: `Subject must be at most ${LIMITS.subjectMax} characters.` };
  return { ok: true, value: s };
}
export function validateDescription(v: unknown): R<string> {
  const s = clean(v);
  if (s.length < LIMITS.descriptionMin) return { ok: false, error: `Please describe the problem in at least ${LIMITS.descriptionMin} characters.` };
  if (s.length > LIMITS.descriptionMax) return { ok: false, error: `Description must be at most ${LIMITS.descriptionMax} characters.` };
  return { ok: true, value: s };
}
export function validateMessage(v: unknown): R<string> {
  const s = clean(v);
  if (!s) return { ok: false, error: "Write a message first." };
  if (s.length > LIMITS.messageMax) return { ok: false, error: `Message must be at most ${LIMITS.messageMax} characters.` };
  return { ok: true, value: s };
}
export function validateCategory(v: unknown): R<CategoryId> {
  return typeof v === "string" && CATEGORY_IDS.includes(v) ? { ok: true, value: v as CategoryId } : { ok: false, error: "Choose a category." };
}
export const KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const isKey = (v: unknown): v is string => typeof v === "string" && KEY_RE.test(v);

export type ListQuery = { view: string; category: string | null; status: string | null; priority: string | null; assignee: string | null; q: string | null; page: number };
/** Query-string parsing with allow-lists; anything unknown falls back to the default (never reaches the database). */
export function parseListQuery(sp: Record<string, string | string[] | undefined>, views: readonly { id: string }[], defaultView: string): ListQuery {
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? "") : ""; };
  const view = views.some((x) => x.id === one("view")) ? one("view") : defaultView;
  const q = one("q").trim().slice(0, LIMITS.searchMax);
  const page = Math.min(Math.max(Number.parseInt(one("page"), 10) || 1, 1), 500);
  const assignee = one("assignee");
  return {
    view, page, q: q || null,
    category: CATEGORY_IDS.includes(one("category")) ? one("category") : null,
    status: isStatus(one("status")) ? one("status") : null,
    priority: isPriority(one("priority")) ? one("priority") : null,
    assignee: assignee === "unassigned" || assignee === "me" || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assignee) ? assignee.toLowerCase() : null,
  };
}
