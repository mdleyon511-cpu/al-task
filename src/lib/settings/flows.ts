// Phase 11.2 settings flow. Session identity comes from BaseDeps; the form never sends a user id.
import { fail, gate, mapError, ok, GENERIC, type ActionState, type BaseDeps } from "../common/core/flow.ts";
import { validateUserSettings } from "./core.ts";

const SETTINGS_ERRORS: Readonly<Record<string, string>> = {
  invalid_settings: "One or more settings are not supported. Review the highlighted fields.",
  profile_not_found: "Your account profile could not be found. Please sign in again.",
};

export async function saveUserSettingsFlow(
  deps: BaseDeps,
  raw: Record<string, unknown>,
): Promise<ActionState<undefined>> {
  const blocked = await gate(deps, "account-settings-save", { max: 20, windowMs: 60_000 });
  if (blocked) return blocked;

  const checked = validateUserSettings(raw);
  if (!checked.value) return fail("Please correct your settings and try again.", checked.errors);

  try {
    const value = checked.value;
    const result = await deps.client.rpc("save_my_settings", {
      p_preferred_language: value.preferredLanguage,
      p_time_zone: value.timeZone,
      p_default_panel: value.defaultPanel,
      p_reduced_motion: value.reducedMotion,
    });
    return result.error
      ? fail(mapError(result.error, SETTINGS_ERRORS))
      : ok("Your account settings have been saved.");
  } catch (error) {
    deps.onError?.(error);
    return fail(GENERIC);
  }
}
