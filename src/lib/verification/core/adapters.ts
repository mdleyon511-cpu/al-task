// Network-specific verification adapters. Pure module: `fetch` is injected, parsers are pure functions.
// Only officially documented public APIs are registered for automatic checks. No credentials, cookies or tokens of the WORKER
// are ever requested or sent. The only platform secrets are server-side: optional GITHUB_TOKEN and required YOUTUBE_API_KEY.
// GitHub and Bluesky can use their public endpoints; YouTube without its key and Telegram without an authorised API use manual review.
// The legacy Telegram public-page parser is deliberately not present in ADAPTERS.
//
// Each adapter answers the same question: "does the PUBLIC profile of <identifier> currently contain <code> in its bio, and does it
// have a profile photo, public visibility and public activity?" -- these are the trusted facts the database requires
// (record_network_account_evidence). Hosts are fixed per adapter and the identifier is validated before it is placed in a URL
// (no SSRF, no open redirects: redirects are not followed).

export type ProfileFacts = {
  /** Identifier as the network reports it (handle / login / DID). Used for the identity comparison. */
  observedIdentifier: string;
  bio: string;
  photoPresent: boolean;
  isPublic: boolean;
  publicPostCount: number;
};
export type AdapterOutcome =
  | { outcome: "verified"; facts: ProfileFacts }
  | { outcome: "mismatch"; reason: "code_not_in_bio" | "profile_not_found" | "identity_mismatch"; facts?: ProfileFacts }
  | { outcome: "unavailable"; reason: string }
  | { outcome: "unsupported" };

export type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; redirect: "error" }) => Promise<{ status: number; text(): Promise<string> }>;
export type AdapterFailure = {
  provider: "bluesky" | "github" | "youtube" | "telegram";
  failureCode: "timeout" | "network_error" | "http_retry_exhausted" | "http_rejected";
  attempt: number;
};
export type AdapterCtx = {
  fetch: FetchLike;
  env: { GITHUB_TOKEN?: string; YOUTUBE_API_KEY?: string };
  timeoutMs?: number;
  wait?: (ms: number) => Promise<void>;
  onFailure?: (failure: AdapterFailure) => void;
};
/** `hasCode` tests a text against the stored code HASH (the plain code is never kept), see code.ts codeMatchesHash. */
export type AdapterInput = { identifier: string; hasCode: (text: string) => boolean };
export type Adapter = (input: AdapterInput, ctx: AdapterCtx) => Promise<AdapterOutcome>;

const MAX_BODY = 512 * 1024;
const UA = "AL-Task-Verification/1.0 (+account ownership check)";

const RETRYABLE_HTTP = new Set([408, 425, 500, 502, 503, 504]);
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function getText(
  ctx: AdapterCtx,
  url: string,
  headers: Record<string, string> = {},
  provider: AdapterFailure["provider"] = "telegram",
): Promise<{ status: number; body: string } | null> {
  const timeoutMs = Math.min(4_000, Math.max(1_000, Math.trunc(ctx.timeoutMs ?? 4_000)));
  const wait = ctx.wait ?? pause;
  const report = (failure: AdapterFailure) => {
    try { ctx.onFailure?.(failure); } catch { /* diagnostics must never change a verification result */ }
  };

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await ctx.fetch(url, {
        headers: { "user-agent": UA, accept: "application/json, text/html;q=0.8", ...headers },
        signal: ac.signal,
        redirect: "error",
      });
      if (RETRYABLE_HTTP.has(r.status) && attempt < 2) {
        await wait(200);
        continue;
      }
      if (RETRYABLE_HTTP.has(r.status)) report({ provider, failureCode: "http_retry_exhausted", attempt });
      else if (r.status >= 500 || r.status === 429 || r.status === 403) report({ provider, failureCode: "http_rejected", attempt });
      const body = (await r.text()).slice(0, MAX_BODY);
      return { status: r.status, body };
    } catch {
      if (attempt < 2) {
        await wait(200);
        continue;
      }
      report({ provider, failureCode: ac.signal.aborted ? "timeout" : "network_error", attempt });
      return null;
    } finally {
      clearTimeout(t);
    }
  }
  return null;
}

