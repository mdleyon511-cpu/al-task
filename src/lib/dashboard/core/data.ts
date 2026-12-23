// Dashboard data loaders. Framework-independent: they receive a minimal query
// client, so they can be tested with mocks (no network, no Supabase).
//
// Security model
//   * The client is the SIGNED-IN USER's Supabase client (anon key + session cookie),
//     so Row Level Security from Phase 02 applies to every query.
//   * Every query additionally filters by the owner id (defence in depth).
//   * Only the columns the page shows are selected. Nothing here writes data.
//   * Raw database error text is never returned to the UI (it is only reported as a code).
import { resolveModes, type Mode } from "./modes.ts";
import { toUnits } from "./money.ts";
import {
  summariseEarnings,
  summarisePending,
  weekWindowStart,
  type EarningsSummary,
  type PendingSummary,
} from "./stats.ts";

export type QueryResult = { data: unknown; error: { message?: string; code?: string } | null };
export interface QueryBuilder extends PromiseLike<QueryResult> {
  select(columns: string): QueryBuilder;
  eq(column: string, value: string): QueryBuilder;
  in(column: string, values: readonly string[]): QueryBuilder;
  gte(column: string, value: string): QueryBuilder;
  order(column: string, options?: { ascending?: boolean }): QueryBuilder;
  limit(count: number): QueryBuilder;
  maybeSingle(): PromiseLike<QueryResult>;
}
export interface DbClient {
  from(table: string): QueryBuilder;
}

export type Section<T> = { status: "ok"; data: T } | { status: "error"; message: string };

export const EARNINGS_ROW_LIMIT = 5000;
export const PENDING_ROW_LIMIT = 1000;
export const RECENT_LIMIT = 8;
export const PROFILE_FIELDS = [
  "username", "country", "country_code", "city", "gender", "postcode", "primary_device",
  "hobby", "date_of_birth", "occupation", "preferred_language", "avatar_url", "account_status",
] as const;

const failed = <T>(what: string): Section<T> => ({ status: "error", message: `${what} could not be loaded. Please try again.` });

async function guard<T>(what: string, run: () => Promise<Section<T>>): Promise<Section<T>> {
  try {
    return await run();
  } catch {
    return failed<T>(what);
  }
}

// ---------------------------------------------------------------- roles
/** Modes the user may open, read from public.user_roles (RLS: own rows only). */
export function loadModes(db: DbClient, userId: string): Promise<Section<Mode[]>> {
  return guard("Your access", async () => {
    const { data, error } = await db.from("user_roles").select("role").eq("user_id", userId);
    if (error || !Array.isArray(data)) return failed<Mode[]>("Your access");
    return { status: "ok", data: resolveModes(data as { role?: unknown }[]) };
  });
}

// -------------------------------------------------------------- profile
export type ProfileSummary = {
  username: string | null; country: string | null; city: string | null;
  avatarUrl: string | null; accountStatus: string; raw: Record<string, unknown>;
};

export function loadProfile(db: DbClient, userId: string): Promise<Section<ProfileSummary | null>> {
  return guard("Your profile", async () => {
    const { data, error } = await db.from("profiles").select(PROFILE_FIELDS.join(",")).eq("id", userId).maybeSingle();
    if (error) return failed<ProfileSummary | null>("Your profile");
    if (!data || typeof data !== "object") return { status: "ok", data: null };
    const r = data as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return {
      status: "ok",
      data: { username: str(r.username), country: str(r.country), city: str(r.city), avatarUrl: str(r.avatar_url), accountStatus: str(r.account_status) ?? "active", raw: r },
    };
  });
}

// --------------------------------------------------------------- wallet
export type WalletSummary = { available: bigint; reserved: bigint; earned: bigint; withdrawn: bigint };

/** One unified wallet per user (Phase 02). null = no wallet row (empty state). Read-only. */
export function loadWallet(db: DbClient, userId: string): Promise<Section<WalletSummary | null>> {
  return guard("Your wallet", async () => {
    const { data, error } = await db
      .from("wallets")
      .select("available_balance,reserved_balance,total_earned,total_withdrawn")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return failed<WalletSummary | null>("Your wallet");
    if (!data || typeof data !== "object") return { status: "ok", data: null };
    const r = data as Record<string, unknown>;
    const [available, reserved, earned, withdrawn] = [r.available_balance, r.reserved_balance, r.total_earned, r.total_withdrawn].map(toUnits);
    if (available === null || reserved === null || earned === null || withdrawn === null) return failed<WalletSummary | null>("Your wallet");
    return { status: "ok", data: { available, reserved, earned, withdrawn } };
  });
}

