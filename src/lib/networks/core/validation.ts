// Account-submission validation. Pure module, used by the form (client) AND by the Server Action (server).
// A valid-looking URL is NEVER proof that the worker owns the account: verification is a separate,
// trusted step (see docs/phase-05-plan.md). Passwords / codes / cookies are never asked for here.
import { getNetwork, supportsProfileUrl, type NetworkDef } from "./catalog.ts";

export const MAX_USERNAME_LENGTH = 100;
export const MAX_URL_LENGTH = 2048;

export type SubmissionInput = { networkSlug: string; username: string; url: string; confirmPhoto: boolean; confirmPublic: boolean };
export type FieldErrors = Partial<Record<"network" | "username" | "url" | "confirm", string>>;
export type ValidationResult =
  | { ok: true; network: NetworkDef; username: string | null; url: string | null }
  | { ok: false; errors: FieldErrors };

 
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** Mirror of the database function private.normalize_network_identifier (Phase 02). Kept identical on purpose. */
export function normalizeIdentifier(input: string): string | null {
  let v = input.trim().toLowerCase();
  // Facebook numeric profile links keep their id (Phase 06 migration 20261124120100): ".../profile.php?id=123" is "profile.php?id=123".
  const fb = /^(https?:\/\/)?([a-z0-9-]+\.)*facebook\.com\/profile\.php\?([^#]*&)?id=([0-9]+)/.exec(v);
  if (fb) return `profile.php?id=${fb[4]}`;
  v = v.replace(/[?#].*$/, "");
  v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  v = v.replace(/^www\./, "");
  v = v.replace(/\/+$/, "");
  if (v.includes("/")) v = v.slice(v.lastIndexOf("/") + 1);
  v = v.replace(/^@+/, "");
  return v === "" ? null : v;
}

/**
 * STRICT percent-decoding for identifiers: malformed escapes ("%ZZ", a lone "%", invalid UTF-8) return null and must be
 * REJECTED by the caller (never "keep the original string"). A decoded value that contains a control character,
 * whitespace or a path separator is also refused, because it would change what the identifier means.
 */
export function strictDecode(v: string): string | null {
  if (!v.includes("%")) return v;
  let out: string;
  try { out = decodeURIComponent(v); } catch { return null; }
  if (CONTROL.test(out) || /[\s/\\]/.test(out)) return null;
  return out;
}
const MALFORMED = "The address contains an invalid percent-encoded sequence (for example %ZZ). Copy the link again from your browser.";

/** Normalise a raw checkbox / form value. */
export const asBool = (v: unknown): boolean => v === true || v === "on" || v === "true" || v === "1";

function parseUrl(raw: string, network: NetworkDef): { ok: true; url: string; ident: string } | { ok: false; error: string } {
  if (raw.length > MAX_URL_LENGTH) return { ok: false, error: `The URL is too long (maximum ${MAX_URL_LENGTH} characters).` };
  if (CONTROL.test(raw) || /\s/.test(raw)) return { ok: false, error: "The URL must not contain spaces or control characters." };
  if (!/^https?:\/\//i.test(raw)) return { ok: false, error: "Enter a full web address that starts with https:// (http:// and other schemes such as javascript: are not accepted)." };
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, error: "This does not look like a valid web address." }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "Only http:// and https:// addresses are accepted." };
  if (u.username || u.password) return { ok: false, error: "The address must not contain a user name or password." };
  if (u.port) return { ok: false, error: "The address must not contain a port number." };
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!network.hosts.some((h) => host === h || host.endsWith("." + h))) {
    return { ok: false, error: `This is not a ${network.name} address. Use a link that starts with https://${network.hosts[0]}/ …` };
  }
  const path = u.pathname.replace(/\/+$/, "");
  if (network.slug === "facebook" && path.toLowerCase() === "/profile.php") {
    // Numeric profile links are accepted on facebook.com only (the database derives "profile.php?id=<digits>" from exactly that shape).
    const id = u.searchParams.get("id") ?? "";
    const onFacebookCom = host === "facebook.com" || host.endsWith(".facebook.com");
    if (!onFacebookCom || !/^[0-9]{5,20}$/.test(id) || u.searchParams.getAll("id").length !== 1) {
      return { ok: false, error: "This Facebook link does not name an account. Use https://www.facebook.com/profile.php?id=<number> or your username link." };
    }
    return { ok: true, url: raw, ident: `profile.php?id=${id}` };
  }
  let raw1: string | null = null, pathIndex = -1;
  for (let k = 0; k < network.paths.length; k++) { const m = network.paths[k].exec(path); if (m) { raw1 = m[1]; pathIndex = k; break; } }
  const shape = `Use the link to your ${network.name} profile page, for example ${network.urlPlaceholder}`;
  if (raw1 === null) return { ok: false, error: shape };
  // 1. strict decoding of what the path pattern captured; 2. the identity the DATABASE derives from the whole link must be the same.
  const ident = strictDecode(raw1);
  if (ident === null) return { ok: false, error: MALFORMED };
  const bare = ident.replace(/^@+/, "");
  const dbIdent = strictDecode(normalizeIdentifier(raw) ?? "");
  if (dbIdent === null) return { ok: false, error: MALFORMED };
  if (dbIdent !== bare.toLowerCase()) return { ok: false, error: shape };
  // 3. network-specific rule for link identifiers.
  const check = network.identityCheck ?? (network.rules.status === "verified" ? (id: string) => network.username.test(id) : undefined);
  if (check && !check(bare, pathIndex)) return { ok: false, error: `This link does not contain a valid ${network.name} identifier. ${network.usernameHint}.` };
  if (network.reservedNames?.includes(bare.toLowerCase())) return { ok: false, error: `This is a ${network.name} site page, not a profile. Use the link to your own profile.` };
  return { ok: true, url: raw, ident: bare };
}

export function validateSubmission(input: SubmissionInput): ValidationResult {
  const errors: FieldErrors = {};
  const network = getNetwork(input.networkSlug);
  if (!network) return { ok: false, errors: { network: "Choose one of the supported networks." } };

  const rawUser = typeof input.username === "string" ? input.username.trim() : "";
  const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
  let username: string | null = null;
  let url: string | null = null;
  let identFromUrl: string | null = null;

  if (!rawUser && !rawUrl) {
    errors.username = supportsProfileUrl(network) ? "Enter your username or the link to your public profile." : "Enter your username.";
  }
  if (rawUser) {
    const name = rawUser.replace(/^@/, "");
    if (rawUser.length > MAX_USERNAME_LENGTH) errors.username = `The username is too long (maximum ${MAX_USERNAME_LENGTH} characters).`;
    else if (CONTROL.test(rawUser) || /\s/.test(name)) errors.username = "The username must not contain spaces or control characters.";
    else if (name.includes("%") && strictDecode(name) === null) errors.username = MALFORMED;
    else if (!network.username.test(name)) errors.username = `This is not a valid ${network.name} username. ${network.usernameHint}.`;
    else if (network.reservedNames?.includes(name.toLowerCase())) errors.username = `"${name}" is a ${network.name} site page, not a username.`;
    else username = name;
  }
  if (rawUrl) {
    if (!supportsProfileUrl(network)) errors.url = `${network.name} has no public profile link. Enter your username instead.`;
    else {
      const r = parseUrl(rawUrl, network);
      if (!r.ok) errors.url = r.error;
      else { url = r.url; identFromUrl = r.ident; }
    }
  }
  if (username && identFromUrl && (strictDecode(username) ?? username).toLowerCase() !== identFromUrl.toLowerCase()) {
    errors.url = "The username and the profile link belong to different accounts.";
  }
  if (!input.confirmPhoto || !input.confirmPublic) errors.confirm = "Please confirm that the profile has a profile photo and is public.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, network, username, url };
}
