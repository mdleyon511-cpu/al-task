// Support flows (Worker / Advertiser / Admin). Pure module, injected deps.
// Identity always comes from the verified session (deps.user); the form never supplies a user id, role, sender or permission.
// Order for attachments: validate -> upload to the private bucket -> one atomic database call -> remove uploaded objects if the call failed
// or turned out to be a duplicate. The database function re-validates and derives the stored path itself.
import { fail, gate, isUuid, mapError, ok, GENERIC, type ActionState, type BaseDeps } from "../../common/core/flow.ts";
import { prepareAttachments, toRpcAttachments, type AttachmentInput, type Prepared } from "./attachments.ts";
import { isKey, isMode, isPriority, isStatus, validateCategory, validateDescription, validateMessage, validateSubject } from "./model.ts";

export interface SupportStorage { upload(path: string, bytes: Uint8Array, mime: string): Promise<boolean>; remove(paths: string[]): Promise<void> }
export type SupportDeps = BaseDeps & { storage: SupportStorage };

export const SUPPORT_ERRORS: Readonly<Record<string, string>> = {
  ticket_not_found: "This ticket was not found.",
  ticket_not_replyable: "This ticket is resolved or closed, so it cannot receive new replies.",
  ticket_state_changed: "The ticket was changed by someone else. Reload and try again.",
  invalid_ticket_transition: "That status change is not allowed for this ticket.",
  status_unchanged: "The ticket already has that status.",
  priority_unchanged: "The ticket already has that priority.",
  assignment_unchanged: "The ticket is already assigned that way.",
  invalid_assignee: "Choose an active admin who can view support tickets.",
  rate_limited: "You are sending too many requests. Please wait a while and try again.",
  too_many_attachments: "You can attach at most 3 files to one message.",
  invalid_attachment: "One of the attachments is not allowed.",
  invalid_panel_role: "Open this page from your Worker or Advertiser mode.",
  invalid_category: "Choose a category.",
  attachment_not_found: "This file is not available.",
};
const FILE_ERR = "Could not store the attachment. Please try again.";

async function upload(d: SupportDeps, items: readonly Prepared[]): Promise<boolean> {
  const done: string[] = [];
  for (const p of items) {
    let ok1 = false; try { ok1 = await d.storage.upload(p.path, p.info.bytes, p.info.mime); } catch { ok1 = false; }
    if (!ok1) { if (done.length) await d.storage.remove(done).catch(() => undefined); return false; }
    done.push(p.path);
  }
  return true;
}
const cleanup = (d: SupportDeps, items: readonly Prepared[]) => (items.length ? d.storage.remove(items.map((p) => p.path)).catch(() => undefined) : Promise.resolve());
const newId = (d: SupportDeps) => (d.uuid ? d.uuid() : crypto.randomUUID());
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export type CreateRaw = { mode?: unknown; category?: unknown; subject?: unknown; description?: unknown; key?: unknown };
export async function createTicketFlow(d: SupportDeps, raw: CreateRaw, files: readonly AttachmentInput[]): Promise<ActionState<{ ticketId: string; number: number }>> {
  const b = await gate(d, "support-create", { max: 5, windowMs: 60 * 60_000 }); if (b) return b;
  const fe: Record<string, string> = {};
  if (!isMode(raw.mode)) return fail("Open this page from your Worker or Advertiser mode.");
  if (!isKey(raw.key)) return fail("Please reload the page and try again.");
  const cat = validateCategory(raw.category); if (!cat.ok) fe.category = cat.error;
  const sub = validateSubject(raw.subject); if (!sub.ok) fe.subject = sub.error;
  const desc = validateDescription(raw.description); if (!desc.ok) fe.description = desc.error;
  if (!cat.ok || !sub.ok || !desc.ok) return fail("Please fix the highlighted fields.", fe);
  const ticketId = newId(d);
  const prep = prepareAttachments(files, d.user!.id, ticketId, () => newId(d));
  if (!prep.ok) return fail(prep.error, { files: prep.error });
  try {
    if (!(await upload(d, prep.items))) return fail(FILE_ERR);
    const r = await d.client.rpc("support_create_ticket", { p_ticket_id: ticketId, p_create_key: raw.key, p_panel_role: raw.mode, p_category: cat.value, p_subject: sub.value, p_description: desc.value, p_attachments: prep.items.length ? toRpcAttachments(prep.items) : null });
    if (r.error) { await cleanup(d, prep.items); return fail(mapError(r.error, SUPPORT_ERRORS)); }
    const j = obj(r.data);
    if (j.duplicate === true) await cleanup(d, prep.items);
    return ok("Your ticket was created.", { ticketId: String(j.ticket_id ?? ticketId), number: Number(j.ticket_number ?? 0) });
  } catch (e) { await cleanup(d, prep.items); d.onError?.(e); return fail(GENERIC); }
}

