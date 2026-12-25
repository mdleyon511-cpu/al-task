import { resolveSiteUrl } from "../auth/core/site-url.ts";

export type PublicSitemapEntry = {
  url: string;
  changeFrequency: "monthly";
  priority: number;
};

export type RobotsManifest = {
  rules: Array<{
    userAgent: string;
    allow: string;
    disallow: string[];
  }>;
  sitemap?: string;
};

/** Resolve the configured origin without ever trusting request Host or forwarded headers. */
export function getCanonicalSiteOrigin(
  configured: string | null = process.env.NEXT_PUBLIC_SITE_URL ?? null,
  nodeEnv: string | null = process.env.NODE_ENV ?? null,
): string | null {
  const result = resolveSiteUrl({ configured, nodeEnv });
  return result.ok ? result.url : null;
}

function checkedOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Only deliberately public, indexable routes belong in the sitemap. */
export function buildPublicSitemap(origin: string | null): PublicSitemapEntry[] {
  const base = checkedOrigin(origin);
  if (!base) return [];

  return [
    { url: new URL("/", base).toString(), changeFrequency: "monthly", priority: 1 },
    { url: new URL("/support", base).toString(), changeFrequency: "monthly", priority: 0.5 },
  ];
}

/** Private account, workflow and administrative routes must not be suggested for indexing. */
export function buildRobotsManifest(origin: string | null): RobotsManifest {
  const base = checkedOrigin(origin);
  return {
    rules: [{
      userAgent: "*",
      allow: "/",
      disallow: [
        "/account",
        "/admin",
        "/advertiser",
        "/api",
        "/maintenance",
        "/profile",
        "/support-download",
        "/worker",
        "/login",
        "/signup",
        "/confirm-signup",
        "/forgot-password",
        "/reset-password",
        "/recover-password",
        "/resend-confirmation",
      ],
    }],
    ...(base ? { sitemap: new URL("/sitemap.xml", base).toString() } : {}),
  };
}