function decide(facts: ProfileFacts, hasCode: (t: string) => boolean): AdapterOutcome {
  return hasCode(facts.bio) ? { outcome: "verified", facts } : { outcome: "mismatch", reason: "code_not_in_bio", facts };
}

const parseJson = (s: string): Record<string, unknown> | null => {
  try { const v = JSON.parse(s); return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null; } catch { return null; }
};
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

// ---- Bluesky: public AppView, official AT Protocol XRPC, no authentication -------------------------------------------
const BSKY_ID = /^(?:did:plc:[a-z2-7]{24}|(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?)$/;
export function parseBluesky(body: string): ProfileFacts | null {
  const j = parseJson(body);
  if (!j || !str(j.did)) return null;
  const labels = Array.isArray(j.labels) ? j.labels : [];
  const hidden = labels.some((l) => l && typeof l === "object" && ["!no-unauthenticated"].includes(str((l as Record<string, unknown>).val)));
  return { observedIdentifier: str(j.handle) || str(j.did), bio: str(j.description), photoPresent: !!str(j.avatar), isPublic: !hidden, publicPostCount: num(j.postsCount) };
}
export const blueskyAdapter: Adapter = async ({ identifier, hasCode }, ctx) => {
  const id = identifier.trim().toLowerCase();
  if (!BSKY_ID.test(id)) return { outcome: "mismatch", reason: "profile_not_found" };
  const r = await getText(ctx, `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(id)}`, {}, "bluesky");
  if (!r) return { outcome: "unavailable", reason: "network_error" };
  if (r.status === 400 || r.status === 404) return { outcome: "mismatch", reason: "profile_not_found" };
  if (r.status !== 200) return { outcome: "unavailable", reason: `http_${r.status}` };
  const facts = parseBluesky(r.body);
  if (!facts) return { outcome: "unavailable", reason: "unexpected_response" };
  return decide(facts, hasCode);
};

// ---- GitHub: official REST API (anonymous 60 req/h per server IP, or GITHUB_TOKEN) -----------------------------------
const GH_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
export function parseGithub(body: string): ProfileFacts | null {
  const j = parseJson(body);
  if (!j || !str(j.login)) return null;
  const avatar = str(j.avatar_url);
  // GitHub always serves a generated identicon, so an avatar URL alone is not a "profile photo": accept only a non-identicon avatar.
  const custom = !!avatar && !/identicons?\/|\/u\/\d+\?.*d=identicon/i.test(avatar) && j.type === "User";
  // GitHub has no "posts". Public repositories are the only public activity the API exposes: used as the activity proxy (documented limitation).
  return { observedIdentifier: str(j.login), bio: str(j.bio), photoPresent: custom, isPublic: true, publicPostCount: num(j.public_repos) };
}
export const githubAdapter: Adapter = async ({ identifier, hasCode }, ctx) => {
  const id = identifier.trim();
  if (!GH_LOGIN.test(id)) return { outcome: "mismatch", reason: "profile_not_found" };
  const r = await getText(ctx, `https://api.github.com/users/${encodeURIComponent(id)}`, {
    accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(ctx.env.GITHUB_TOKEN ? { authorization: `Bearer ${ctx.env.GITHUB_TOKEN}` } : {}),
  }, "github");
  if (!r) return { outcome: "unavailable", reason: "network_error" };
  if (r.status === 404) return { outcome: "mismatch", reason: "profile_not_found" };
  if (r.status !== 200) return { outcome: "unavailable", reason: `http_${r.status}` }; // includes 403/429 rate limits
  const facts = parseGithub(r.body);
  if (!facts) return { outcome: "unavailable", reason: "unexpected_response" };
  return decide(facts, hasCode);
};

// ---- Telegram: PUBLIC web page t.me/<username> (not an official API: layout can change -> then "unavailable") -------------
const TG_USER = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const decodeEntities = (s: string) =>
  s.replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
   .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
export function parseTelegram(html: string): ProfileFacts | null {
  const title = /<div class="tgme_page_title"[^>]*>(?:<span[^>]*>)?([\s\S]*?)(?:<\/span>)?<\/div>/.exec(html);
  if (!title) return null; // not the expected page layout
  const desc = /<div class="tgme_page_description"[^>]*>([\s\S]*?)<\/div>/.exec(html);
  const extra = /<div class="tgme_page_extra"[^>]*>([\s\S]*?)<\/div>/.exec(html);
  const photo = /<img class="tgme_page_photo_image"[^>]*src="https:\/\/[^"]+"/.test(html);
  const handle = extra ? /@([A-Za-z0-9_]{5,32})/.exec(decodeEntities(extra[1])) : null;
  const bio = desc ? decodeEntities(desc[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")) : "";
  return { observedIdentifier: handle ? handle[1] : "", bio, photoPresent: photo, isPublic: true, publicPostCount: 0 };
}
export const telegramAdapter: Adapter = async ({ identifier, hasCode }, ctx) => {
  const id = identifier.trim().replace(/^@/, "");
  if (!TG_USER.test(id)) return { outcome: "mismatch", reason: "profile_not_found" };
  const r = await getText(ctx, `https://t.me/${encodeURIComponent(id)}`, { accept: "text/html" });
  if (!r) return { outcome: "unavailable", reason: "network_error" };
  if (r.status !== 200) return { outcome: "unavailable", reason: `http_${r.status}` };
  const facts = parseTelegram(r.body);
  if (!facts || !facts.observedIdentifier) return { outcome: "unavailable", reason: "unexpected_response" };
  return decide(facts, hasCode);
};

// ---- YouTube: official Data API v3 (needs YOUTUBE_API_KEY on the SERVER; without it -> unavailable -> manual review) -----
export function parseYoutube(body: string): ProfileFacts | null {
  const j = parseJson(body);
  const items = j && Array.isArray(j.items) ? j.items : [];
  const it = items[0] as Record<string, unknown> | undefined;
  if (!it) return null;
  const sn = (it.snippet ?? {}) as Record<string, unknown>;
  const st = (it.statistics ?? {}) as Record<string, unknown>;
  const thumbs = (sn.thumbnails ?? {}) as Record<string, unknown>;
  return {
    observedIdentifier: str(sn.customUrl).replace(/^@/, ""),
    bio: str(sn.description),
    photoPresent: Object.keys(thumbs).length > 0,
    isPublic: true,
    publicPostCount: Number(st.videoCount) >= 0 ? Math.floor(Number(st.videoCount)) : 0,
  };
}
export const youtubeAdapter: Adapter = async ({ identifier, hasCode }, ctx) => {
  const key = ctx.env.YOUTUBE_API_KEY;
  if (!key) return { outcome: "unavailable", reason: "not_configured" };
  const id = identifier.trim().replace(/^@/, "");
  if (!id || id.length > 100) return { outcome: "mismatch", reason: "profile_not_found" };
  const r = await getText(ctx, `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&forHandle=${encodeURIComponent("@" + id)}&key=${encodeURIComponent(key)}`, {}, "youtube");
  if (!r) return { outcome: "unavailable", reason: "network_error" };
  if (r.status !== 200) return { outcome: "unavailable", reason: `http_${r.status}` };
  const facts = parseYoutube(r.body);
  if (!facts) return { outcome: "mismatch", reason: "profile_not_found" };
  return decide(facts, hasCode);
};

export const ADAPTERS: Readonly<Record<string, Adapter>> = {
  bluesky: blueskyAdapter, github: githubAdapter, youtube: youtubeAdapter,
};

/** Identity check used before trusting an adapter result: the observed identifier must equal what the worker linked. */
export function sameIdentity(slug: string, linked: string, observed: string): boolean {
  const n = (s: string) => s.trim().replace(/^@/, "").toLowerCase();
  if (!observed) return false;
  if (slug === "youtube") return n(linked).normalize("NFC") === n(observed).normalize("NFC");
  return n(linked) === n(observed);
}
