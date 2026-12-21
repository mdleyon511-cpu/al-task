"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/common/core/flow";
import { fail, GENERIC } from "@/lib/common/core/flow";
import { formToRaw, sessionDeps } from "@/lib/phase06/server";
import { acknowledgeRuleFlow, guideActionFlow, ruleActionFlow, saveCategoryFlow, saveGuideFlow, saveRuleFlow } from "@/lib/content/core/flows";

type S = ActionState<unknown>;
const userPaths = () => { revalidatePath("/account/rules", "layout"); };
const helpPaths = () => { revalidatePath("/account/help", "layout"); revalidatePath("/admin/guides", "layout"); };
const rulePaths = () => { revalidatePath("/account/rules", "layout"); revalidatePath("/admin/al-task-rules", "layout"); };

export async function acknowledgeRuleAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await acknowledgeRuleFlow(base, formToRaw(fd, ["versionId"])); if (r.status === "success") userPaths(); return r; } catch { return fail(GENERIC); }
}
export async function saveGuideAction(_p: S, fd: FormData): Promise<S> {
  try {
    const { base } = await sessionDeps();
    const r = await saveGuideFlow(base, formToRaw(fd, ["id", "categoryId", "title", "slug", "summary", "kind", "audience", "content", "changeNote", "revision"]));
    if (r.status === "success") helpPaths();
    return r;
  } catch { return fail(GENERIC); }
}
export async function guideAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await guideActionFlow(base, formToRaw(fd, ["kind", "id", "versionId", "revision", "confirm"])); if (r.status === "success") helpPaths(); return r; } catch { return fail(GENERIC); }
}
export async function saveCategoryAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await saveCategoryFlow(base, formToRaw(fd, ["id", "name", "slug", "description", "sortOrder", "published"])); if (r.status === "success") helpPaths(); return r; } catch { return fail(GENERIC); }
}
export async function saveRuleAction(_p: S, fd: FormData): Promise<S> {
  try {
    const { base } = await sessionDeps();
    const r = await saveRuleFlow(base, formToRaw(fd, ["ruleId", "slug", "title", "content", "changeSummary", "changeReason", "important", "effectiveAt", "revision"]));
    if (r.status === "success") rulePaths();
    return r;
  } catch { return fail(GENERIC); }
}
export async function ruleAction(_p: S, fd: FormData): Promise<S> {
  try { const { base } = await sessionDeps(); const r = await ruleActionFlow(base, formToRaw(fd, ["kind", "versionId", "effectiveAt", "revision", "confirm", "changeReason"])); if (r.status === "success") rulePaths(); return r; } catch { return fail(GENERIC); }
}
