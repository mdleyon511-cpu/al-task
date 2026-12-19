"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/common/core/flow";
import { fail, GENERIC } from "@/lib/common/core/flow";
import { formToRaw, readImageField, sessionDeps, storageFor } from "@/lib/phase06/server";
import { cancelTaskFlow, reportTaskFlow, reserveTaskFlow, submitTaskFlow } from "@/lib/tasks/core/flows";

async function run(fn: (d: Awaited<ReturnType<typeof sessionDeps>>["base"], fd: FormData) => Promise<ActionState<unknown>>, fd: FormData): Promise<ActionState<unknown>> {
  try {
    const { base } = await sessionDeps();
    const r = await fn(base, fd);
    if (r.status === "success") { revalidatePath("/worker/tasks"); revalidatePath("/worker/my-tasks"); revalidatePath("/worker/progress"); revalidatePath("/worker"); }
    return r;
  } catch { return fail(GENERIC); }
}
export async function startTaskAction(_p: ActionState<unknown>, fd: FormData) { return run((b, f) => reserveTaskFlow(b, formToRaw(f, ["campaignId"])), fd); }
export async function cancelTaskAction(_p: ActionState<unknown>, fd: FormData) { return run((b, f) => cancelTaskFlow(b, formToRaw(f, ["reservationId"])), fd); }
export async function reportTaskAction(_p: ActionState<unknown>, fd: FormData) { return run((b, f) => reportTaskFlow(b, formToRaw(f, ["campaignId", "category", "details"])), fd); }
export async function submitTaskAction(_p: ActionState<unknown>, fd: FormData) {
  return run(async (b, f) => submitTaskFlow({ ...b, storage: storageFor("task-proofs") }, { ...formToRaw(f, ["reservationId", "note"]), file: await readImageField(f, "proof") }), fd);
}
