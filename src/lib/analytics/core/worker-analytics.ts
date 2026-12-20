import { toUnits } from "../../dashboard/core/money.ts";
import { parseAnalyticsDateRange } from "./date-range.ts";

export type WorkerAnalyticsGranularity = "day" | "week" | "month";

export type WorkerAnalyticsQuery = {
  from: string;
  to: string;
  granularity: WorkerAnalyticsGranularity;
};

export type WorkerAnalyticsQueryResult =
  | { ok: true; value: WorkerAnalyticsQuery }
  | { ok: false; message: string };

export type WorkerAnalyticsSummary = {
  submitted: number;
  approved: number;
  rejected: number;
  awaitingReview: number;
  approvalRatePercent: number | null;
  earnedUnits: bigint;
  rewardTransactions: number;
};

export type WorkerAnalyticsBucket = {
  bucketStart: string;
  submitted: number;
  awaitingReview: number;
  approved: number;
  rejected: number;
  earnedUnits: bigint;
};

export type WorkerRewardHistoryItem = {
  id: string;
  createdAt: string;
  amountUnits: bigint;
  description: string | null;
};

export type WorkerAnalytics = {
  from: string;
  to: string;
  granularity: WorkerAnalyticsGranularity;
  summary: WorkerAnalyticsSummary;
  trend: WorkerAnalyticsBucket[];
  earningsHistory: WorkerRewardHistoryItem[];
};

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;

function asRecord(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Row
    : null;
}

function count(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function percent(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : null;
}

function money(value: unknown): bigint | null {
  const parsed = toUnits(value);
  return parsed !== null && parsed >= 0n ? parsed : null;
}

function nonEmptyText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const range = parseAnalyticsDateRange(value, value);
  return range.ok ? value : null;
}

function timestamp(value: unknown): string | null {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return value;
}

function expectedApprovalRate(approved: number, rejected: number): number | null {
  const reviewed = BigInt(approved) + BigInt(rejected);
  if (reviewed === 0n) return null;
  const roundedHundredths =
    (BigInt(approved) * 10_000n + reviewed / 2n) / reviewed;
  return Number(roundedHundredths) / 100;
}

/** Validate a requested date range, the 366-day cap, and chart granularity. */
export function parseWorkerAnalyticsQuery(
  from: unknown,
  to: unknown,
  granularity: unknown,
): WorkerAnalyticsQueryResult {
  const range = parseAnalyticsDateRange(from, to);
  if (!range.ok) {
    return { ok: false, message: "Choose valid start and end dates. The end date must not be before the start date." };
  }

  const days = (Date.parse(range.value.endExclusive) - Date.parse(range.value.startInclusive)) / DAY_MS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_RANGE_DAYS) {
    return { ok: false, message: "Choose a date range of up to 366 days." };
  }

  if (granularity !== "day" && granularity !== "week" && granularity !== "month") {
    return { ok: false, message: "Choose daily, weekly, or monthly grouping." };
  }

  return {
    ok: true,
    value: { from: range.value.from, to: range.value.to, granularity },
  };
}

/** Returns null when the RPC response is malformed or its aggregates disagree. */
export function toWorkerAnalytics(value: unknown): WorkerAnalytics | null {
  const row = asRecord(value);
  if (!row) return null;

  const query = parseWorkerAnalyticsQuery(row.from, row.to, row.granularity);
  if (!query.ok) return null;

  const summaryRow = asRecord(row.summary);
  if (!summaryRow) return null;

  const submitted = count(summaryRow.submitted);
  const approved = count(summaryRow.approved);
  const rejected = count(summaryRow.rejected);
  const awaitingReview = count(summaryRow.awaiting_review);
  const rateRaw = summaryRow.approval_rate_percent;
  const approvalRatePercent = rateRaw === null ? null : percent(rateRaw);
  if (rateRaw !== null && approvalRatePercent === null) return null;
  const earnedUnits = money(summaryRow.earned_units);
  const rewardTransactions = count(summaryRow.reward_transactions);

  if (
    submitted === null || approved === null || rejected === null ||
    awaitingReview === null || earnedUnits === null ||
    rewardTransactions === null
  ) return null;

  const expectedRate = expectedApprovalRate(approved, rejected);
  if (approvalRatePercent !== expectedRate) return null;

  if (!Array.isArray(row.trend) || row.trend.length < 1 || row.trend.length > MAX_RANGE_DAYS) {
    return null;
  }

  const trend: WorkerAnalyticsBucket[] = [];
  const seenBuckets = new Set<string>();
  let previousBucket = "";
  let submittedSum = 0n;
  let awaitingSum = 0n;
  let approvedSum = 0n;
  let rejectedSum = 0n;
  let earnedSum = 0n;

  for (const item of row.trend) {
    const bucket = asRecord(item);
    if (!bucket) return null;

    const bucketStart = dateOnly(bucket.bucket_start);
    const bucketSubmitted = count(bucket.submitted);
    const bucketAwaiting = count(bucket.awaiting_review);
    const bucketApproved = count(bucket.approved);
    const bucketRejected = count(bucket.rejected);
    const bucketEarned = money(bucket.earned_units);

    if (
      !bucketStart || seenBuckets.has(bucketStart) ||
      (previousBucket !== "" && bucketStart <= previousBucket) ||
      bucketSubmitted === null || bucketAwaiting === null ||
      bucketApproved === null || bucketRejected === null ||
      bucketEarned === null
    ) return null;

    seenBuckets.add(bucketStart);
    previousBucket = bucketStart;
    submittedSum += BigInt(bucketSubmitted);
    awaitingSum += BigInt(bucketAwaiting);
    approvedSum += BigInt(bucketApproved);
    rejectedSum += BigInt(bucketRejected);
    earnedSum += bucketEarned;

    trend.push({
      bucketStart,
      submitted: bucketSubmitted,
      awaitingReview: bucketAwaiting,
      approved: bucketApproved,
      rejected: bucketRejected,
      earnedUnits: bucketEarned,
    });
  }

  // Each trend is built from the same date-bounded source query as its summary.
  if (
    submittedSum !== BigInt(submitted) ||
    awaitingSum !== BigInt(awaitingReview) ||
    approvedSum !== BigInt(approved) ||
    rejectedSum !== BigInt(rejected) ||
    earnedSum !== earnedUnits
  ) return null;

  if (!Array.isArray(row.earnings_history) || row.earnings_history.length > 20) {
    return null;
  }

  const earningsHistory: WorkerRewardHistoryItem[] = [];
  const seenIds = new Set<string>();
  let lastTimestamp = Number.POSITIVE_INFINITY;

  for (const item of row.earnings_history) {
    const history = asRecord(item);
    if (!history) return null;

    const id = nonEmptyText(history.id);
    const createdAt = timestamp(history.created_at);
    const amountUnits = money(history.amount);
    const description =
      history.description === null || history.description === undefined
        ? null
        : typeof history.description === "string"
          ? history.description
          : null;

    if (!id || !createdAt || amountUnits === null || seenIds.has(id)) return null;
    const createdAtMs = Date.parse(createdAt);
    if (createdAtMs > lastTimestamp) return null;
    lastTimestamp = createdAtMs;
    seenIds.add(id);
    earningsHistory.push({ id, createdAt, amountUnits, description });
  }

  return {
    ...query.value,
    summary: {
      submitted,
      approved,
      rejected,
      awaitingReview,
      approvalRatePercent,
      earnedUnits,
      rewardTransactions,
    },
    trend,
    earningsHistory,
  };
}
