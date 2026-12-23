"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { fail, GENERIC, ok, type ActionState } from "@/lib/common/core/flow";
import { formToRaw, sessionDeps } from "@/lib/phase06/server";
import { isSupportedTimeZone } from "@/lib/settings/core";
import { saveUserSettingsFlow } from "@/lib/settings/flows";

const LANGUAGE_COOKIE = "al-task-language";

async function saveLanguageCookie(language: "en" | "bn") {
  const cookieStore = await cookies();
  cookieStore.set(LANGUAGE_COOKIE, language, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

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
      await saveLanguageCookie(raw.preferredLanguage === "bn" ? "bn" : "en");
      revalidatePath("/", "layout");
      revalidatePath("/account/settings");
      revalidatePath("/account");
      revalidatePath("/account/notifications");
    }
    return result;
  } catch {
    return fail(GENERIC);
  }
}

/** A narrow language action used by the global switcher; no caller-controlled user id is accepted. */
export async function updatePreferredLanguageAction(
  _previous: ActionState<undefined>,
  formData: FormData,
): Promise<ActionState<undefined>> {
  try {
    const requested = formData.get("preferredLanguage");
    if (requested !== "en" && requested !== "bn") {
      return fail("Choose English or বাংলা.");
    }

    const { supabase, base } = await sessionDeps();
    if (base.user) {
      const { data: current, error } = await supabase
        .from("user_preferences")
        .select("time_zone,default_panel,reduced_motion")
        .eq("user_id", base.user.id)
        .maybeSingle();

      if (error) return fail("Your current settings could not be loaded. Please try again.");

      const result = await saveUserSettingsFlow(base, {
        preferredLanguage: requested,
        timeZone: isSupportedTimeZone(current?.time_zone) ? current.time_zone : "UTC",
        defaultPanel: current?.default_panel === "advertiser" ? "advertiser" : "worker",
        reducedMotion: current?.reduced_motion === true,
      });
      if (result.status !== "success") return result;
    }

    await saveLanguageCookie(requested);
    revalidatePath("/", "layout");
    return ok(requested === "bn" ? "ভাষার পছন্দ সংরক্ষণ করা হয়েছে।" : "Language preference saved.");
  } catch {
    return fail(GENERIC);
  }
}
