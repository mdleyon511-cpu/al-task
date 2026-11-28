// Central Network catalog. Pure module (no framework imports): reused by Add Account now and by
// Campaign Creation and other modules later. The ORDER below is the approved AL Task order.
// The database table public.networks (Phase 02) owns the ids and the enabled flag; slugs here MUST equal
// the seeded slugs (supabase/seed.sql). Nothing in this file is a business secret.

/**
 * How well the username / URL rules of a network are backed by official documentation (checked 2026-11-20).
 *  - "verified":   the rule below follows an official page (see `source`).
 *  - "partial":    some parts are official (see `note`), the rest is deliberately permissive.
 *  - "unverified": no official page could be read in this build; the rule is a conservative, widely known
 *                  convention, NOT an official restriction. It only guards against typos and look-alike hosts;
 *                  ownership is always established by the separate verification step.
 * The host list (look-alike protection) is enforced in every case.
 */
export type RuleSource = {
  status: "verified" | "partial" | "unverified";
  /** Official page(s) the rule was checked against (absent when unverified). */
  source?: readonly string[];
  note: string;
};

export type NetworkDef = {
  /** Equals public.networks.slug. */
  slug: string;
  /** Equals public.networks.name from the Phase 02 seed. */
  name: string;
  /** Extra words the search also matches (never shown). */
  aliases: readonly string[];
  /** Allowed profile-URL hostnames (the host itself and its subdomains). Empty = no public profile URL. */
  hosts: readonly string[];
  /** Pathname patterns; capture group 1 is the account identifier (a leading "@" is allowed in the capture). */
  paths: readonly RegExp[];
  /** Pattern for the username / identifier (without a leading "@"). */
  username: RegExp;
  usernameHint: string;
  usernamePlaceholder: string;
  urlPlaceholder: string;
  /**
   * Extra rule for the identifier taken from a profile LINK (already strictly percent-decoded, without a leading "@").
   * `pathIndex` is the index of the matching entry in `paths`. Absent = the path pattern alone decides, except that
   * networks whose rules are "verified" must also satisfy `username` (see validation.ts).
   */
  identityCheck?: (identifier: string, pathIndex: number) => boolean;
  /** Application routes that look like profile paths but are not accounts (lower-case). Applies to link AND username. */
  reservedNames?: readonly string[];
  /** Static file under /public. The file may be missing: the UI then shows a neutral placeholder (see docs). */
  logo: string;
  rules: RuleSource;
};

