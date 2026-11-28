// Approved Phase 06 pricing. Pure module, integer arithmetic only (BigInt, 1e-8 USD units, see dashboard/core/money.ts).
// Prices are per 1,000 units: advertiser price = worker pool + AL Task revenue, always.
// The database (public.services, seeded by supabase/seed/phase06_required_services_seed.sql, then owned by Admin) is the
// runtime source of truth; this table exists to (a) validate the seed, (b) explain the cost breakdown, (c) test the maths.
import { SCALE } from "../../dashboard/core/money.ts";

const FACTOR = 10n ** BigInt(SCALE);
export const MAX_CAMPAIGN_UNITS = 10_000;
export const PRO_ACCOUNTS_PER_PACK = 100;

export type PriceRow = { key: string; label: string; advertiser: number; worker: number; al: number };

/** USD per 1,000 units. Whole dollars only (the approved table has no cents). */
export const APPROVED_PRICES: readonly PriceRow[] = [
  { key: "like", label: "Like", advertiser: 4, worker: 2, al: 2 },
  { key: "comment", label: "Comment", advertiser: 7, worker: 4, al: 3 },
  { key: "x-reply", label: "X Reply", advertiser: 7, worker: 4, al: 3 },
  { key: "bluesky-reply", label: "Bluesky Reply", advertiser: 7, worker: 4, al: 3 },
  { key: "telegram-join-channel", label: "Telegram Join Channel", advertiser: 7, worker: 4, al: 3 },
  { key: "vk-add-friend", label: "VK Add Friend", advertiser: 7, worker: 4, al: 3 },
  { key: "share", label: "Share only", advertiser: 13, worker: 6, al: 7 },
  { key: "x-retweet", label: "X/Twitter Retweet", advertiser: 13, worker: 8, al: 5 },
  { key: "github-star", label: "GitHub Star", advertiser: 4, worker: 2, al: 2 },
  { key: "github-fork", label: "GitHub Fork", advertiser: 4, worker: 2, al: 2 },
  { key: "start-bot", label: "Start Bot (all networks)", advertiser: 5, worker: 3, al: 2 },
  // Pro Campaign (account reports): $5 per 100 accounts = $50 per 1,000 equivalents.
  { key: "pro-account-report", label: "Pro account report (per 100: $5 / $2 / $3)", advertiser: 50, worker: 20, al: 30 },
];

export type Breakdown = {
  quantity: number;
  /** What the advertiser pays in total (charged from the wallet at launch). */
  total: bigint;
  /** Paid out to workers in total (the pool). */
  workerPool: bigint;
  /** AL Task revenue. */
  revenue: bigint;
  /** Reward for one approved task (worker pool / quantity). */
  perTaskReward: bigint;
};

export type CostError = "bad_price" | "bad_quantity" | "too_many" | "not_whole_pack";

const isInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);

/** Units of one per-1,000 price given in 1e-8 units. Exact integer division is required (no rounding anywhere). */
function share(priceUnits: bigint, quantity: number): bigint | null {
  const raw = priceUnits * BigInt(quantity);
  return raw % 1000n === 0n ? raw / 1000n : null;
}

/**
 * Cost of `quantity` units at the given per-1,000 prices (1e-8 USD units). Never rounds: if the exact amount is not an integer
 * number of 1e-8 units the call fails (impossible for the approved prices, since 1e8 is divisible by 1,000).
 * Invariant: total = workerPool + revenue.
 */
export function computeCost(
  prices: { advertiser: bigint; worker: bigint; al: bigint },
  quantity: number,
  opts: { max?: number; pack?: number } = {},
): { ok: true; value: Breakdown } | { ok: false; error: CostError } {
  const max = opts.max ?? MAX_CAMPAIGN_UNITS;
  if (!isInt(quantity) || quantity < 1) return { ok: false, error: "bad_quantity" };
  if (quantity > max) return { ok: false, error: "too_many" };
  if (opts.pack && quantity % opts.pack !== 0) return { ok: false, error: "not_whole_pack" };
  if (prices.advertiser < 0n || prices.worker < 0n || prices.al < 0n || prices.advertiser !== prices.worker + prices.al) return { ok: false, error: "bad_price" };
  const total = share(prices.advertiser, quantity);
  const workerPool = share(prices.worker, quantity);
  const revenue = share(prices.al, quantity);
  if (total === null || workerPool === null || revenue === null) return { ok: false, error: "bad_price" };
  const q = BigInt(quantity);
  return { ok: true, value: { quantity, total, workerPool, revenue, perTaskReward: workerPool / q } };
}

/** Whole-dollar helper for the approved table. */
export const dollarsToUnits = (d: number): bigint => BigInt(d) * FACTOR;

export function approvedRowUnits(row: PriceRow) {
  return { advertiser: dollarsToUnits(row.advertiser), worker: dollarsToUnits(row.worker), al: dollarsToUnits(row.al) };
}

/** Pro campaign: price per pack of 100 accounts. */
export function computeProCost(quantity: number) {
  const row = APPROVED_PRICES.find((r) => r.key === "pro-account-report")!;
  return computeCost(approvedRowUnits(row), quantity, { max: MAX_CAMPAIGN_UNITS, pack: PRO_ACCOUNTS_PER_PACK });
}

export const ERROR_TEXT: Record<CostError, string> = {
  bad_price: "This service has no valid price. Please choose another service.",
  bad_quantity: "Enter a whole number of at least 1.",
  too_many: `A campaign can have at most ${MAX_CAMPAIGN_UNITS.toLocaleString("en-US")} units.`,
  not_whole_pack: `Pro campaigns are sold in packs of ${PRO_ACCOUNTS_PER_PACK} accounts.`,
};
