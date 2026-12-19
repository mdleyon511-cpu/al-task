// Admin access model. Pure module. Permissions come ONLY from the database (admin_user_roles -> admin_role_permissions -> admin_permissions);
// there is no role or permission in cookies, URLs, headers or form fields, and no default or first-user Super Admin.
import { SECTIONS, type Section } from "./sections.ts";

export type PermissionRow = { admin_permissions?: { code?: unknown } | { code?: unknown }[] | null };

/** Flatten the PostgREST rows of `admin_role_permissions(admin_permissions(code))` into a Set of permission codes. */
export function toPermissionSet(roleRows: unknown): Set<string> {
  const out = new Set<string>();
  const roles = Array.isArray(roleRows) ? roleRows : [];
  for (const r of roles) {
    const perms = (r as { admin_roles?: { admin_role_permissions?: PermissionRow[] } | { admin_role_permissions?: PermissionRow[] }[] }).admin_roles;
    const list = Array.isArray(perms) ? perms : perms ? [perms] : [];
    for (const role of list) for (const p of role.admin_role_permissions ?? []) {
      const ap = Array.isArray(p.admin_permissions) ? p.admin_permissions[0] : p.admin_permissions;
      if (ap && typeof ap.code === "string") out.add(ap.code);
    }
  }
  return out;
}
export const isAdmin = (perms: ReadonlySet<string>): boolean => perms.size > 0;
export const canOpen = (perms: ReadonlySet<string>, s: Section): boolean => s.viewAny.some((p) => perms.has(p));
export const visibleSections = (perms: ReadonlySet<string>): Section[] => SECTIONS.filter((s) => canOpen(perms, s));

export type AdminDecision = { kind: "allow" } | { kind: "redirect"; to: string } | { kind: "notfound" };
/** No admin role -> the page does not exist (404, no hint that /admin exists). An admin without this section's permission -> back to the dashboard. */
export function decideAdminAccess(perms: ReadonlySet<string>, section: Section | undefined): AdminDecision {
  if (!isAdmin(perms)) return { kind: "notfound" };
  if (!section) return { kind: "notfound" };
  return canOpen(perms, section) ? { kind: "allow" } : { kind: "redirect", to: "/admin" };
}
/** Evidence buckets an Admin may sign, with the permission and the table/column that must contain the path. */
export const EVIDENCE_SOURCES: Record<string, { permission: string; table: string; column: string }> = {
  "network-evidence": { permission: "verification.view", table: "network_account_screenshots", column: "storage_path" },
  "task-proofs": { permission: "task_reviews.view", table: "task_submissions", column: "proof_screenshot_path" },
  "deposit-proofs": { permission: "deposits.view", table: "deposit_requests", column: "screenshot_path" },
  "account-appeals": { permission: "trust_appeals.view", table: "account_appeal_evidence", column: "object_path" },
};
export const SIGNED_URL_SECONDS = 60;
export function validEvidencePath(path: string): boolean {
  return path.length > 0 && path.length <= 512 && !/[\u0000-\u001f\u007f]/.test(path) && !path.startsWith("/") && !/(^|\/)\.\.(\/|$)/.test(path) && /^[0-9a-f-]{36}\//i.test(path);
}

export type EvidenceDecision = { ok: true; bucket: string; table: string; column: string; path: string } | { ok: false; status: 400 | 404 };
/**
 * Pure decision for GET /admin/evidence. Deny by default: unknown bucket / malformed path -> 400, no permission and not the owner -> 404
 * (the same answer as "does not exist", so nothing is revealed). The caller must still confirm that the path is REGISTERED in the
 * table (session client, RLS-scoped) before signing; the first path segment is always the owner's user id.
 */
export function decideEvidence(input: { bucket: unknown; path: unknown; permissions: ReadonlySet<string>; sessionUserId: string }): EvidenceDecision {
  const { bucket, path } = input;
  if (typeof bucket !== "string" || typeof path !== "string") return { ok: false, status: 400 };
  const src = Object.prototype.hasOwnProperty.call(EVIDENCE_SOURCES, bucket) ? EVIDENCE_SOURCES[bucket] : undefined;
  if (!src || !validEvidencePath(path)) return { ok: false, status: 400 };
  const isOwner = path.split("/")[0].toLowerCase() === input.sessionUserId.toLowerCase();
  if (!input.permissions.has(src.permission) && !isOwner) return { ok: false, status: 404 };
  return { ok: true, bucket, table: src.table, column: src.column, path };
}
