import "server-only";
import { headers } from "next/headers";
import { resolveSiteUrl } from "./core/site-url";

/**
 * Canonical origin for e-mail redirect links. In production it comes only from
 * NEXT_PUBLIC_SITE_URL (validated, https only, no path/query/credentials); request
 * headers are never trusted there. Supabase still enforces its own redirect allow-list.
 */
export async function siteUrl(): Promise<string> {
  const host = process.env.NODE_ENV === "production" ? null : (await headers()).get("host");
  const r = resolveSiteUrl({ configured: process.env.NEXT_PUBLIC_SITE_URL, host, nodeEnv: process.env.NODE_ENV });
  if (!r.ok) {
    console.error(`[auth] ${r.reason}`); // configuration message only; no secrets or user data
    throw new Error("invalid_site_url");
  }
  return r.url;
}
