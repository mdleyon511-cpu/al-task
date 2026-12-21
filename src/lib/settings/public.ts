import "server-only";
import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";
import {
  DEFAULT_WEBSITE_SETTINGS,
  WEBSITE_SETTING_KEYS,
  readWebsiteSettings,
  type WebsiteSettings,
} from "./website";

export const loadPublicWebsiteSettings = cache(async (): Promise<WebsiteSettings> => {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("site_settings")
      .select("key,value")
      .eq("is_public", true)
      .in("key", [...WEBSITE_SETTING_KEYS]);

    if (error) return DEFAULT_WEBSITE_SETTINGS;
    return readWebsiteSettings((data ?? []) as Array<{ key: string; value: unknown }>);
  } catch {
    return DEFAULT_WEBSITE_SETTINGS;
  }
});

/** A saved account preference takes priority; website defaults are used for signed-out users and missing preferences. */
export async function loadDocumentPreferences(defaults: {
  defaultLanguage: "en" | "bn";
  timeZone: string;
}): Promise<{ language: "en" | "bn"; timeZone: string }> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: authData, error: authError } = await supabase.auth.getUser();
    const user = authError ? null : authData.user;
    if (!user) return { language: defaults.defaultLanguage, timeZone: defaults.timeZone };

    const [profileResult, preferenceResult] = await Promise.all([
      supabase.from("profiles").select("preferred_language").eq("id", user.id).maybeSingle(),
      supabase.from("user_preferences").select("time_zone").eq("user_id", user.id).maybeSingle(),
    ]);

    const language = profileResult.data?.preferred_language === "bn"
      ? "bn"
      : profileResult.data?.preferred_language === "en"
        ? "en"
        : defaults.defaultLanguage;

    let timeZone = defaults.timeZone;
    const candidate = preferenceResult.data?.time_zone;
    if (typeof candidate === "string" && candidate.length <= 80) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: candidate });
        timeZone = candidate;
      } catch {
        // Keep the platform default if a stored preference is invalid.
      }
    }

    return { language, timeZone };
  } catch {
    return { language: defaults.defaultLanguage, timeZone: defaults.timeZone };
  }
}
