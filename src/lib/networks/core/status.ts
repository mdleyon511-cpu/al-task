// Account status model. Pure module. Mirrors the database rules of Phase 02 (enum network_account_status,
// guard trigger private.guard_network_account_update, partial unique index una_one_live_per_user_network).
export const STATUSES = ["pending", "manual_review", "verified", "rejected", "unlinked"] as const;
export type AccountStatus = (typeof STATUSES)[number];
export const isStatus = (v: unknown): v is AccountStatus => typeof v === "string" && (STATUSES as readonly string[]).includes(v);

/** Slot reservation: pending / manual_review / verified RESERVE the network slot; rejected / unlinked release it. */
export const RESERVES_SLOT: Record<AccountStatus, boolean> = { pending: true, manual_review: true, verified: true, rejected: false, unlinked: false };
export const reservesSlot = (s: AccountStatus): boolean => RESERVES_SLOT[s];

/** Legal status changes (any actor). Verified additionally requires trusted evidence in the database. */
export const ALLOWED_TRANSITIONS: Record<AccountStatus, readonly AccountStatus[]> = {
  pending: ["manual_review", "verified", "rejected", "unlinked"],
  manual_review: ["verified", "rejected", "unlinked"],
  verified: ["unlinked"],
  rejected: [],
  unlinked: [],
};
export const canTransition = (from: AccountStatus, to: AccountStatus): boolean => ALLOWED_TRANSITIONS[from].includes(to);

/** What a WORKER may do: only unlink a live account. Never verify, reject or edit. */
export const WORKER_TRANSITIONS: Record<AccountStatus, readonly AccountStatus[]> = {
  pending: ["unlinked"], manual_review: ["unlinked"], verified: ["unlinked"], rejected: [], unlinked: [],
};
export const workerCanUnlink = (s: AccountStatus): boolean => WORKER_TRANSITIONS[s].includes("unlinked");

export type Tone = "neutral" | "amber" | "blue" | "green" | "red";
export const STATUS_INFO: Record<AccountStatus, { label: string; tone: Tone; message: string }> = {
  pending: { label: "Pending verification", tone: "amber", message: "Your account submission is waiting for verification." },
  manual_review: { label: "Manual review", tone: "blue", message: "Your account is currently under manual review." },
  verified: { label: "Verified", tone: "green", message: "Your account has been successfully verified." },
  // Only a fixed, safe sentence is shown: admin notes are never exposed to workers.
  rejected: { label: "Rejected", tone: "red", message: "This account could not be verified, so it was not accepted. You can submit a replacement account for this network." },
  unlinked: { label: "Unlinked", tone: "neutral", message: "This account is no longer connected. You can add an account for this network again." },
};
export const NOT_LINKED = { label: "Not linked", tone: "neutral" as Tone };
