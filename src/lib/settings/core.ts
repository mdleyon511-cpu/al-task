// Phase 11.2 account settings: pure allow-list validation and safe date formatting.
export const LANGUAGE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "bn", label: "বাংলা (Bangla)" },
] as const;

export const TIME_ZONE_OPTIONS = [
  { value: "UTC", label: "UTC" },
  { value: "Asia/Dhaka", label: "Dhaka (UTC+06:00)" },
  { value: "Asia/Kolkata", label: "Kolkata (UTC+05:30)" },
  { value: "Asia/Kathmandu", label: "Kathmandu (UTC+05:45)" },
  { value: "Asia/Dubai", label: "Dubai (UTC+04:00)" },
  { value: "Asia/Singapore", label: "Singapore (UTC+08:00)" },
  { value: "Europe/London", label: "London" },
  { value: "Europe/Berlin", label: "Berlin" },
  { value: "America/New_York", label: "New York" },
  { value: "America/Chicago", label: "Chicago" },
  { value: "America/Los_Angeles", label: "Los Angeles" },
  { value: "Australia/Sydney", label: "Sydney" },
] as const;

export const DEFAULT_PANEL_OPTIONS = [
  { value: "worker", label: "Worker" },
  { value: "advertiser", label: "Advertiser" },
] as const;

export type PreferredLanguage = (typeof LANGUAGE_OPTIONS)[number]["value"];
export type PreferredTimeZone = (typeof TIME_ZONE_OPTIONS)[number]["value"];
export type DefaultPanel = (typeof DEFAULT_PANEL_OPTIONS)[number]["value"];

export type UserSettings = {
  preferredLanguage: PreferredLanguage;
  timeZone: PreferredTimeZone;
  defaultPanel: DefaultPanel;
  reducedMotion: boolean;
};

export type SettingsErrors = Partial<Record<"preferredLanguage" | "timeZone" | "defaultPanel", string>>;

const hasValue = <T extends readonly { value: string }[]>(items: T, value: unknown): value is T[number]["value"] =>
  typeof value === "string" && items.some((item) => item.value === value);

export function validateUserSettings(raw: Record<string, unknown>): {
  value: UserSettings | null;
  errors: SettingsErrors;
} {
  const errors: SettingsErrors = {};
  const preferredLanguage = raw.preferredLanguage;
  const timeZone = raw.timeZone;
  const defaultPanel = raw.defaultPanel;

  if (!hasValue(LANGUAGE_OPTIONS, preferredLanguage)) errors.preferredLanguage = "Choose English or বাংলা.";
  if (!hasValue(TIME_ZONE_OPTIONS, timeZone)) errors.timeZone = "Choose a time zone from the list.";
  if (!hasValue(DEFAULT_PANEL_OPTIONS, defaultPanel)) errors.defaultPanel = "Choose Worker or Advertiser.";

  if (Object.keys(errors).length) return { value: null, errors };

  return {
    value: {
      preferredLanguage: preferredLanguage as PreferredLanguage,
      timeZone: timeZone as PreferredTimeZone,
      defaultPanel: defaultPanel as DefaultPanel,
      reducedMotion: raw.reducedMotion === "on" || raw.reducedMotion === "true" || raw.reducedMotion === true,
    },
    errors,
  };
}

export function isSupportedTimeZone(value: unknown): value is PreferredTimeZone {
  return hasValue(TIME_ZONE_OPTIONS, value);
}

export function formatInTimeZone(value: string, timeZone: unknown): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  const zone = isSupportedTimeZone(timeZone) ? timeZone : "UTC";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone,
  }).format(date);
}
