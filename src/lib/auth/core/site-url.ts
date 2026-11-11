// Canonical site-origin resolution for e-mail redirect links. Pure module.
// Production never derives the origin from request headers.

export type SiteUrlInput = {
  configured?: string | null; // NEXT_PUBLIC_SITE_URL
  host?: string | null; // request Host (development only)
  nodeEnv?: string | null;
};

/** Returns a canonical origin (no trailing slash) or null if the value is not acceptable. */
export function parseCanonicalOrigin(value: string | null | undefined, opts: { httpsOnly: boolean }): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let u: URL;
  try {
    u = new URL(value.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && !opts.httpsOnly)) return null;
  if (u.username || u.password) return null;
  if (u.search || u.hash) return null;
  if (u.pathname !== "/" && u.pathname !== "") return null;
  if (!u.hostname) return null;
  // Reject inputs whose raw text hides extras the parser normalised away (e.g. "https://a.com?")
  if (/[?#@\\\s]/.test(value.trim().replace(/^https?:\/\//i, ""))) return null;
  return u.origin;
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/;

/**
 * production: NEXT_PUBLIC_SITE_URL is mandatory and must be a clean https origin.
 * otherwise: a valid configured origin, else http://localhost[:port] from the
 * Host header when (and only when) it is a loopback host, else http://localhost:3000.
 */
export function resolveSiteUrl(i: SiteUrlInput): { ok: true; url: string } | { ok: false; reason: string } {
  if (i.nodeEnv === "production") {
    const url = parseCanonicalOrigin(i.configured, { httpsOnly: true });
    return url
      ? { ok: true, url }
      : { ok: false, reason: "NEXT_PUBLIC_SITE_URL must be set to a clean https origin (e.g. https://example.com) in production." };
  }
  const configured = parseCanonicalOrigin(i.configured, { httpsOnly: false });
  if (configured) return { ok: true, url: configured };
  const host = (i.host ?? "").trim();
  if (LOCAL_HOST.test(host)) return { ok: true, url: `http://${host}` };
  return { ok: true, url: "http://localhost:3000" };
}
