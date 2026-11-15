// Worker statistics from ledger/submission rows. Pure module.
// "Days" are UTC days: the database stores UTC timestamps and the profile has no
// time-zone column (Phase 02), so the dashboard says "UTC" explicitly.
import { sumUnits, toUnits } from "./money.ts";

const DAY_MS = 86_400_000;

export type DayBucket = { key: string; label: string; units: bigint };
export type EarningsSummary = { days: DayBucket[]; todayUnits: bigint; weekUnits: bigint; skipped: number };

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function utcDayStart(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
export const dayKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Start (ISO, UTC) of the 7-day window: six days before today's UTC midnight. */
export function weekWindowStart(now: Date): string {
  return new Date(utcDayStart(now) - 6 * DAY_MS).toISOString();
}
export function todayStart(now: Date): string {
  return new Date(utcDayStart(now)).toISOString();
}

/**
 * Bucket worker_reward_credit rows into the last 7 UTC days (oldest first, today last).
 * Rows with an invalid amount/date, a non-positive amount, or outside the window are skipped and counted.
 */
export function summariseEarnings(
  rows: readonly { available_delta?: unknown; created_at?: unknown }[] | null | undefined,
  now: Date,
): EarningsSummary {
  const today = utcDayStart(now);
  const days: DayBucket[] = [];
  for (let i = 6; i >= 0; i--) {
    const start = today - i * DAY_MS;
    days.push({ key: dayKey(start), label: WEEKDAY[new Date(start).getUTCDay()], units: 0n });
  }
  const byKey = new Map(days.map((d) => [d.key, d]));
  let skipped = 0;
  for (const row of rows ?? []) {
    const units = toUnits(row?.available_delta);
    const at = typeof row?.created_at === "string" ? Date.parse(row.created_at) : NaN;
    if (units === null || units <= 0n || Number.isNaN(at)) { skipped++; continue; }
    const bucket = byKey.get(dayKey(utcDayStart(new Date(at))));
    if (!bucket) { skipped++; continue; }
    bucket.units += units;
  }
  const weekUnits = sumUnits(days.map((d) => d.units));
  return { days, todayUnits: days[days.length - 1].units, weekUnits, skipped };
}

export type PendingSummary = { count: number; units: bigint; skipped: number };

/** Submissions waiting for review (in_queue / pending): number and total reward. */
export function summarisePending(rows: readonly { reward_amount?: unknown }[] | null | undefined): PendingSummary {
  let skipped = 0;
  const amounts: bigint[] = [];
  for (const row of rows ?? []) {
    const u = toUnits(row?.reward_amount);
    if (u === null) skipped++;
    else amounts.push(u);
  }
  return { count: amounts.length, units: sumUnits(amounts), skipped };
}

export type ChartBar = { key: string; label: string; units: bigint; percent: number };

/** Bar heights (0–100) relative to the largest day. Non-zero days always get a visible minimum. */
export function chartBars(days: readonly DayBucket[]): ChartBar[] {
  const max = days.reduce((m, d) => (d.units > m ? d.units : m), 0n);
  return days.map((d) => ({
    ...d,
    percent: max === 0n ? 0 : d.units === 0n ? 0 : Math.max(4, Number((d.units * 100n) / max)),
  }));
}

export const TRANSACTION_LABEL: Record<string, string> = {
  deposit_credit: "Funds added",
  campaign_charge: "Campaign charge",
  worker_reward_credit: "Task reward",
  withdrawal_hold: "Withdrawal requested",
  withdrawal_payout: "Withdrawal paid",
  withdrawal_release: "Withdrawal released",
  withdrawal_penalty: "Withdrawal penalty",
  admin_adjustment: "Balance adjustment",
};
export const transactionLabel = (type: unknown): string =>
  (typeof type === "string" && TRANSACTION_LABEL[type]) || "Wallet activity";
