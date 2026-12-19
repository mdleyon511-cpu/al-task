"use server";

import { revalidatePath } from "next/cache";
import { fail, GENERIC, type ActionState } from "@/lib/common/core/flow";
import { formToRaw, sessionDeps } from "@/lib/phase06/server";
import { savePrivacyPreferencesFlow } from "@/lib/privacy/flows";

export async function savePrivacyPreferencesAction(
  _previous: ActionState<undefined>,
  formData: FormData,
): Promise<ActionState<undefined>> {
  try {
    const { base } = await sessionDeps();
    const raw = formToRaw(formData, [
      "profileVisibility",
      "showCountryCity",
      "showOccupation",
      "showHobby",
      "showPrimaryDevice",
    ]);
    const result = await savePrivacyPreferencesFlow(base, raw);
    if (result.status === "success") {
      revalidatePath("/account/privacy");
      revalidatePath("/account");
    }
    return result;
  } catch {
    return fail(GENERIC);
  }
}
