// Read-only loaders for the Add Account page. Framework independent (minimal client interface) so they run
// against mock clients in tests. Security model, same as the Phase 04 dashboard loaders:
//   * the client is the SIGNED-IN USER's Supabase client: Row Level Security (Phase 02) applies;
//   * every query ALSO filters by the owner id (defence in depth);
//   * only the columns the page shows are selected: never admin notes, reviewer ids, code hashes, actor ids;
//   * raw database error text is never returned to the UI.
import type { DbClient, Section } from "@/lib/dashboard/core/data";
import { isStatus } from "./status.ts";
import type { AccountRow, EventRow, NetworkRow } from "./model.ts";

// Why two queries instead of "newest N rows": the database allows at most ONE live account (pending / manual_review /
// verified) per user and network, so the live set is tiny (max 20) and is ALWAYS loaded completely, no matter how
// much rejected / unlinked history a worker has produced. Only the history (accounts that no longer reserve a slot)
// is bounded, because it can grow without limit. An old verified account can therefore never fall out of the page
// and make a taken slot look free.
export const LIVE_STATUSES = ["pending", "manual_review", "verified"] as const;
export const RELEASED_STATUSES = ["rejected", "unlinked"] as const;
export const LIVE_ROW_LIMIT = 100;        // safety cap only; the database allows <= 20 (one per network)
export const ACCOUNT_HISTORY_LIMIT = 200; // newest released accounts
export const EVENT_RECENT_LIMIT = 300;    // newest history rows overall
export const EVENT_LIVE_LIMIT = 1000;     // all history rows of the live accounts (a few per account)
export const NETWORK_COLUMNS = "id,slug,name,is_enabled,min_public_posts";
export const ACCOUNT_COLUMNS = "id,network_id,account_username,account_url,status,verified_at,unlinked_at,created_at,updated_at";
export const EVENT_COLUMNS = "id,user_network_account_id,action,previous_status,new_status,created_at";

const failed = <T>(what: string): Section<T> => ({ status: "error", message: `${what} could not be loaded. Please try again.` });
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

async function guard<T>(what: string, run: () => Promise<Section<T>>): Promise<Section<T>> {
  try { return await run(); } catch { return failed<T>(what); }
}

export function loadNetworks(db: DbClient): Promise<Section<NetworkRow[]>> {
  return guard("The network list", async () => {
    const { data, error } = await db.from("networks").select(NETWORK_COLUMNS).order("sort_order", { ascending: true });
    if (error || !Array.isArray(data)) return failed<NetworkRow[]>("The network list");
    const rows: NetworkRow[] = [];
    for (const r of data as Record<string, unknown>[]) {
      if (typeof r.id !== "string" || typeof r.slug !== "string") continue;
      rows.push({ id: r.id, slug: r.slug, name: str(r.name) ?? r.slug, isEnabled: r.is_enabled === true, minPublicPosts: typeof r.min_public_posts === "number" ? r.min_public_posts : 3 });
    }
    return { status: "ok", data: rows };
  });
}

const toAccount = (r: Record<string, unknown>): AccountRow | null => {
  if (typeof r.id !== "string" || typeof r.network_id !== "string" || !isStatus(r.status) || typeof r.created_at !== "string") return null;
  return {
    id: r.id, networkId: r.network_id, username: str(r.account_username), url: str(r.account_url), status: r.status,
    verifiedAt: str(r.verified_at), unlinkedAt: str(r.unlinked_at), createdAt: r.created_at, updatedAt: str(r.updated_at) ?? r.created_at,
  };
};
const toEvent = (r: Record<string, unknown>): EventRow | null => {
  if (typeof r.id !== "string" || typeof r.user_network_account_id !== "string" || !isStatus(r.new_status) || typeof r.created_at !== "string") return null;
  return { id: r.id, accountId: r.user_network_account_id, action: String(r.action ?? ""), previousStatus: isStatus(r.previous_status) ? r.previous_status : null, newStatus: r.new_status, createdAt: r.created_at };
};

export function loadMyAccounts(db: DbClient, userId: string): Promise<Section<AccountRow[]>> {
  return guard("Your accounts", async () => {
    const [live, released] = await Promise.all([
      db.from("user_network_accounts").select(ACCOUNT_COLUMNS).eq("user_id", userId).in("status", LIVE_STATUSES)
        .order("created_at", { ascending: false }).limit(LIVE_ROW_LIMIT),
      db.from("user_network_accounts").select(ACCOUNT_COLUMNS).eq("user_id", userId).in("status", RELEASED_STATUSES)
        .order("created_at", { ascending: false }).limit(ACCOUNT_HISTORY_LIMIT),
    ]);
    if (live.error || !Array.isArray(live.data) || released.error || !Array.isArray(released.data)) return failed<AccountRow[]>("Your accounts");
    const byId = new Map<string, AccountRow>();
    for (const r of [...(live.data as Record<string, unknown>[]), ...(released.data as Record<string, unknown>[])]) {
      const a = toAccount(r);
      if (a) byId.set(a.id, a);
    }
    return { status: "ok", data: [...byId.values()] };
  });
}

/** `liveAccountIds`: the history of every live account is always included, even when it is older than the recent window. */
export function loadMyEvents(db: DbClient, userId: string, liveAccountIds: readonly string[] = []): Promise<Section<EventRow[]>> {
  return guard("Your account history", async () => {
    const recent = db.from("network_account_events").select(EVENT_COLUMNS).eq("user_id", userId)
      .order("created_at", { ascending: false }).limit(EVENT_RECENT_LIMIT);
    const ofLive = liveAccountIds.length === 0 ? null
      : db.from("network_account_events").select(EVENT_COLUMNS).eq("user_id", userId).in("user_network_account_id", liveAccountIds)
        .order("created_at", { ascending: false }).limit(EVENT_LIVE_LIMIT);
    const [a, b] = await Promise.all([recent, ofLive ?? Promise.resolve({ data: [], error: null })]);
    if (a.error || !Array.isArray(a.data) || b.error || !Array.isArray(b.data)) return failed<EventRow[]>("Your account history");
    const byId = new Map<string, EventRow>();
    for (const r of [...(a.data as Record<string, unknown>[]), ...(b.data as Record<string, unknown>[])]) {
      const e = toEvent(r);
      if (e) byId.set(e.id, e);
    }
    return { status: "ok", data: [...byId.values()] };
  });
}

export type NetworkAccountsData = { networks: Section<NetworkRow[]>; accounts: Section<AccountRow[]>; events: Section<EventRow[]> };

export async function loadNetworkAccounts(db: DbClient, userId: string): Promise<NetworkAccountsData> {
  const [networks, accounts] = await Promise.all([loadNetworks(db), loadMyAccounts(db, userId)]);
  const liveIds = accounts.status === "ok" ? accounts.data.filter((a) => (LIVE_STATUSES as readonly string[]).includes(a.status)).map((a) => a.id) : [];
  const events = await loadMyEvents(db, userId, liveIds);
  return { networks, accounts, events };
}
