// Worker task flows. Pure module, injected deps. The database does the atomic work (slot locks, one reward, 10-report removal);
// this layer validates input, applies limits, uploads the private proof, and maps errors to fixed sentences.
import { validateImage, IMAGE_ERROR_TEXT } from "../../verification/core/image.ts";
import { fail, gate, isUuid, mapError, ok, GENERIC, type ActionState, type BaseDeps } from "../../common/core/flow.ts";
import { isReportCategory } from "./model.ts";

export interface ProofStorage { upload(path: string, bytes: Uint8Array, mime: string): Promise<boolean>; remove(path: string): Promise<void> }
export type TaskDeps = BaseDeps & { storage?: ProofStorage };

export const TASK_ERRORS: Readonly<Record<string, string>> = {
  active_reservation_exists: "You already have a task in progress. Submit or cancel it first.",
  already_submitted: "You already submitted this task.",
  campaign_capacity_exhausted: "All slots of this task were just taken.",
  campaign_not_available: "This task is no longer available.",
  cannot_work_own_campaign: "You cannot work on your own campaign.",
  verified_network_account_required: "This task needs a verified account on this network. Add and verify one first.",
  campaign_full: "This task is already complete.",
  campaign_not_active: "This task is no longer active.",
  proof_screenshot_already_used: "This screenshot was already used as proof. Please take a new one.",
  proof_screenshot_required: "Upload a screenshot as proof.",
  proof_screenshot_path_invalid: "The screenshot could not be verified. Please upload it again.",
  reservation_expired: "Your time for this task ran out. The task was released.",
  reservation_not_active: "This task is not in progress any more.",
  reservation_not_found: "This task was not found.",
  already_reported: "You already reported this task.",
  campaign_not_found: "This task was not found.",
  cannot_report_own_campaign: "You cannot report your own campaign.",
};
const LIMIT = { max: 30, windowMs: 10 * 60_000 };

export async function reserveTaskFlow(d: TaskDeps, raw: { campaignId?: unknown }): Promise<ActionState<{ reservationId: string }>> {
  const b = await gate(d, "task-start", LIMIT); if (b) return b;
  if (!isUuid(raw.campaignId)) return fail("This task was not found.");
  try {
    const r = await d.client.rpc("reserve_task", { p_campaign_id: raw.campaignId });
    if (r.error) return fail(mapError(r.error, TASK_ERRORS));
    return ok("Task started. Complete it within the time shown.", { reservationId: String(r.data) });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export async function cancelTaskFlow(d: TaskDeps, raw: { reservationId?: unknown }): Promise<ActionState> {
  const b = await gate(d, "task-cancel", LIMIT); if (b) return b;
  if (!isUuid(raw.reservationId)) return fail("This task was not found.");
  try {
    const r = await d.client.rpc("cancel_task_reservation", { p_reservation_id: raw.reservationId });
    if (r.error) return fail(mapError(r.error, TASK_ERRORS));
    return ok("Task cancelled.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export async function reportTaskFlow(d: TaskDeps, raw: { campaignId?: unknown; category?: unknown; details?: unknown }): Promise<ActionState> {
  const b = await gate(d, "task-report", { max: 15, windowMs: 10 * 60_000 }); if (b) return b;
  if (!isUuid(raw.campaignId)) return fail("This task was not found.");
  if (!isReportCategory(raw.category)) return fail("Choose what is wrong with this task.", { category: "Choose a reason." });
  const details = typeof raw.details === "string" ? raw.details.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() : "";
  if (details.length > 1000) return fail("Please keep the details under 1000 characters.", { details: "Too long." });
  try {
    const r = await d.client.rpc("report_task_issue", { p_campaign_id: raw.campaignId, p_category: raw.category, p_details: details || null });
    if (r.error) return fail(mapError(r.error, TASK_ERRORS));
    return ok("Thank you. Your report was sent.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export type SubmitRaw = { reservationId?: unknown; note?: unknown; file?: { bytes: Uint8Array } | null };
/** Validates and stores the proof screenshot privately, then submits. The path is built from the SESSION user, never from the form. */
export async function submitTaskFlow(d: TaskDeps, raw: SubmitRaw): Promise<ActionState> {
  const b = await gate(d, "task-submit", LIMIT); if (b) return b;
  // Do not let a suspended account reach the service-role proof uploader.
  // The database submit_task RPC independently enforces require_active_user().
  if (d.user?.accountActive !== true) return fail("Your AL Task account cannot do this right now.");
  if (!isUuid(raw.reservationId)) return fail("This task was not found.");
  if (!raw.file) return fail("Upload a screenshot as proof.", { file: "Choose a screenshot." });
  const note = typeof raw.note === "string" ? raw.note.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() : "";
  if (note.length > 500) return fail("Please keep the note under 500 characters.", { note: "Too long." });
  if (!d.storage) return fail(GENERIC);
  const v = validateImage(raw.file.bytes);
  if (!v.ok) return fail(IMAGE_ERROR_TEXT[v.error], { file: IMAGE_ERROR_TEXT[v.error] });
  const path = `${d.user!.id}/${raw.reservationId}/${(d.uuid ?? (() => crypto.randomUUID()))()}.${v.image.ext}`;
  try {
    if (!(await d.storage.upload(path, v.image.bytes, v.image.mime))) return fail("The screenshot could not be saved. Please try again.");
    const r = await d.client.rpc("submit_task", { p_reservation_id: raw.reservationId, p_proof_screenshot_path: path, p_proof_note: note || null });
    if (r.error) { await d.storage.remove(path).catch(() => {}); return fail(mapError(r.error, TASK_ERRORS)); }
    return ok("Submitted. Your task is now In Queue.");
  } catch (e) {
    d.onError?.(e);
    try { await d.storage.remove(path); } catch { /* best effort */ }
    return fail(GENERIC);
  }
}
