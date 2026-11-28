// Advertiser campaign model: network-first catalogue, cost breakdown, URL rules, statuses. Pure module.
import { NETWORKS, type NetworkDef } from "../../networks/core/catalog.ts";
import { toUnits } from "../../dashboard/core/money.ts";
import { computeCost, ERROR_TEXT, MAX_CAMPAIGN_UNITS, type Breakdown, type CostError } from "../../pricing/core/pricing.ts";

export type ServiceRow = {
  id: string; network_id: string; service_name: string; service_slug: string; service_category: string;
  advertiser_price_per_1000: unknown; worker_reward_per_1000: unknown; platform_commission_per_1000: unknown; is_enabled: boolean;
};
export type NetworkRow = { id: string; slug: string; name: string; is_enabled: boolean };

export type NetworkCard = {
  slug: string; name: string; networkId: string | null; services: ServiceRow[];
  serviceCount: number;
  /** "View N Services" when there is at least one service, otherwise null (the card shows "No services yet"). */
  viewLabel: string | null;
};

export const viewLabel = (n: number): string | null => (n > 0 ? `View ${n} Services` : null);

/** The approved network order comes from the catalogue, not from the database order. Disabled networks and disabled services are hidden. */
export function buildNetworkCards(networks: readonly NetworkRow[], services: readonly ServiceRow[], query = ""): NetworkCard[] {
  const q = query.normalize("NFKC").toLowerCase().trim();
  const bySlug = new Map(networks.map((n) => [n.slug, n]));
  const cards: NetworkCard[] = [];
  for (const def of NETWORKS) {
    const row = bySlug.get(def.slug);
    if (!row || !row.is_enabled) continue;
    if (q && !matches(def, q)) continue;
    const list = services.filter((s) => s.network_id === row.id && s.is_enabled).sort((a, b) => a.service_name.localeCompare(b.service_name));
    cards.push({ slug: def.slug, name: def.name, networkId: row.id, services: list, serviceCount: list.length, viewLabel: viewLabel(list.length) });
  }
  return cards;
}
const matches = (d: NetworkDef, q: string) => d.name.toLowerCase().includes(q) || d.slug.includes(q) || d.aliases.some((a) => a.toLowerCase().includes(q));

export type Quote = { breakdown: Breakdown; advertiserPerThousand: bigint };
export function quoteFor(service: ServiceRow, quantity: number): { ok: true; value: Quote } | { ok: false; error: CostError; message: string } {
  const advertiser = toUnits(service.advertiser_price_per_1000), worker = toUnits(service.worker_reward_per_1000), al = toUnits(service.platform_commission_per_1000);
  if (advertiser === null || worker === null || al === null) return { ok: false, error: "bad_price", message: ERROR_TEXT.bad_price };
  const r = computeCost({ advertiser, worker, al }, quantity);
  return r.ok ? { ok: true, value: { breakdown: r.value, advertiserPerThousand: advertiser } } : { ok: false, error: r.error, message: ERROR_TEXT[r.error] };
}

export function parseQuantity(raw: unknown): number | null {
  const s = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
  if (!/^[0-9]{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_CAMPAIGN_UNITS ? n : null;
}

// Hosts a TARGET link may use per network: the profile hosts of the catalogue plus the documented short-link hosts.
const EXTRA_HOSTS: Record<string, readonly string[]> = {
  youtube: ["youtu.be"], "x-twitter": ["x.com", "twitter.com"], facebook: ["fb.watch", "fb.com"], pinterest: ["pin.it"], reddit: ["redd.it"],
  discord: ["discord.com", "discord.gg"], spotify: ["spotify.link"], tiktok: ["vm.tiktok.com"], telegram: ["t.me", "telegram.me"], snapchat: ["snap.com"], linkedin: ["lnkd.in"],
};
export function targetHosts(slug: string): string[] {
  const def = NETWORKS.find((n) => n.slug === slug);
  return [...new Set([...(def?.hosts ?? []), ...(EXTRA_HOSTS[slug] ?? [])])];
}
/** https only, no credentials/port, host must belong to the chosen network (look-alike hosts such as instagram.com.evil.test are refused). */
export function validateTargetUrl(raw: unknown, slug: string): { ok: true; url: string } | { ok: false; error: string } {
  const v = typeof raw === "string" ? raw.trim() : "";
  if (!v) return { ok: false, error: "Enter the link people should open." };
  if (v.length > 2048 || /[\u0000-\u001f\u007f\s]/.test(v)) return { ok: false, error: "The link must not contain spaces or control characters." };
  let u: URL;
  try { u = new URL(v); } catch { return { ok: false, error: "This does not look like a valid web address." }; }
  if (u.protocol !== "https:") return { ok: false, error: "The link must start with https://" };
  if (u.username || u.password || u.port) return { ok: false, error: "The link must not contain a user name, password or port." };
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const hosts = targetHosts(slug);
  if (!hosts.length || !hosts.some((h) => host === h || host.endsWith("." + h))) {
    return { ok: false, error: `This link does not belong to this network. Use a link on ${hosts.slice(0, 3).join(", ")}.` };
  }
  return { ok: true, url: v };
}

export const CAMPAIGN_STATUS_LABEL: Record<string, string> = {
  active: "Active", completed: "Completed", cancelled: "Cancelled", removed_multiple_reports: "Removed (reports)",
};
export const campaignStatusLabel = (s: string) => CAMPAIGN_STATUS_LABEL[s] ?? "Unknown";

export const PRO_CATEGORIES = [
  { value: "instagram", label: "Instagram" }, { value: "tiktok", label: "TikTok" }, { value: "facebook", label: "Facebook" },
  { value: "telegram", label: "Telegram" }, { value: "threads", label: "Threads" }, { value: "android_app_download", label: "Android App Download" },
] as const;
export const isProCategory = (v: unknown): v is (typeof PRO_CATEGORIES)[number]["value"] => PRO_CATEGORIES.some((c) => c.value === v);
