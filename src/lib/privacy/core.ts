// Phase 11.5: privacy preference validation and safe database-row normalisation.
export const PROFILE_VISIBILITY_OPTIONS = [
  { value: "private", label: "Private" },
  { value: "members", label: "Verified AL Task members" },
] as const;

export type ProfileVisibility = (typeof PROFILE_VISIBILITY_OPTIONS)[number]["value"];
export type PrivacyPreferences = {
  profileVisibility: ProfileVisibility;
  showCountryCity: boolean;
  showOccupation: boolean;
  showHobby: boolean;
  showPrimaryDevice: boolean;
};
export const DEFAULT_PRIVACY_PREFERENCES: PrivacyPreferences = {
  profileVisibility: "private",
  showCountryCity: false,
  showOccupation: false,
  showHobby: false,
  showPrimaryDevice: false,
};
export type PrivacyPreferenceErrors = Record<string, string>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function isProfileVisibility(value: unknown): value is ProfileVisibility {
  return typeof value === "string" && PROFILE_VISIBILITY_OPTIONS.some((option) => option.value === value);
}
function checked(value: unknown): boolean {
  return value === true || value === "true" || value === "on";
}
/** Missing or malformed database values always resolve to private defaults. */
export function normalisePrivacyPreferences(value: unknown): PrivacyPreferences {
  const row = isRecord(value) ? value : {};
  return {
    profileVisibility: isProfileVisibility(row.profile_visibility) ? row.profile_visibility : "private",
    showCountryCity: row.show_country_city === true,
    showOccupation: row.show_occupation === true,
    showHobby: row.show_hobby === true,
    showPrimaryDevice: row.show_primary_device === true,
  };
}
export function validatePrivacyPreferences(raw: Record<string, unknown>): {
  value: PrivacyPreferences | null;
  errors: PrivacyPreferenceErrors;
} {
  const errors: PrivacyPreferenceErrors = {};
  if (!isProfileVisibility(raw.profileVisibility)) {
    errors.profileVisibility = "Choose a supported profile visibility option.";
  }
  if (Object.keys(errors).length) return { value: null, errors };
  return {
    value: {
      profileVisibility: raw.profileVisibility as ProfileVisibility,
      showCountryCity: checked(raw.showCountryCity),
      showOccupation: checked(raw.showOccupation),
      showHobby: checked(raw.showHobby),
      showPrimaryDevice: checked(raw.showPrimaryDevice),
    },
    errors,
  };
}
