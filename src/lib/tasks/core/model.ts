// Worker task model: statuses, approval rate, filters. Pure module.
export const EMPTY_TASKS_TEXT = "No task available at this time";
export const PAGE_SIZE = 20;

export type TaskStatus = "in_progress" | "in_queue" | "pending" | "approved" | "rejected" | "cancelled" | "expired";
export const TASK_STATUS_LABEL: Record<string, string> = {
  paid: "Approved", in_progress: "In Progress", in_queue: "In Queue", pending: "Pending", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled", expired: "Expired",
};
export const statusLabel = (s: string): string => TASK_STATUS_LABEL[s] ?? "Unknown";

export type WorkerStats = { totalSubmitted: number; approved: number; rejected: number; awaitingReview: number; ratePercent: number | null };

/** Approval Rate = Approved / Total Submitted. null when nothing was submitted (never a made-up 0% or 100%). */
export function approvalRate(approved: number, totalSubmitted: number): number | null {
  if (!Number.isInteger(approved) || !Number.isInteger(totalSubmitted) || totalSubmitted <= 0 || approved < 0 || approved > totalSubmitted) return null;
  // Integer arithmetic, one decimal, round half up: (approved * 1000 + total/2) / total -> tenths of a percent.
  const tenths = Math.floor((approved * 2000 + totalSubmitted) / (2 * totalSubmitted));
  return tenths / 10;
}
export const formatRate = (r: number | null): string => (r === null ? "—" : `${Number.isInteger(r) ? r : r.toFixed(1)}%`);

export function toWorkerStats(row: unknown): WorkerStats {
  const r = (Array.isArray(row) ? row[0] : row) as Record<string, unknown> | null;
  const n = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0)) || 0;
  const total = n(r?.total_submitted), approved = n(r?.approved);
  return { totalSubmitted: total, approved, rejected: n(r?.rejected), awaitingReview: n(r?.awaiting_review), ratePercent: approvalRate(approved, total) };
}

export type TaskFilters = { network: string | null; category: string | null; q: string; page: number };
const SLUG = /^[a-z0-9-]{1,40}$/;
/** Search-params -> validated filters. Anything unexpected is dropped (never forwarded to the database). */
export function parseTaskFilters(sp: Record<string, string | string[] | undefined>, knownNetworks: readonly string[]): TaskFilters {
  const one = (k: string) => { const v = sp[k]; return typeof v === "string" ? v : Array.isArray(v) ? v[0] ?? "" : ""; };
  const network = one("network"); const category = one("service");
  const page = Number.parseInt(one("page"), 10);
  return {
    network: SLUG.test(network) && knownNetworks.includes(network) ? network : null,
    category: SLUG.test(category) ? category : null,
    q: one("q").replace(/[\u0000-\u001f\u007f%_]/g, "").trim().slice(0, 60),
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}
export const filtersToArgs = (f: TaskFilters) => ({ p_network_slug: f.network, p_category: f.category, p_search: f.q || null, p_limit: PAGE_SIZE, p_offset: (f.page - 1) * PAGE_SIZE });
export const pageCount = (total: number, size = PAGE_SIZE) => Math.max(1, Math.ceil(total / size));

/** Equals the database enum task_issue_category. */
export const REPORT_CATEGORIES = [
  { value: "link_not_working", label: "The link is not working" },
  { value: "content_unavailable", label: "The content is no longer available" },
  { value: "instructions_unclear", label: "The instructions are unclear" },
  { value: "task_mismatch", label: "The task does not match its description" },
  { value: "other", label: "Something else" },
] as const;
export const isReportCategory = (v: unknown): v is (typeof REPORT_CATEGORIES)[number]["value"] => REPORT_CATEGORIES.some((c) => c.value === v);
