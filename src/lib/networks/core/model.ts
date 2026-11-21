// View model of the Add Account page. Pure module: merges the central catalog with the rows the DATABASE
// returned. Every number shown on the page is derived here from real rows (nothing is hard-coded).
import { NETWORKS, NETWORK_COUNT, type NetworkDef } from "./catalog.ts";
import { reservesSlot, workerCanUnlink, type AccountStatus } from "./status.ts";

export type NetworkRow = { id: string; slug: string; name: string; isEnabled: boolean; minPublicPosts: number };
export type AccountRow = {
  id: string; networkId: string; username: string | null; url: string | null; status: AccountStatus;
  verifiedAt: string | null; unlinkedAt: string | null; createdAt: string; updatedAt: string;
};
export type EventRow = { id: string; accountId: string; action: string; previousStatus: AccountStatus | null; newStatus: AccountStatus; createdAt: string };

export type DisabledReason = "slot_reserved" | "network_unavailable";
export type NetworkEntry = {
  network: NetworkDef;
  /** null = the networks table has no (enabled) row for this slug. */
  dbId: string | null;
  minPublicPosts: number | null;
  /** The account that reserves the slot (pending / manual_review / verified), if any. */
  live: AccountRow | null;
  /** The most recent account that does NOT reserve the slot (rejected / unlinked), if any. */
  last: AccountRow | null;
  history: EventRow[];
  canLink: boolean;
  disabledReason: DisabledReason | null;
};
export type Stats = { total: number; linked: number; available: number; pending: number; verified: number };

/** Text shown for a linked account: the username, else the last part of the stored URL. Never throws. */
export function accountIdentifier(a: Pick<AccountRow, "username" | "url">): string {
  if (a.username) return a.username.startsWith("@") ? a.username : `@${a.username}`;
  if (a.url) {
    try { const u = new URL(a.url); return u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, ""); } catch { return a.url; }
  }
  return "—";
}

export function buildEntries(networks: readonly NetworkRow[], accounts: readonly AccountRow[], events: readonly EventRow[] = []): NetworkEntry[] {
  const bySlug = new Map(networks.map((n) => [n.slug, n] as const));
  return NETWORKS.map((def) => {
    const row = bySlug.get(def.slug) ?? null;
    const mine = row ? accounts.filter((a) => a.networkId === row.id) : [];
    const live = mine.find((a) => reservesSlot(a.status)) ?? null;
    const last = mine.filter((a) => !reservesSlot(a.status)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0] ?? null;
    const ids = new Set(mine.map((a) => a.id));
    const history = events.filter((e) => ids.has(e.accountId)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    const available = !!row && row.isEnabled;
    const disabledReason: DisabledReason | null = live ? "slot_reserved" : !available ? "network_unavailable" : null;
    return { network: def, dbId: row?.id ?? null, minPublicPosts: row?.minPublicPosts ?? null, live, last, history, canLink: !disabledReason, disabledReason };
  });
}

/** Linked networks first, the approved catalog order kept inside each group (stable). */
export function orderEntries<T extends { live: unknown }>(entries: readonly T[]): { linked: T[]; unlinked: T[] } {
  return { linked: entries.filter((e) => e.live), unlinked: entries.filter((e) => !e.live) };
}

export function computeStats(entries: readonly NetworkEntry[]): Stats {
  const linked = entries.filter((e) => e.live);
  return {
    total: NETWORK_COUNT,
    linked: linked.length,
    available: entries.filter((e) => e.canLink).length,
    pending: linked.filter((e) => e.live!.status === "pending" || e.live!.status === "manual_review").length,
    verified: linked.filter((e) => e.live!.status === "verified").length,
  };
}

export const entryCanUnlink = (e: NetworkEntry): boolean => !!e.live && workerCanUnlink(e.live.status);

/** Serializable form of an entry for the Server -> Client boundary (no RegExp): the client re-reads the catalog by slug. */
export type EntryDto = Omit<NetworkEntry, "network"> & { slug: string };
export const toDto = (e: NetworkEntry): EntryDto => { const { network, ...rest } = e; return { ...rest, slug: network.slug }; };
export const statsOrNull = (entries: readonly NetworkEntry[], ok: boolean): Stats | null => (ok ? computeStats(entries) : null);