export type ReplyRaw = { ticketId?: unknown; body?: unknown; key?: unknown };
/** One reply flow for both sides. `side` only selects the database function; permissions are enforced by that function. */
export async function replyFlow(d: SupportDeps, side: "owner" | "admin", raw: ReplyRaw, files: readonly AttachmentInput[]): Promise<ActionState<{ messageId: string; status: string }>> {
  const b = await gate(d, `support-reply-${side}`, { max: 20, windowMs: 10 * 60_000 }); if (b) return b;
  if (!isUuid(raw.ticketId)) return fail("This ticket was not found.");
  if (!isKey(raw.key)) return fail("Please reload the page and try again.");
  const msg = validateMessage(raw.body); if (!msg.ok) return fail(msg.error, { body: msg.error });
  let prep: { ok: true; items: Prepared[] } | { ok: false; error: string } = { ok: true, items: [] };
  try {
    if (files.length) {
      let owner = d.user!.id;
      if (side === "admin") {
        const t = await d.client.rpc("admin_support_ticket", { p_ticket_id: raw.ticketId });
        if (t.error) return fail(mapError(t.error, SUPPORT_ERRORS));
        const id = obj(obj(t.data).ticket).customer_id; if (!isUuid(id)) return fail(GENERIC);
        owner = id;
      }
      prep = prepareAttachments(files, owner, raw.ticketId, () => newId(d));
      if (!prep.ok) return fail(prep.error, { files: prep.error });
      if (!(await upload(d, prep.items))) return fail(FILE_ERR);
    }
    const items = prep.items;
    const r = await d.client.rpc(side === "owner" ? "support_reply" : "admin_support_reply", { p_ticket_id: raw.ticketId, p_idem_key: raw.key, p_body: msg.value, p_attachments: items.length ? toRpcAttachments(items) : null });
    if (r.error) { await cleanup(d, items); return fail(mapError(r.error, SUPPORT_ERRORS)); }
    const j = obj(r.data);
    if (j.duplicate === true) await cleanup(d, items);
    return ok(side === "owner" ? "Your reply was sent." : "Reply sent to the user.", { messageId: String(j.message_id ?? ""), status: String(j.status ?? "") });
  } catch (e) { await cleanup(d, prep.ok ? prep.items : []); d.onError?.(e); return fail(GENERIC); }
}

export async function closeTicketFlow(d: SupportDeps, raw: { ticketId?: unknown }): Promise<ActionState<undefined>> {
  const b = await gate(d, "support-close", { max: 10, windowMs: 10 * 60_000 }); if (b) return b;
  if (!isUuid(raw.ticketId)) return fail("This ticket was not found.");
  try {
    const r = await d.client.rpc("support_close_ticket", { p_ticket_id: raw.ticketId });
    return r.error ? fail(mapError(r.error, SUPPORT_ERRORS)) : ok("The ticket was closed.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

/** Admin single-step actions (status, priority, assignment, reopen, internal note). The database checks the permission for each. */
export type AdminRaw = { kind?: unknown; ticketId?: unknown; value?: unknown; expected?: unknown };
export async function adminTicketFlow(d: SupportDeps, raw: AdminRaw): Promise<ActionState<undefined>> {
  const b = await gate(d, "support-admin", { max: 60, windowMs: 10 * 60_000 }); if (b) return b;
  if (!isUuid(raw.ticketId)) return fail("This ticket was not found.");
  const expected = typeof raw.expected === "string" && isStatus(raw.expected) ? raw.expected : null;
  let fn: string; let args: Record<string, unknown>; let done: string;
  switch (raw.kind) {
    case "status": if (!isStatus(raw.value) || raw.value === "closed" || raw.value === "open") return fail("Choose a valid status.");
      fn = "admin_support_set_status"; args = { p_ticket_id: raw.ticketId, p_status: raw.value, p_expected: expected }; done = "Status updated."; break;
    case "priority": if (!isPriority(raw.value)) return fail("Choose a valid priority.");
      fn = "admin_support_set_priority"; args = { p_ticket_id: raw.ticketId, p_priority: raw.value }; done = "Priority updated."; break;
    case "assign": if (raw.value !== "" && raw.value !== null && raw.value !== undefined && !isUuid(raw.value)) return fail("Choose a valid admin.");
      fn = "admin_support_assign"; args = { p_ticket_id: raw.ticketId, p_assignee: isUuid(raw.value) ? raw.value : null }; done = "Assignment updated."; break;
    case "reopen": fn = "admin_support_reopen"; args = { p_ticket_id: raw.ticketId, p_expected: expected }; done = "Ticket reopened (In Progress)."; break;
    case "note": { const m = validateMessage(raw.value); if (!m.ok) return fail(m.error, { value: m.error });
      fn = "admin_support_add_note"; args = { p_ticket_id: raw.ticketId, p_body: m.value }; done = "Internal note saved."; break; }
    default: return fail("Unknown action.");
  }
  try {
    const r = await d.client.rpc(fn, args);
    return r.error ? fail(mapError(r.error, SUPPORT_ERRORS)) : ok(done);
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
