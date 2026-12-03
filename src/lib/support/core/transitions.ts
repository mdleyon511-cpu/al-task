// The documented transition matrix (mirrors private.support_transition_allowed in the database; a test compares both).
import type { TicketStatus } from "./model.ts";

export type Op = "owner_close" | "user_reply" | "admin_reply" | "admin_status" | "admin_reopen";
const ADMIN_STATUS: ReadonlyArray<readonly [TicketStatus, TicketStatus]> = [
  ["open", "in_progress"], ["open", "waiting_for_user"], ["open", "resolved"],
  ["in_progress", "waiting_for_user"], ["in_progress", "resolved"],
  ["waiting_for_user", "in_progress"], ["waiting_for_user", "resolved"],
];
export function transitionAllowed(op: Op, from: TicketStatus, to: TicketStatus): boolean {
  switch (op) {
    case "owner_close": return to === "closed" && from !== "closed";
    case "user_reply": return from === "waiting_for_user" && to === "in_progress";
    case "admin_reply": return from === "open" && to === "in_progress";
    case "admin_status": return ADMIN_STATUS.some(([a, b]) => a === from && b === to);
    case "admin_reopen": return (from === "resolved" || from === "closed") && to === "in_progress";
    default: return false;
  }
}
/** Statuses an Admin may pick from the current one (Closed is only ever set by the owner). */
export const adminTargets = (from: TicketStatus): TicketStatus[] => (["in_progress", "waiting_for_user", "resolved"] as TicketStatus[]).filter((t) => transitionAllowed("admin_status", from, t));
export const canOwnerReply = (s: TicketStatus) => s === "open" || s === "in_progress" || s === "waiting_for_user";
export const canOwnerClose = (s: TicketStatus) => transitionAllowed("owner_close", s, "closed");
export const canAdminReply = canOwnerReply;
export const canReopen = (s: TicketStatus) => transitionAllowed("admin_reopen", s, "in_progress");
/** Matrix as rows for documentation and tests. */
export const MATRIX: ReadonlyArray<{ op: Op; from: TicketStatus; to: TicketStatus }> = (() => {
  const all: TicketStatus[] = ["open", "in_progress", "waiting_for_user", "resolved", "closed"];
  const ops: Op[] = ["owner_close", "user_reply", "admin_reply", "admin_status", "admin_reopen"];
  return ops.flatMap((op) => all.flatMap((from) => all.filter((to) => transitionAllowed(op, from, to)).map((to) => ({ op, from, to }))));
})();
