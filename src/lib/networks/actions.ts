"use server";

import { revalidatePath } from "next/cache";
import { clientIp, limiter } from "@/lib/auth/limiter";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";
import { linkAccountFlow, unlinkAccountFlow, type ActionState, type Deps, type NetClient } from "@/lib/networks/core/flows";

const genericError = (): ActionState => ({ status: "error", message: "Something went wrong. Please try again.", stamp: Date.now() });

/** Wires the real session in. The user id comes from supabase.auth.getUser() (Auth-server confirmed), never from the form. */
async function deps(): Promise<Deps> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  const user = error ? null : data.user;
  return {
    client: supabase as unknown as NetClient,
    user: user ? { id: user.id, emailConfirmed: !!user.email_confirmed_at } : null,
    limiter,
    ip: await clientIp(),
  };
}

function toRaw(formData: FormData): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  // Allow-list: anything else in the form (user id, role, status, ...) is ignored.
  for (const key of ["networkSlug", "username", "url", "confirmPhoto", "confirmPublic", "accountId", "confirm"]) {
    const v = formData.get(key);
    if (typeof v === "string") raw[key] = v;
  }
  return raw;
}

export async function linkAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const result = await linkAccountFlow(await deps(), toRaw(formData));
    if (result.status === "success") revalidatePath("/worker/accounts");
    return result;
  } catch {
    return genericError();
  }
}

export async function unlinkAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const result = await unlinkAccountFlow(await deps(), toRaw(formData));
    if (result.status === "success") revalidatePath("/worker/accounts");
    return result;
  } catch {
    return genericError();
  }
}