// ------------------------------------------------------------- earnings
export type EarningsData = EarningsSummary & { truncated: boolean };

/** Task rewards credited to the user's wallet during the last 7 UTC days. */
export function loadEarnings(db: DbClient, userId: string, now: Date): Promise<Section<EarningsData>> {
  return guard("Your earnings", async () => {
    const { data, error } = await db
      .from("wallet_transactions")
      .select("available_delta,created_at")
      .eq("user_id", userId)
      .eq("transaction_type", "worker_reward_credit")
      .gte("created_at", weekWindowStart(now))
      .order("created_at", { ascending: false })
      .limit(EARNINGS_ROW_LIMIT);
    if (error || !Array.isArray(data)) return failed<EarningsData>("Your earnings");
    return { status: "ok", data: { ...summariseEarnings(data, now), truncated: data.length >= EARNINGS_ROW_LIMIT } };
  });
}

// -------------------------------------------------------------- pending
export type PendingData = PendingSummary & { truncated: boolean };

/** The user's own submissions that are still waiting for review. */
export function loadPending(db: DbClient, userId: string): Promise<Section<PendingData>> {
  return guard("Pending review", async () => {
    const { data, error } = await db
      .from("task_submissions")
      .select("reward_amount")
      .eq("worker_id", userId)
      .in("status", ["in_queue", "pending"])
      .limit(PENDING_ROW_LIMIT);
    if (error || !Array.isArray(data)) return failed<PendingData>("Pending review");
    return { status: "ok", data: { ...summarisePending(data), truncated: data.length >= PENDING_ROW_LIMIT } };
  });
}

// ------------------------------------------------------------ activity
export type ActivityItem = { id: string; type: string; units: bigint; at: string };

/** Latest ledger rows of the user. available_delta is the signed effect on the available balance. */
export function loadRecentActivity(db: DbClient, userId: string): Promise<Section<ActivityItem[]>> {
  return guard("Recent activity", async () => {
    const { data, error } = await db
      .from("wallet_transactions")
      .select("id,transaction_type,available_delta,reserved_delta,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(RECENT_LIMIT);
    if (error || !Array.isArray(data)) return failed<ActivityItem[]>("Recent activity");
    const items: ActivityItem[] = [];
    for (const row of data as Record<string, unknown>[]) {
      const avail = toUnits(row.available_delta);
      const reserved = toUnits(row.reserved_delta);
      if (avail === null || reserved === null || typeof row.id !== "string" || typeof row.created_at !== "string") continue;
      // Payout rows move only the reserved bucket; show the movement that actually happened.
      items.push({ id: row.id, type: String(row.transaction_type ?? ""), units: avail !== 0n ? avail : reserved, at: row.created_at });
    }
    return { status: "ok", data: items };
  });
}

// -------------------------------------------------------- dashboard shell
/** Starts the independent shell reads together without changing their auth/RLS scope. */
export async function loadDashboardChromeData(
  readUnreadCount: () => Promise<number>,
  readProfile: () => Promise<Section<ProfileSummary | null>>,
): Promise<{ unread: number; profile: Section<ProfileSummary | null> }> {
  const [unread, profile] = await Promise.all([readUnreadCount(), readProfile()]);
  return { unread, profile };
}

// ------------------------------------------------------------ bundles
export type WorkerDashboardData = {
  profile: Section<ProfileSummary | null>;
  wallet: Section<WalletSummary | null>;
  earnings: Section<EarningsData>;
  pending: Section<PendingData>;
  recent: Section<ActivityItem[]>;
};

export async function loadWorkerDashboard(db: DbClient, userId: string, now: Date = new Date()): Promise<WorkerDashboardData> {
  const [profile, wallet, earnings, pending, recent] = await Promise.all([
    loadProfile(db, userId), loadWallet(db, userId), loadEarnings(db, userId, now), loadPending(db, userId), loadRecentActivity(db, userId),
  ]);
  return { profile, wallet, earnings, pending, recent };
}

export type AdvertiserOverviewData = { profile: Section<ProfileSummary | null>; wallet: Section<WalletSummary | null> };

export async function loadAdvertiserOverview(db: DbClient, userId: string): Promise<AdvertiserOverviewData> {
  const [profile, wallet] = await Promise.all([loadProfile(db, userId), loadWallet(db, userId)]);
  return { profile, wallet };
}
