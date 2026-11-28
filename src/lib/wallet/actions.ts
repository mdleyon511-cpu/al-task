"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/common/core/flow";
import { fail, GENERIC } from "@/lib/common/core/flow";
import { formToRaw, quoteWriter, rateSource, sessionDeps } from "@/lib/phase06/server";
import { serviceConfigured } from "@/lib/supabase/service";
import { addFundsFlow, requestQuoteFlow, withdrawFlow, type ReadClient, type WalletDeps } from "@/lib/wallet/core/flows";

async function run(fn: (d: WalletDeps, fd: FormData) => Promise<ActionState<unknown>>, fd: FormData, withQuotes = false): Promise<ActionState<unknown>> {
  try {
    const { supabase, base } = await sessionDeps();
    const d: WalletDeps = { ...base, read: supabase as unknown as ReadClient, ...(withQuotes && serviceConfigured() ? { rates: rateSource, quotes: quoteWriter() } : {}) };
    const r = await fn(d, fd);
    if (r.status === "success") { revalidatePath("/advertiser/add-funds"); revalidatePath("/worker/withdraw"); revalidatePath("/worker"); revalidatePath("/advertiser"); }
    return r;
  } catch { return fail(GENERIC); }
}
export async function requestQuoteAction(_p: ActionState<unknown>, fd: FormData) { return run((d, f) => requestQuoteFlow(d, formToRaw(f, ["methodId", "amount"])), fd, true); }
export async function addFundsAction(_p: ActionState<unknown>, fd: FormData) { return run((d, f) => addFundsFlow(d, formToRaw(f, ["methodId", "amount", "txHash", "quoteId", "note"])), fd); }
export async function withdrawAction(_p: ActionState<unknown>, fd: FormData) { return run((d, f) => withdrawFlow(d, formToRaw(f, ["methodId", "amount", "address", "requestId"])), fd); }
