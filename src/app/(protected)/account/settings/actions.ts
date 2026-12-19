"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { fail, GENERIC, type ActionState } from "@/lib/common/core/flow";
import { formToRaw, sessionDeps } from "@/lib/phase06/server";
import { saveUserSettingsFlow } from "@/lib/settings/flows";

export async function saveUserSettingsAction(
  _previous: ActionState<undefined>,
  formData: FormData,
): Promise<ActionState<undefined>> {
  try {
    const { base } = await sessionDeps();
    const raw = formToRaw(formData, ["preferredLanguage", "timeZone", "defaultPanel", "reducedMotion"]);
    const result = await saveUserSettingsFlow(base, raw);

    if (result.status === "success") {
      const enabled = raw.reducedMotion === "on";
      const cookieStore = await cookies();
      cookieStore.set("al-task-reduced-motion", enabled ? "1" : "0", {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      });
      revalidatePath("/account/settings");
      revalidatePath("/account");
      revalidatePath("/account/notifications");
    }
    return result;
  } catch {
    return fail(GENERIC);
  }
}
