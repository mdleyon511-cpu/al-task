"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/common/core/flow";
import { fail, GENERIC } from "@/lib/common/core/flow";
import { formToRaw, sessionDeps } from "@/lib/phase06/server";
import { serviceConfigured } from "@/lib/supabase/service";
import { adminTicketFlow, closeTicketFlow, createTicketFlow, replyFlow, type SupportDeps } from "@/lib/support/core/flows";
import { readFiles, supportStorage } from "@/lib/support/server";

async function deps(): Promise<SupportDeps> {
  const { base } = await sessionDeps();
  return { ...base, storage: supportStorage() };
}
const NO_STORAGE = "Attachments are not available right now.";
const paths = () => { revalidatePath("/worker/support", "layout"); revalidatePath("/advertiser/support", "layout"); revalidatePath("/admin/support-tickets"); };

// Identity is the verified session; the ids in the form only select WHICH of the caller's tickets (the database checks ownership).
export async function createTicketAction(_p: ActionState<unknown>, fd: FormData): Promise<ActionState<unknown>> {
  try {
    const files = await readFiles(fd, "files");
    if (files.length && !serviceConfigured()) return fail(NO_STORAGE);
    const r = await createTicketFlow(await deps(), formToRaw(fd, ["mode", "category", "subject", "description", "key"]), files);
    if (r.status === "success") paths();
    return r;
  } catch { return fail(GENERIC); }
}
export async function replyTicketAction(_p: ActionState<unknown>, fd: FormData): Promise<ActionState<unknown>> {
  try {
    const files = await readFiles(fd, "files");
    if (files.length && !serviceConfigured()) return fail(NO_STORAGE);
    const r = await replyFlow(await deps(), "owner", formToRaw(fd, ["ticketId", "body", "key"]), files);
    if (r.status === "success") paths();
    return r;
  } catch { return fail(GENERIC); }
}
export async function closeTicketAction(_p: ActionState<unknown>, fd: FormData): Promise<ActionState<unknown>> {
  try { const r = await closeTicketFlow(await deps(), formToRaw(fd, ["ticketId"])); if (r.status === "success") paths(); return r; } catch { return fail(GENERIC); }
}
export async function adminReplyAction(_p: ActionState<unknown>, fd: FormData): Promise<ActionState<unknown>> {
  try {
    const files = await readFiles(fd, "files");
    if (files.length && !serviceConfigured()) return fail(NO_STORAGE);
    const r = await replyFlow(await deps(), "admin", formToRaw(fd, ["ticketId", "body", "key"]), files);
    if (r.status === "success") paths();
    return r;
  } catch { return fail(GENERIC); }
}
export async function adminTicketAction(_p: ActionState<unknown>, fd: FormData): Promise<ActionState<unknown>> {
  try { const r = await adminTicketFlow(await deps(), formToRaw(fd, ["kind", "ticketId", "value", "expected"])); if (r.status === "success") paths(); return r; } catch { return fail(GENERIC); }
}
