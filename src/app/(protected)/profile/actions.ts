"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sanitiseSavedValues, updateProfileFlow, type ActionState, type ProfileClient } from "@/lib/auth/core/flows";
import { PROFILE_COLUMNS } from "@/lib/auth/core/validation";
import { clientIp, limiter } from "@/lib/auth/limiter";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";

export async function saveProfileAction(prev: ActionState, formData: FormData): Promise<ActionState> {
  const raw: Record<string, unknown> = {};
  // Only the allow-listed columns are read; role/account_status/etc. in the
  // submitted form are ignored by construction.
  for (const key of PROFILE_COLUMNS) {
    const v = formData.get(key);
    raw[key] = typeof v === "string" ? v : "";
  }
  const setup = formData.get("mode") === "setup";
  // Display-only baseline coming back from the browser; it is never written to the database.
  const previousSaved = sanitiseSavedValues(prev?.saved);

  let result: ActionState;
  try {
    const supabase = await createSupabaseServerClient();
    // Auth-server confirmed user (not just signed JWT claims): the e-mail must be verified.
    const { data, error } = await supabase.auth.getUser();
    const user = error ? null : data.user;
    result = await updateProfileFlow(
      {
        client: supabase as unknown as ProfileClient,
        userId: user?.id ?? null,
        emailConfirmed: !!user?.email_confirmed_at,
        limiter,
        ip: await clientIp(),
        previousSaved,
      },
      raw,
    );
  } catch {
    return { status: "error", message: "Something went wrong. Please try again.", values: sanitiseSavedValues(raw), saved: previousSaved, stamp: Date.now() };
  }
  if (result.status === "success") {
    revalidatePath("/account");
    revalidatePath("/profile");
    if (setup) redirect("/account");
  }
  return { ...result, stamp: Date.now() };
}
