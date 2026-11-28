// Verification capability matrix for all 20 networks, in the approved display order.
// "automatic": an official API or public page can prove the bio code without a login. Everything else is secure manual review:
// the worker uploads a screenshot of the bio, OCR gives the reviewer hints, and an Admin decides with the signed evidence URL.
// Re-check before relying on it: networks change their APIs and terms.
export type Capability = {
  slug: string;
  mode: "automatic" | "partial" | "optional" | "manual";
  adapter: string | null;
  /** What the adapter reads, or why none exists. */
  basis: string;
  /** Owner must configure something on the server for the automatic path to work. */
  needs: string | null;
};

const MANUAL = (why: string): Pick<Capability, "mode" | "adapter" | "basis" | "needs"> => ({ mode: "manual", adapter: null, basis: why, needs: null });

export const CAPABILITIES: readonly Capability[] = [
  { slug: "instagram", ...MANUAL("No official API for reading another person's public bio without that person's login/OAuth; scraping is against the terms.") },
  { slug: "youtube", mode: "optional", adapter: "youtube-data-api-v3", basis: "Official YouTube Data API channels.list?forHandle (description, thumbnails, video count).", needs: "YOUTUBE_API_KEY (server only). Without it the account goes to manual review." },
  { slug: "threads", ...MANUAL("No public read API for profile bios without authorisation.") },
  { slug: "x-twitter", ...MANUAL("The API is paid and requires an authorised app; no free public bio read.") },
  { slug: "linkedin", ...MANUAL("Profile data needs the member's OAuth consent; scraping is not permitted.") },
  { slug: "github", mode: "partial", adapter: "github-rest-users", basis: "Official REST API GET /users/{login}: bio, avatar, public repositories. GitHub has no posts: public repositories are used as the public-activity proxy.", needs: "Optional GITHUB_TOKEN (server only) to avoid the shared anonymous rate limit (60/h per server IP)." },
  { slug: "tiktok", ...MANUAL("No public bio API without the creator's authorisation.") },
  { slug: "telegram", mode: "partial", adapter: "telegram-public-page", basis: "Public page t.me/<username> (description + photo). Not an official API: if the layout changes the adapter reports unavailable and the account goes to manual review.", needs: null },
  { slug: "reddit", ...MANUAL("Public JSON is rate-limited/blocked for server clients and the API requires OAuth app approval.") },
  { slug: "soundcloud", ...MANUAL("The public API is closed to new apps.") },
  { slug: "discord", ...MANUAL("Profile bios are not publicly readable without the user's OAuth consent.") },
  { slug: "quora", ...MANUAL("No public API; scraping is not permitted.") },
  { slug: "spotify", ...MANUAL("The Web API exposes no free-text bio for user profiles.") },
  { slug: "facebook", ...MANUAL("Graph API needs the user's authorisation for profile data.") },
  { slug: "snapchat", ...MANUAL("No public profile API.") },
  { slug: "pinterest", ...MANUAL("The API needs the user's OAuth consent for profile data.") },
  { slug: "likee", ...MANUAL("No documented public API.") },
  { slug: "vk", ...MANUAL("The API needs an access token; public pages are not guaranteed machine-readable.") },
  { slug: "bluesky", mode: "automatic", adapter: "bluesky-public-appview", basis: "Official AT Protocol public AppView app.bsky.actor.getProfile (description, avatar, posts count). No login.", needs: null },
  { slug: "max", ...MANUAL("No public profile API.") },
];

export const capabilityFor = (slug: string): Capability | undefined => CAPABILITIES.find((c) => c.slug === slug);
