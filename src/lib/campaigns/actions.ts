"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/common/core/flow";
import { fail, GENERIC } from "@/lib/common/core/flow";
import { formToRaw, sessionDeps } from "@/lib/phase06/server";
import { cancelCampaignFlow, createProRequestFlow, launchCampaignFlow, type ReadClient } from "@/lib/campaigns/core/flows";

async function run(fn: (d: Parameters<typeof launchCampaignFlow>[0], fd: FormData) => Promise<ActionState<unknown>>, fd: FormData): Promise<ActionState<unknown>> {
  try {
    const { supabase, base } = await sessionDeps();
    const r = await fn({ ...base, read: supabase as unknown as ReadClient }, fd);
    if (r.status === "success") { revalidatePath("/advertiser/campaigns"); revalidatePath("/advertiser/pro"); revalidatePath("/advertiser"); }
    return r;
  } catch { return fail(GENERIC); }
}
export async function launchCampaignAction(_p: ActionState<unknown>, fd: FormData) { return run((d, f) => launchCampaignFlow(d, formToRaw(f, ["serviceId", "targetUrl", "quantity", "requestId", "confirm", "country"])), fd); }
export async function cancelCampaignAction(_p: ActionState<unknown>, fd: FormData) { return run((d, f) => cancelCampaignFlow(d, formToRaw(f, ["campaignId", "confirm"])), fd); }
export async function createProRequestAction(_p: ActionState<unknown>, fd: FormData) { return run((d, f) => createProRequestFlow(d, formToRaw(f, ["category", "title", "description", "proofRequirements", "targetUrl", "quantity", "requestId"])), fd); }
