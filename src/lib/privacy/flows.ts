// Phase 11.5: owner-scoped privacy preference save flow.
import { fail, gate, mapError, ok, GENERIC, type ActionState, type BaseDeps } from "../common/core/flow.ts";
import { validatePrivacyPreferences } from "./core.ts";

const PRIVACY_ERRORS: Readonly<Record<string, string>> = {
  invalid_privacy_preferences: "One or more privacy choices are not supported. Review the options and try again.",
};
export async function savePrivacyPreferencesFlow(
  deps: BaseDeps,
  raw: Record<string, unknown>,
): Promise<ActionState<undefined>> {
  const blocked = await gate(deps, "account-privacy-save", { max: 12, windowMs: 60_000 });
  if (blocked) return blocked;
  const checked = validatePrivacyPreferences(raw);
  if (!checked.value) return fail("Review your privacy choices and try again.", checked.errors);
  try {
    const value = checked.value;
    const result = await deps.client.rpc("save_my_privacy_preferences", {
      p_profile_visibility: value.profileVisibility,
      p_show_country_city: value.showCountryCity,
      p_show_occupation: value.showOccupation,
      p_show_hobby: value.showHobby,
      p_show_primary_device: value.showPrimaryDevice,
    });
    return result.error
      ? fail(mapError(result.error, PRIVACY_ERRORS))
      : ok("Your privacy preferences have been saved.");
  } catch (error) {
    deps.onError?.(error);
    return fail(GENERIC);
  }
}
