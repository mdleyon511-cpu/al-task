// Input validation shared by Server Actions and tests. Pure module.
// Mirrors the Phase 02 database constraints on public.profiles.

export type FieldErrors = Record<string, string>;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72; // bcrypt input limit used by Supabase Auth

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normaliseEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function validateEmail(value: unknown): string | null {
  const email = normaliseEmail(value);
  if (!email) return "Email is required.";
  if (email.length > 254 || !EMAIL_RE.test(email)) return "Enter a valid email address.";
  return null;
}

export function validatePassword(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return "Password is required.";
  if (value.length < PASSWORD_MIN_LENGTH)
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (value.length > PASSWORD_MAX_LENGTH)
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value))
    return "Password must contain at least one letter and one number.";
  return null;
}

export function validateSignup(input: {
  email: unknown;
  password: unknown;
  confirmPassword: unknown;
}): FieldErrors {
  const errors: FieldErrors = {};
  const e = validateEmail(input.email);
  if (e) errors.email = e;
  const p = validatePassword(input.password);
  if (p) errors.password = p;
  if (!p && input.password !== input.confirmPassword)
    errors.confirmPassword = "Passwords do not match.";
  return errors;
}

export function validateLogin(input: { email: unknown; password: unknown }): FieldErrors {
  const errors: FieldErrors = {};
  const e = validateEmail(input.email);
  if (e) errors.email = e;
  // Login does not apply the strength policy (older accounts), only presence.
  if (typeof input.password !== "string" || input.password.length === 0)
    errors.password = "Password is required.";
  else if (input.password.length > PASSWORD_MAX_LENGTH) errors.password = "Password is too long.";
  return errors;
}

export function validateReset(input: { password: unknown; confirmPassword: unknown }): FieldErrors {
  const errors: FieldErrors = {};
  const p = validatePassword(input.password);
  if (p) errors.password = p;
  else if (input.password !== input.confirmPassword)
    errors.confirmPassword = "Passwords do not match.";
  return errors;
}

// ---------------------------------------------------------------- profile

export const GENDERS = ["male", "female", "other"] as const;
export type Gender = (typeof GENDERS)[number];

export type ProfileInput = {
  username: string | null;
  country: string | null;
  country_code: string | null;
  city: string | null;
  gender: Gender | null;
  postcode: string | null;
  primary_device: string | null;
  hobby: string | null;
  date_of_birth: string | null;
  occupation: string | null;
  preferred_language: string;
};

// Exactly the columns the database lets a user update (besides avatar_url,
// which is intentionally not editable in Phase 03).
export const PROFILE_COLUMNS = [
  "username",
  "country",
  "country_code",
  "city",
  "gender",
  "postcode",
  "primary_device",
  "hobby",
  "date_of_birth",
  "occupation",
  "preferred_language",
] as const;

const TEXT_LIMITS: Record<string, number> = {
  country: 80,
  city: 80,
  postcode: 20,
  primary_device: 80,
  hobby: 120,
  occupation: 100,
};

function clean(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().replace(/\s+/g, " ");
  return v.length ? v : null;
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Normalises raw form values and validates them against the DB constraints. */
export function validateProfile(
  raw: Record<string, unknown>,
  today: Date = new Date(),
): { value: ProfileInput; errors: FieldErrors } {
  const errors: FieldErrors = {};

  const username = clean(raw.username);
  if (username !== null && !/^[A-Za-z0-9_]{3,30}$/.test(username))
    errors.username = "Use 3–30 letters, numbers or underscores.";

  const countryCodeRaw = clean(raw.country_code);
  const country_code = countryCodeRaw ? countryCodeRaw.toUpperCase() : null;
  if (country_code !== null && !/^[A-Z]{2}$/.test(country_code))
    errors.country_code = "Use a two-letter country code, e.g. BD.";

  const genderRaw = clean(raw.gender);
  let gender: Gender | null = null;
  if (genderRaw !== null) {
    if ((GENDERS as readonly string[]).includes(genderRaw)) gender = genderRaw as Gender;
    else errors.gender = "Choose one of the listed options.";
  }

  const dobRaw = clean(raw.date_of_birth);
  let date_of_birth: string | null = null;
  if (dobRaw !== null) {
    const todayStr = today.toISOString().slice(0, 10);
    if (!isRealDate(dobRaw)) errors.date_of_birth = "Enter a valid date.";
    else if (dobRaw > todayStr) errors.date_of_birth = "Date of birth cannot be in the future.";
    else if (dobRaw < "1900-01-01") errors.date_of_birth = "Enter a valid date.";
    else date_of_birth = dobRaw;
  }

  const langRaw = clean(raw.preferred_language) ?? "en";
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(langRaw))
    errors.preferred_language = "Use a language code such as en or bn.";

  const text: Record<string, string | null> = {};
  for (const [key, max] of Object.entries(TEXT_LIMITS)) {
    const v = clean(raw[key]);
    if (v !== null && v.length > max) errors[key] = `Keep this under ${max} characters.`;
    text[key] = v;
  }

  return {
    value: {
      username,
      country: text.country,
      country_code,
      city: text.city,
      gender,
      postcode: text.postcode,
      primary_device: text.primary_device,
      hobby: text.hobby,
      date_of_birth,
      occupation: text.occupation,
      preferred_language: langRaw,
    },
    errors,
  };
}

/** Percentage of the 11 editable profile fields that are filled in. */
export function profileCompletion(p: Partial<Record<string, unknown>> | null | undefined): {
  filled: number;
  total: number;
  percent: number;
} {
  const total = PROFILE_COLUMNS.length;
  let filled = 0;
  for (const key of PROFILE_COLUMNS) {
    const v = p?.[key];
    if (v !== null && v !== undefined && String(v).trim() !== "") filled++;
  }
  return { filled, total, percent: Math.round((filled / total) * 100) };
}
