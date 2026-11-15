// Safe post-auth redirect handling. Pure module (no framework imports).
// Only same-origin, relative, allow-listed path prefixes are ever returned.

export const SAFE_REDIRECT_PREFIXES: readonly string[] = [
  "/account",
  "/profile",
  "/worker",
  "/advertiser",
];

export const DEFAULT_AFTER_LOGIN = "/account";

/**
 * Returns a safe relative path or the fallback. Rejects absolute URLs,
 * protocol-relative URLs (//evil), backslashes, control characters,
 * encoded tricks and anything outside the allow-list.
 */
export function safeNextPath(
  raw: string | null | undefined,
  fallback: string = DEFAULT_AFTER_LOGIN,
): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 200) return fallback;

  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  // Validate both the raw and the decoded form.
  for (const value of [raw, decoded]) {
    if (!value.startsWith("/")) return fallback;
    if (value.startsWith("//")) return fallback;
    if (value.includes("\\")) return fallback;
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (c < 0x20 || c === 0x7f) return fallback;
    }
    if (/^\/[a-z][a-z0-9+.-]*:/i.test(value)) return fallback;
  }
  const pathOnly = decoded.split(/[?#]/)[0];
  // Dot segments and empty segments can normalise into //host in a browser.
  if (pathOnly.split("/").slice(1).some((seg, i, a) => seg === ".." || seg === "." || (seg === "" && i !== a.length - 1))) return fallback;
  const allowed = SAFE_REDIRECT_PREFIXES.some(
    (p) => pathOnly === p || pathOnly.startsWith(p + "/"),
  );
  return allowed ? raw : fallback;
}
