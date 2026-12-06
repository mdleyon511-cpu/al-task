"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/common/core/flow";
import { fail, GENERIC } from "@/lib/common/core/flow";
import { formToRaw, sessionDeps } from "@/lib/phase06/server";
import { announcementActionFlow, groupMembersFlow, markAllReadFlow, markReadFlow, saveAnnouncementFlow, saveGroupFlow, setPreferencesFlow } from "@/lib/notifications/core/flows";
import { CATEGORY_IDS } from "@/lib/notifications/core/model";

type S = ActionState<unknown>;
const userPaths = () => revalidatePath("/account/notifications", "layout");
const adminPaths = () => { revalidatePath("/admin/announcements", "layout"); };

export async function markReadAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await markReadFlow(base, formToRaw(fd, ["id", "read"])); if (r.status === "success") userPaths(); return r; } catch { return fail(GENERIC); }
}
export async function markAllReadAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await markAllReadFlow(base, formToRaw(fd, ["category"])); if (r.status === "success") userPaths(); return r; } catch { return fail(GENERIC); }
}
export async function setPreferencesAction(_p: S, fd: FormData): Promise<S> {
  try {
    const { base } = await sessionDeps();
    const r = await setPreferencesFlow(base, formToRaw(fd, CATEGORY_IDS.map((c) => `pref_${c}`)), CATEGORY_IDS);
    if (r.status === "success") userPaths();
    return r;
  } catch { return fail(GENERIC); }
}
export async function saveAnnouncementAction(_p: S, fd: FormData): Promise<S> {
  try {
    const { base } = await sessionDeps();
    const r = await saveAnnouncementFlow(base, formToRaw(fd, ["id", "title", "body", "important", "targetAll", "targetWorkers", "targetAdvertisers", "groupIds", "scheduledFor", "expiresAt", "revision"]));
    if (r.status === "success") adminPaths();
    return r;
  } catch { return fail(GENERIC); }
}
export async function announcementAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await announcementActionFlow(base, formToRaw(fd, ["kind", "id", "scheduledFor"])); if (r.status === "success") adminPaths(); return r; } catch { return fail(GENERIC); }
}
export async function saveGroupAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await saveGroupFlow(base, formToRaw(fd, ["id", "name", "description"])); if (r.status === "success") adminPaths(); return r; } catch { return fail(GENERIC); }
}
export async function groupMembersAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await groupMembersFlow(base, formToRaw(fd, ["kind", "groupId", "usernames", "userId"])); if (r.status === "success") adminPaths(); return r; } catch { return fail(GENERIC); }
}
