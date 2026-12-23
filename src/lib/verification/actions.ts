"use server";

import { revalidatePath } from "next/cache";
import { ocrEngine } from "@/lib/verification/ocr-server";
import { formToRaw, readImageField, sessionDeps, storageFor, verifyServiceClient } from "@/lib/phase06/server";
import { IDLE, startVerificationFlow, submitScreenshotFlow, type StartState, type SubmitState, type UserClient, type VerifyDeps } from "@/lib/verification/core/pipeline";

const GENERIC = { status: "error" as const, message: "Something went wrong. Please try again.", stamp: Date.now() };
void IDLE;

async function deps(): Promise<VerifyDeps> {
  const { supabase, base } = await sessionDeps();
  return {
    user: base.user, client: supabase as unknown as UserClient, service: verifyServiceClient(), storage: storageFor("network-evidence"),
    limiter: base.limiter, ip: base.ip, ocr: ocrEngine(), adapterCtx: {
      fetch: fetchForAdapters,
      env: { GITHUB_TOKEN: process.env.GITHUB_TOKEN, YOUTUBE_API_KEY: process.env.YOUTUBE_API_KEY },
      onFailure: (failure) => console.warn("[altask:verification-api]", {
        provider: failure.provider, outcome: "failed", failureCode: failure.failureCode, attempts: failure.attempt,
      }),
    }, onError: base.onError,
  };
}
// Adapters only ever call the fixed public hosts they build themselves; redirects are refused and nothing from the worker is forwarded.
const fetchForAdapters: VerifyDeps["adapterCtx"]["fetch"] = async (url, init) => {
  const r = await fetch(url, { headers: init.headers, signal: init.signal, redirect: init.redirect, cache: "no-store" });
  return { status: r.status, text: () => r.text() };
};

/** Issues or renews the bio code. The plain code is returned once, in this response only. */
export async function startVerificationAction(_prev: StartState, formData: FormData): Promise<StartState> {
  try {
    const r = await startVerificationFlow(await deps(), formToRaw(formData, ["accountId"]));
    if (r.status === "code") revalidatePath("/worker/accounts");
    return r;
  } catch { return { ...GENERIC, stamp: Date.now() }; }
}

export async function submitScreenshotAction(_prev: SubmitState, formData: FormData): Promise<SubmitState> {
  try {
    const raw = formToRaw(formData, ["accountId"]);
    const r = await submitScreenshotFlow(await deps(), { accountId: raw.accountId, file: await readImageField(formData, "screenshot") });
    if (r.status !== "error") revalidatePath("/worker/accounts");
    return r;
  } catch { return { ...GENERIC, stamp: Date.now() }; }
}