const YT_HANDLE = /^(?!^[\x00-\x7f]{1,2}$)(?=.{1,30}$)[\p{L}\p{N}\p{M}](?:[\p{L}\p{N}\p{M}._\-\u00B7]*[\p{L}\p{N}\p{M}])?$/u;
const BSKY_HANDLE = /^(?=.{3,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
/** Known GitHub application routes (curated, NOT an official list). These names cannot be user accounts. */
export const GITHUB_RESERVED_ROUTES: readonly string[] = ["about", "account", "apps", "codespaces", "collections", "contact", "copilot", "customer-stories", "dashboard", "enterprise", "events", "explore", "features", "issues", "join", "login", "logout", "marketplace", "new", "notifications", "orgs", "organizations", "password_reset", "pricing", "pulls", "readme", "resources", "search", "security", "sessions", "settings", "signup", "site", "solutions", "sponsors", "stars", "topics", "trending", "watching"];

/** AT Protocol DID (did:plc, 24 base32 chars): the permanent identifier of a Bluesky account. */
const BSKY_DID = /^did:plc:[a-z2-7]{24}$/;
const L = (slug: string) => `/logos/networks/${slug}.svg`;
const UNVERIFIED = (note: string): RuleSource => ({ status: "unverified", note });

export const NETWORKS: readonly NetworkDef[] = [
  { slug: "instagram", name: "Instagram", aliases: ["insta", "ig"], hosts: ["instagram.com"], paths: [/^\/([A-Za-z0-9._]{1,30})$/],
    username: /^[A-Za-z0-9._]{1,30}$/, usernameHint: "Letters, numbers, dots or underscores", usernamePlaceholder: "your_username", urlPlaceholder: "https://www.instagram.com/your_username", logo: L("instagram"),
    rules: UNVERIFIED("Instagram's help article was not retrievable here. 30 characters of letters, numbers, periods and underscores is the widely documented convention.") },
  { slug: "youtube", name: "YouTube", aliases: ["yt"], hosts: ["youtube.com"],
    paths: [/^\/(@(?:[\p{L}\p{N}\p{M}._\-\u00B7]|%[0-9A-Fa-f]{2}){1,300})$/u, /^\/(?:c|user)\/((?:[\p{L}\p{N}\p{M}._\-\u00B7]|%[0-9A-Fa-f]{2}){1,300})$/u, /^\/channel\/(UC[A-Za-z0-9_-]{22})$/],
    // Handles: 3-30 characters (ASCII needs 3; some scripts such as Han/Hangul allow fewer), letters/numbers of the supported scripts,
    // underscore, hyphen, period and Latin middle dot, but never at the beginning or end.
    username: /^(?!^[\x00-\x7f]{1,2}$)(?=.{1,30}$)[\p{L}\p{N}\p{M}](?:[\p{L}\p{N}\p{M}._\-\u00B7]*[\p{L}\p{N}\p{M}])?$/u,
    // Path-specific: @handle follows the verified handle rule; /c/ and /user/ are legacy names with no documented rule (only a
    // sane character set); /channel/ is a channel id (UC + 22), which is not a handle and must never be judged as one.
    identityCheck: (id, i) => i === 0 ? YT_HANDLE.test(id) : i === 1 ? /^[\p{L}\p{N}\p{M}._\-\u00B7]{1,100}$/u.test(id) : /^UC[A-Za-z0-9_-]{22}$/.test(id),
    usernameHint: "Your channel handle: letters or numbers, with . _ - only between them", usernamePlaceholder: "yourchannel", urlPlaceholder: "https://www.youtube.com/@yourchannel", logo: L("youtube"),
    rules: { status: "verified", source: ["https://support.google.com/youtube/answer/11585688"], note: "Handle: 3-30 chars (fewer for some scripts), letters/numbers of supported languages, _ - . and Latin middle dot not at start/end; URLs /@handle, /channel/UC..., legacy /c/ and /user/. Non-Latin handles appear percent-encoded in links." } },
  { slug: "threads", name: "Threads", aliases: [], hosts: ["threads.net", "threads.com"], paths: [/^\/(@[A-Za-z0-9._]{1,30})$/],
    username: /^[A-Za-z0-9._]{1,30}$/, usernameHint: "Your Threads username (the same as your Instagram username)", usernamePlaceholder: "your_username", urlPlaceholder: "https://www.threads.com/@your_username", logo: L("threads"),
    rules: UNVERIFIED("No official Threads/Instagram page could be read here. Hosts threads.net and threads.com are both accepted because the service moved between them.") },
  { slug: "x-twitter", name: "X (Twitter)", aliases: ["x", "twitter", "x/twitter", "tweet"], hosts: ["x.com", "twitter.com"], paths: [/^\/([A-Za-z0-9_]{1,15})$/],
    username: /^[A-Za-z0-9_]{1,15}$/, usernameHint: "Letters, numbers or underscores, up to 15 characters", usernamePlaceholder: "your_handle", urlPlaceholder: "https://x.com/your_handle", logo: L("x-twitter"),
    rules: { status: "verified", source: ["https://help.x.com/en/managing-your-account/x-username-rules"], note: "At most 15 characters; letters, numbers and underscores. No minimum is stated, so none is enforced." } },
  { slug: "linkedin", name: "LinkedIn", aliases: ["li"], hosts: ["linkedin.com"], paths: [/^\/(?:in|company)\/([A-Za-z0-9%-]{1,100})$/],
    username: /^[A-Za-z0-9%-]{1,100}$/, usernameHint: "The part after /in/ in your profile address", usernamePlaceholder: "your-name-123", urlPlaceholder: "https://www.linkedin.com/in/your-name-123", logo: L("linkedin"),
    rules: UNVERIFIED("LinkedIn's help pages block automated reading. Pattern: /in/<slug> (or /company/<slug>); percent-encoded characters allowed for non-Latin slugs.") },
  { slug: "github", name: "GitHub", aliases: ["git"], hosts: ["github.com"], paths: [/^\/([A-Za-z0-9-]{1,39})$/],
    // Official: alphanumeric characters and single hyphens, not at the start or end, at most 39 characters.
    // The profile-link pattern stays permissive so that older accounts are never rejected by link.
    username: /^(?=.{1,39}$)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/, reservedNames: GITHUB_RESERVED_ROUTES, usernameHint: "Letters, numbers and single hyphens, up to 39 characters", usernamePlaceholder: "your-username", urlPlaceholder: "https://github.com/your-username", logo: L("github"),
    rules: { status: "partial", source: ["https://docs.github.com/en/enterprise-cloud@latest/admin/managing-iam/iam-configuration-reference/username-considerations-for-external-authentication"], note: "Alphanumerics and dashes, no leading/trailing dash, no two consecutive dashes, max 39 (from GitHub's IAM documentation). The link pattern is deliberately more permissive. Known application routes (/settings, /login, /signup, …) are refused via a curated reserved list that is NOT an official list; other unknown routes still look like usernames." } },
  { slug: "tiktok", name: "TikTok", aliases: ["tik tok"], hosts: ["tiktok.com"], paths: [/^\/(@[A-Za-z0-9._]{1,24})$/],
    username: /^[A-Za-z0-9._]{1,24}$/, usernameHint: "Letters, numbers, dots or underscores", usernamePlaceholder: "your_username", urlPlaceholder: "https://www.tiktok.com/@your_username", logo: L("tiktok"),
    rules: UNVERIFIED("TikTok's support pages disallow automated reading. Letters, numbers, underscores and periods with a 24-character maximum is the widely documented convention.") },
  { slug: "telegram", name: "Telegram", aliases: ["tg"], hosts: ["t.me", "telegram.me"], paths: [/^\/([A-Za-z0-9_]{5,32})$/],
    username: /^[A-Za-z0-9_]{5,32}$/, usernameHint: "5-32 characters: letters, numbers or underscores", usernamePlaceholder: "your_username", urlPlaceholder: "https://t.me/your_username", logo: L("telegram"),
    rules: { status: "verified", source: ["https://core.telegram.org/method/account.checkUsername", "https://translations.telegram.org/en/android/settings/UsernameHelp"], note: "5-32 characters; A-z (case-insensitive), 0-9 and underscores. No first-character rule is documented, so none is enforced." } },
  { slug: "reddit", name: "Reddit", aliases: [], hosts: ["reddit.com"], paths: [/^\/(?:u|user)\/([A-Za-z0-9_-]{1,20})$/],
    username: /^[A-Za-z0-9_-]{1,20}$/, usernameHint: "Letters, numbers, dashes or underscores (without u/)", usernamePlaceholder: "your_username", urlPlaceholder: "https://www.reddit.com/user/your_username", logo: L("reddit"),
    rules: UNVERIFIED("Reddit's help centre could not be read here. Letters, numbers, - and _ with a 20-character maximum is the widely documented convention; links /u/<name> and /user/<name>.") },
  { slug: "soundcloud", name: "SoundCloud", aliases: ["sound cloud"], hosts: ["soundcloud.com"], paths: [/^\/([A-Za-z0-9_-]{1,100})$/],
    username: /^[A-Za-z0-9_-]{1,100}$/, usernameHint: "The part after soundcloud.com/ (letters, numbers, - or _)", usernamePlaceholder: "your-name", urlPlaceholder: "https://soundcloud.com/your-name", logo: L("soundcloud"),
    rules: { status: "partial", source: ["https://help.soundcloud.com/hc/en-us/articles/115003567968"], note: "Official: only numbers, lowercase letters, underscores or hyphens in the profile URL. No length is stated, so a sanity bound of 100 is used. Upper-case input is accepted because links are case-insensitive." } },
  { slug: "discord", name: "Discord", aliases: [], hosts: [], paths: [],
    // Official: 2-32 characters; Latin letters, numbers, underscore and period; two periods in a row are not allowed; case-insensitive (stored lower-case).
    username: /^(?!.*\.\.)[A-Za-z0-9_.]{2,32}$/, usernameHint: "2-32 letters, numbers, dots or underscores (no two dots in a row)", usernamePlaceholder: "your_username", urlPlaceholder: "", logo: L("discord"),
    rules: { status: "verified", source: ["https://support.discord.com/hc/en-us/articles/12620128861463-New-Usernames-Display-Names"], note: "2-32 chars; a-z, 0-9, _ and .; no consecutive periods; not case-sensitive. Discord has no public profile link, so only the username is collected." } },
  { slug: "quora", name: "Quora", aliases: [], hosts: ["quora.com"], paths: [/^\/profile\/([A-Za-z0-9_%.-]{1,100})$/],
    username: /^[A-Za-z0-9_%.-]{1,100}$/, usernameHint: "The part after /profile/ in your profile address", usernamePlaceholder: "Your-Name", urlPlaceholder: "https://www.quora.com/profile/Your-Name", logo: L("quora"),
    rules: UNVERIFIED("No official Quora documentation on profile slugs could be read here. Pattern /profile/<slug>; language subdomains are accepted.") },
  { slug: "spotify", name: "Spotify", aliases: [], hosts: ["spotify.com"], paths: [/^\/user\/([A-Za-z0-9._~%-]{1,100})$/],
    username: /^[A-Za-z0-9._~%-]{1,100}$/, usernameHint: "Your Spotify user id (the part after /user/)", usernamePlaceholder: "your_user_id", urlPlaceholder: "https://open.spotify.com/user/your_user_id", logo: L("spotify"),
    rules: { status: "unverified", source: ["https://developer.spotify.com/documentation/web-api/concepts/spotify-uris-ids"], note: "Spotify documents a user id only as 'the unique string identifying the user' (example: wizzler) and does not document the open.spotify.com/user/<id> link or any character/length rule, so the pattern is a permissive assumption." } },
  { slug: "facebook", name: "Facebook", aliases: ["fb"], hosts: ["facebook.com", "fb.com"], paths: [/^\/([A-Za-z0-9.]{1,50})$/],
    username: /^[A-Za-z0-9.]{1,50}$/, usernameHint: "The part after facebook.com/ (letters, numbers or dots)", usernamePlaceholder: "your.username", urlPlaceholder: "https://www.facebook.com/your.username", logo: L("facebook"),
    rules: UNVERIFIED("Facebook's help pages disallow automated reading. profile.php?id=<digits> links on facebook.com are accepted (Phase 06): the database keeps the id as the identity \"profile.php?id=<digits>\". A username and the numeric id of the SAME account are different identities for duplicate detection (known limit).") },
  { slug: "snapchat", name: "Snapchat", aliases: ["snap"], hosts: ["snapchat.com"], paths: [/^\/add\/([A-Za-z](?:[A-Za-z0-9._-]{1,13}[A-Za-z0-9]))$/],
    username: /^[A-Za-z](?:[A-Za-z0-9._-]{1,13}[A-Za-z0-9])$/, usernameHint: "3-15 characters, starts with a letter, ends with a letter or number; letters, numbers, - _ or .", usernamePlaceholder: "your_username", urlPlaceholder: "https://www.snapchat.com/add/your_username", logo: L("snapchat"),
    rules: { status: "verified", source: ["https://help.snapchat.com/hc/en-us/articles/7012349845140-How-do-I-change-my-Snapchat-username"], note: "3-15 characters; Latin letters, numbers and - _ . ; must start with a letter and end with a letter or number. The /add/<username> link format is the commonly shared one and is not covered by that article." } },
  { slug: "pinterest", name: "Pinterest", aliases: [], hosts: ["pinterest.com"], paths: [/^\/((?![0-9]+$)[A-Za-z0-9_]{3,30})$/],
    username: /^(?![0-9]+$)[A-Za-z0-9_]{3,30}$/, usernameHint: "3-30 letters, numbers or underscores (not only numbers)", usernamePlaceholder: "your_username", urlPlaceholder: "https://www.pinterest.com/your_username", logo: L("pinterest"),
    rules: { status: "verified", source: ["https://help.pinterest.com/en/article/edit-your-profile"], note: "3-30 characters; letters, numbers and underscores; no spaces or punctuation; not made up of just numbers." } },
  { slug: "likee", name: "Likee", aliases: [], hosts: ["likee.video", "likee.com"], paths: [/^\/(@[A-Za-z0-9._]{1,30})$/],
    username: /^[A-Za-z0-9._]{1,30}$/, usernameHint: "Letters, numbers, dots or underscores", usernamePlaceholder: "your_username", urlPlaceholder: "https://likee.video/@your_username", logo: L("likee"),
    rules: UNVERIFIED("No official Likee documentation could be found. Pattern /@<name> on likee.video / likee.com is an assumption.") },
  { slug: "vk", name: "VK", aliases: ["vkontakte"], hosts: ["vk.com", "vk.ru"], paths: [/^\/([A-Za-z0-9_.]{1,64})$/],
    username: /^[A-Za-z0-9_.]{1,64}$/, usernameHint: "Your page address: the part after vk.com/ (for example your short name or id123456)", usernamePlaceholder: "your_page", urlPlaceholder: "https://vk.com/your_page", logo: L("vk"),
    rules: UNVERIFIED("VK's help centre could not be read here. Accepts short names and id<number> pages.") },
  { slug: "bluesky", name: "Bluesky", aliases: ["bsky"], hosts: ["bsky.app"], paths: [/^\/profile\/((?=.{3,253}$)(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z0-9-]{1,63})$/, /^\/profile\/(did:plc:[a-z2-7]{24})$/],
    // AT Protocol handle syntax: DNS-like, >= 2 labels of 1-63 chars (letters, digits, hyphen; not starting/ending with a hyphen),
    // total <= 253, last label must not start with a digit.
    username: new RegExp(`${BSKY_HANDLE.source}|${BSKY_DID.source}`), identityCheck: (id) => BSKY_HANDLE.test(id) || BSKY_DID.test(id), usernameHint: "Your full handle, for example name.bsky.social", usernamePlaceholder: "name.bsky.social", urlPlaceholder: "https://bsky.app/profile/name.bsky.social", logo: L("bluesky"),
    rules: { status: "verified", source: ["https://atproto.com/specs/handle"], note: "Handle syntax per the AT Protocol specification. did:plc: identifiers (Phase 06) are accepted in links and as the username; the bsky.app/profile/<handle> link format is the common one and is not defined by that specification." } },
  { slug: "max", name: "MAX", aliases: [], hosts: ["max.ru"], paths: [/^\/([A-Za-z0-9._-]{1,64})$/],
    username: /^[A-Za-z0-9._-]{1,64}$/, usernameHint: "Your MAX username or the part after max.ru/", usernamePlaceholder: "your_username", urlPlaceholder: "https://max.ru/your_username", logo: L("max"),
    rules: UNVERIFIED("No official MAX documentation on usernames or public profile links could be read here. Everything about this rule is an assumption; keep manual verification.") },
] as const;

export const NETWORK_COUNT = NETWORKS.length;

const bySlug = new Map(NETWORKS.map((n) => [n.slug, n] as const));

/** Look up a network by slug. Unknown / non-string input returns undefined (never throws). */
export function getNetwork(slug: unknown): NetworkDef | undefined {
  return typeof slug === "string" ? bySlug.get(slug) : undefined;
}

export const supportsProfileUrl = (n: NetworkDef): boolean => n.hosts.length > 0;

const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Case-insensitive search by network name (also slug and aliases). Order of the catalog is preserved.
 * A word that STARTS with the query matches ("x" finds X but not MAX); queries of 2+ characters also match
 * anywhere inside the name ("tube" finds YouTube). An empty query returns everything.
 */
export function searchNetworks<T extends { network: Pick<NetworkDef, "name" | "slug" | "aliases"> }>(items: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter(({ network: n }) => {
    const hay = [n.name, n.slug, ...n.aliases];
    if (hay.some((h) => tokens(h).some((t) => t.startsWith(q)) || h.toLowerCase() === q)) return true;
    return q.length >= 2 && hay.some((h) => h.toLowerCase().includes(q));
  });
}
