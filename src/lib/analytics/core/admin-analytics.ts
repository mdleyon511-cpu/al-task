import { toUnits } from "../../dashboard/core/money.ts";
import { parseAnalyticsDateRange } from "./date-range.ts";

export type AdminAnalyticsGranularity = "day" | "week" | "month";
export type AdminAnalyticsQuery = { from: string; to: string; granularity: AdminAnalyticsGranularity };
export type AdminAnalyticsQueryResult =
  | { ok: true; value: AdminAnalyticsQuery }
  | { ok: false; message: string };

export type AdminAnalyticsSummary = {
  registeredUsers: number; activeUsers: number; restrictedUsers: number; suspendedUsers: number;
  workersCurrent: number; advertisersCurrent: number;
  newUsers: number; newWorkers: number; newAdvertisers: number;
  campaignsLaunched: number; activeCampaigns: number; completedCampaigns: number;
  cancelledCampaigns: number; removedCampaigns: number; campaignCapacity: number;
  campaignBudgetUnits: bigint; workerRewardAllocationUnits: bigint; platformCommissionAllocationUnits: bigint;
  campaignCohortSubmitted: number; campaignCohortApprovedCurrent: number;
  campaignCohortRejectedCurrent: number; campaignCohortAwaitingCurrent: number;
  tasksSubmitted: number; awaitingReviewCurrent: number; approvedReviews: number; rejectedReviews: number;
  depositsCreditedUnits: bigint; campaignChargesUnits: bigint; workerRewardsCreditedUnits: bigint;
  withdrawalPayoutsUnits: bigint;
  supportCreated: number; supportResolved: number; supportOpenCurrent: number;
};

export type AdminAnalyticsBucket = {
  bucketStart: string;
  registeredUsers: number; newWorkers: number; newAdvertisers: number; campaignsLaunched: number;
  campaignCohortSubmitted: number; campaignCohortApprovedCurrent: number;
  campaignCohortRejectedCurrent: number; campaignCohortAwaitingCurrent: number;
  tasksSubmitted: number; approvedReviews: number; rejectedReviews: number;
  depositsCreditedUnits: bigint; campaignChargesUnits: bigint;
  workerRewardsCreditedUnits: bigint; withdrawalPayoutsUnits: bigint;
  campaignBudgetUnits: bigint; workerRewardAllocationUnits: bigint; platformCommissionAllocationUnits: bigint;
  supportCreated: number; supportResolved: number;
};

export type AdminAnalyticsNetwork = {
  networkName: string; campaignCount: number; campaignCapacity: number; tasksSubmitted: number;
  approvedCurrent: number; rejectedCurrent: number; awaitingReviewCurrent: number;
  campaignBudgetUnits: bigint; workerRewardAllocationUnits: bigint; platformCommissionAllocationUnits: bigint;
};

export type AdminAnalytics = {
  from: string; to: string; granularity: AdminAnalyticsGranularity;
  summary: AdminAnalyticsSummary; trend: AdminAnalyticsBucket[]; networkBreakdown: AdminAnalyticsNetwork[];
};

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;

function asRecord(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
}
function count(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
function money(value: unknown): bigint | null {
  const parsed = toUnits(value);
  return parsed !== null && parsed >= 0n ? parsed : null;
}
function dateOnly(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return parseAnalyticsDateRange(value, value).ok ? value : null;
}
function expectedBuckets(from: string, to: string, granularity: AdminAnalyticsGranularity): string[] {
  const start = new Date(from + "T00:00:00.000Z");
  const end = new Date(to + "T00:00:00.000Z");
  if (granularity === "week") start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  if (granularity === "month") start.setUTCDate(1);
  const result: string[] = [];
  while (start <= end && result.length <= MAX_RANGE_DAYS) {
    result.push(start.toISOString().slice(0, 10));
    if (granularity === "day") start.setUTCDate(start.getUTCDate() + 1);
    else if (granularity === "week") start.setUTCDate(start.getUTCDate() + 7);
    else start.setUTCMonth(start.getUTCMonth() + 1);
  }
  return result;
}
function addCount(total: bigint, value: number): bigint { return total + BigInt(value); }

/** Validate the inclusive UTC reporting range and grouping before making the database call. */
export function parseAdminAnalyticsQuery(
  from: unknown, to: unknown, granularity: unknown,
): AdminAnalyticsQueryResult {
  const range = parseAnalyticsDateRange(from, to);
  if (!range.ok) return { ok: false, message: "Choose valid start and end dates. The end date must not be before the start date." };
  const days = (Date.parse(range.value.endExclusive) - Date.parse(range.value.startInclusive)) / DAY_MS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_RANGE_DAYS) {
    return { ok: false, message: "Choose a date range of up to 366 calendar days." };
  }
  if (granularity !== "day" && granularity !== "week" && granularity !== "month") {
    return { ok: false, message: "Choose daily, weekly, or monthly grouping." };
  }
  return { ok: true, value: { from: range.value.from, to: range.value.to, granularity } };
}

/** Strictly validates the aggregate-only RPC response and reconciles every trend/network subtotal. */
export function toAdminAnalytics(value: unknown): AdminAnalytics | null {
  const row = asRecord(value);
  if (!row) return null;
  const query = parseAdminAnalyticsQuery(row.from, row.to, row.granularity);
  if (!query.ok) return null;
  const s = asRecord(row.summary);
  if (!s) return null;

  const numericKeys = [
    "registered_users", "active_users", "restricted_users", "suspended_users",
    "workers_current", "advertisers_current", "new_users", "new_workers", "new_advertisers",
    "campaigns_launched", "active_campaigns", "completed_campaigns", "cancelled_campaigns",
    "removed_campaigns", "campaign_capacity", "campaign_cohort_submitted",
    "campaign_cohort_approved_current", "campaign_cohort_rejected_current",
    "campaign_cohort_awaiting_current", "tasks_submitted", "awaiting_review_current",
    "approved_reviews", "rejected_reviews", "support_created", "support_resolved", "support_open_current",
  ] as const;
  const values = Object.fromEntries(numericKeys.map((key) => [key, count(s[key])])) as Record<typeof numericKeys[number], number | null>;
  if (numericKeys.some((key) => values[key] === null)) return null;
  const campaignBudgetUnits = money(s.campaign_budget);
  const workerRewardAllocationUnits = money(s.worker_reward_allocation);
  const platformCommissionAllocationUnits = money(s.platform_commission_allocation);
  const depositsCreditedUnits = money(s.deposits_credited);
  const campaignChargesUnits = money(s.campaign_charges);
  const workerRewardsCreditedUnits = money(s.worker_rewards_credited);
  const withdrawalPayoutsUnits = money(s.withdrawal_payouts);
  if ([campaignBudgetUnits, workerRewardAllocationUnits, platformCommissionAllocationUnits,
    depositsCreditedUnits, campaignChargesUnits, workerRewardsCreditedUnits, withdrawalPayoutsUnits].some((v) => v === null)) return null;

  const n = values as Record<typeof numericKeys[number], number>;
  if (n.active_users + n.restricted_users + n.suspended_users !== n.registered_users) return null;
  if (n.active_campaigns + n.completed_campaigns + n.cancelled_campaigns + n.removed_campaigns !== n.campaigns_launched) return null;
  if (n.campaign_cohort_approved_current + n.campaign_cohort_rejected_current + n.campaign_cohort_awaiting_current !== n.campaign_cohort_submitted) return null;
  if (n.awaiting_review_current > n.tasks_submitted) return null;

  if (!Array.isArray(row.trend)) return null;
  const expected = expectedBuckets(query.value.from, query.value.to, query.value.granularity);
  if (row.trend.length !== expected.length || row.trend.length > MAX_RANGE_DAYS) return null;

  const trend: AdminAnalyticsBucket[] = [];
  const sums = {
    registeredUsers: 0n, newWorkers: 0n, newAdvertisers: 0n, campaignsLaunched: 0n,
    campaignCohortSubmitted: 0n, campaignCohortApprovedCurrent: 0n,
    campaignCohortRejectedCurrent: 0n, campaignCohortAwaitingCurrent: 0n,
    tasksSubmitted: 0n, approvedReviews: 0n, rejectedReviews: 0n,
    depositsCreditedUnits: 0n, campaignChargesUnits: 0n, workerRewardsCreditedUnits: 0n,
    withdrawalPayoutsUnits: 0n, campaignBudgetUnits: 0n,
    workerRewardAllocationUnits: 0n, platformCommissionAllocationUnits: 0n,
    supportCreated: 0n, supportResolved: 0n,
  };

  for (let i = 0; i < row.trend.length; i++) {
    const item = asRecord(row.trend[i]);
    if (!item || dateOnly(item.bucket_start) !== expected[i]) return null;
    const countKeys = [
      "registered_users", "new_workers", "new_advertisers", "campaigns_launched",
      "campaign_cohort_submitted", "campaign_cohort_approved_current",
      "campaign_cohort_rejected_current", "campaign_cohort_awaiting_current",
      "tasks_submitted", "approved_reviews", "rejected_reviews", "support_created", "support_resolved",
    ] as const;
    const c = Object.fromEntries(countKeys.map((key) => [key, count(item[key])])) as Record<typeof countKeys[number], number | null>;
    if (countKeys.some((key) => c[key] === null)) return null;
    if (c.campaign_cohort_approved_current! + c.campaign_cohort_rejected_current! + c.campaign_cohort_awaiting_current! !== c.campaign_cohort_submitted) return null;

    const d = {
      depositsCreditedUnits: money(item.deposits_credited),
      campaignChargesUnits: money(item.campaign_charges),
      workerRewardsCreditedUnits: money(item.worker_rewards_credited),
      withdrawalPayoutsUnits: money(item.withdrawal_payouts),
      campaignBudgetUnits: money(item.campaign_budget),
      workerRewardAllocationUnits: money(item.worker_reward_allocation),
      platformCommissionAllocationUnits: money(item.platform_commission_allocation),
    };
    if (Object.values(d).some((v) => v === null)) return null;

    const bucket: AdminAnalyticsBucket = {
      bucketStart: expected[i],
      registeredUsers: c.registered_users!, newWorkers: c.new_workers!, newAdvertisers: c.new_advertisers!,
      campaignsLaunched: c.campaigns_launched!, campaignCohortSubmitted: c.campaign_cohort_submitted!,
      campaignCohortApprovedCurrent: c.campaign_cohort_approved_current!,
      campaignCohortRejectedCurrent: c.campaign_cohort_rejected_current!,
      campaignCohortAwaitingCurrent: c.campaign_cohort_awaiting_current!,
      tasksSubmitted: c.tasks_submitted!, approvedReviews: c.approved_reviews!, rejectedReviews: c.rejected_reviews!,
      depositsCreditedUnits: d.depositsCreditedUnits!, campaignChargesUnits: d.campaignChargesUnits!,
      workerRewardsCreditedUnits: d.workerRewardsCreditedUnits!, withdrawalPayoutsUnits: d.withdrawalPayoutsUnits!,
      campaignBudgetUnits: d.campaignBudgetUnits!, workerRewardAllocationUnits: d.workerRewardAllocationUnits!,
      platformCommissionAllocationUnits: d.platformCommissionAllocationUnits!,
      supportCreated: c.support_created!, supportResolved: c.support_resolved!,
    };
    trend.push(bucket);
    for (const key of Object.keys(sums) as (keyof typeof sums)[]) {
      sums[key] += BigInt(bucket[key]);
    }
  }

  const expectedSums: Record<keyof typeof sums, bigint> = {
    registeredUsers: BigInt(n.new_users), newWorkers: BigInt(n.new_workers), newAdvertisers: BigInt(n.new_advertisers),
    campaignsLaunched: BigInt(n.campaigns_launched),
    campaignCohortSubmitted: BigInt(n.campaign_cohort_submitted),
    campaignCohortApprovedCurrent: BigInt(n.campaign_cohort_approved_current),
    campaignCohortRejectedCurrent: BigInt(n.campaign_cohort_rejected_current),
    campaignCohortAwaitingCurrent: BigInt(n.campaign_cohort_awaiting_current),
    tasksSubmitted: BigInt(n.tasks_submitted), approvedReviews: BigInt(n.approved_reviews),
    rejectedReviews: BigInt(n.rejected_reviews), depositsCreditedUnits: depositsCreditedUnits!,
    campaignChargesUnits: campaignChargesUnits!, workerRewardsCreditedUnits: workerRewardsCreditedUnits!,
    withdrawalPayoutsUnits: withdrawalPayoutsUnits!, campaignBudgetUnits: campaignBudgetUnits!,
    workerRewardAllocationUnits: workerRewardAllocationUnits!, platformCommissionAllocationUnits: platformCommissionAllocationUnits!,
    supportCreated: BigInt(n.support_created), supportResolved: BigInt(n.support_resolved),
  };
  for (const key of Object.keys(sums) as (keyof typeof sums)[]) if (sums[key] !== expectedSums[key]) return null;

  if (!Array.isArray(row.network_breakdown) || row.network_breakdown.length > 100) return null;
  const networkBreakdown: AdminAnalyticsNetwork[] = [];
  const seenNetworks = new Set<string>();
  const networkSums = {
    campaignCount: 0n, campaignCapacity: 0n, tasksSubmitted: 0n, approvedCurrent: 0n,
    rejectedCurrent: 0n, awaitingReviewCurrent: 0n, campaignBudgetUnits: 0n,
    workerRewardAllocationUnits: 0n, platformCommissionAllocationUnits: 0n,
  };
  for (const item of row.network_breakdown) {
    const network = asRecord(item);
    if (!network || typeof network.network_name !== "string" || !network.network_name.trim() || seenNetworks.has(network.network_name)) return null;
    const campaignCount = count(network.campaign_count), campaignCapacity = count(network.campaign_capacity);
    const tasksSubmitted = count(network.tasks_submitted), approvedCurrent = count(network.approved_current);
    const rejectedCurrent = count(network.rejected_current), awaitingReviewCurrent = count(network.awaiting_review_current);
    const campaignBudget = money(network.campaign_budget), workerRewardAllocation = money(network.worker_reward_allocation);
    const platformCommissionAllocation = money(network.platform_commission_allocation);
    if ([campaignCount, campaignCapacity, tasksSubmitted, approvedCurrent, rejectedCurrent, awaitingReviewCurrent,
      campaignBudget, workerRewardAllocation, platformCommissionAllocation].some((v) => v === null)) return null;
    if (approvedCurrent! + rejectedCurrent! + awaitingReviewCurrent! !== tasksSubmitted) return null;
    seenNetworks.add(network.network_name);
    const parsed: AdminAnalyticsNetwork = {
      networkName: network.network_name, campaignCount: campaignCount!, campaignCapacity: campaignCapacity!,
      tasksSubmitted: tasksSubmitted!, approvedCurrent: approvedCurrent!, rejectedCurrent: rejectedCurrent!,
      awaitingReviewCurrent: awaitingReviewCurrent!, campaignBudgetUnits: campaignBudget!,
      workerRewardAllocationUnits: workerRewardAllocation!, platformCommissionAllocationUnits: platformCommissionAllocation!,
    };
    networkBreakdown.push(parsed);
    networkSums.campaignCount = addCount(networkSums.campaignCount, parsed.campaignCount);
    networkSums.campaignCapacity = addCount(networkSums.campaignCapacity, parsed.campaignCapacity);
    networkSums.tasksSubmitted = addCount(networkSums.tasksSubmitted, parsed.tasksSubmitted);
    networkSums.approvedCurrent = addCount(networkSums.approvedCurrent, parsed.approvedCurrent);
    networkSums.rejectedCurrent = addCount(networkSums.rejectedCurrent, parsed.rejectedCurrent);
    networkSums.awaitingReviewCurrent = addCount(networkSums.awaitingReviewCurrent, parsed.awaitingReviewCurrent);
    networkSums.campaignBudgetUnits += parsed.campaignBudgetUnits;
    networkSums.workerRewardAllocationUnits += parsed.workerRewardAllocationUnits;
    networkSums.platformCommissionAllocationUnits += parsed.platformCommissionAllocationUnits;
  }
  const expectedNetworkSums = {
    campaignCount: BigInt(n.campaigns_launched), campaignCapacity: BigInt(n.campaign_capacity),
    tasksSubmitted: BigInt(n.campaign_cohort_submitted),
    approvedCurrent: BigInt(n.campaign_cohort_approved_current),
    rejectedCurrent: BigInt(n.campaign_cohort_rejected_current),
    awaitingReviewCurrent: BigInt(n.campaign_cohort_awaiting_current),
    campaignBudgetUnits: campaignBudgetUnits!, workerRewardAllocationUnits: workerRewardAllocationUnits!,
    platformCommissionAllocationUnits: platformCommissionAllocationUnits!,
  };
  for (const key of Object.keys(networkSums) as (keyof typeof networkSums)[]) {
    if (networkSums[key] !== expectedNetworkSums[key]) return null;
  }

  return {
    ...query.value,
    summary: {
      registeredUsers: n.registered_users, activeUsers: n.active_users, restrictedUsers: n.restricted_users,
      suspendedUsers: n.suspended_users, workersCurrent: n.workers_current, advertisersCurrent: n.advertisers_current,
      newUsers: n.new_users, newWorkers: n.new_workers, newAdvertisers: n.new_advertisers,
      campaignsLaunched: n.campaigns_launched, activeCampaigns: n.active_campaigns,
      completedCampaigns: n.completed_campaigns, cancelledCampaigns: n.cancelled_campaigns,
      removedCampaigns: n.removed_campaigns, campaignCapacity: n.campaign_capacity,
      campaignBudgetUnits: campaignBudgetUnits!, workerRewardAllocationUnits: workerRewardAllocationUnits!,
      platformCommissionAllocationUnits: platformCommissionAllocationUnits!,
      campaignCohortSubmitted: n.campaign_cohort_submitted,
      campaignCohortApprovedCurrent: n.campaign_cohort_approved_current,
      campaignCohortRejectedCurrent: n.campaign_cohort_rejected_current,
      campaignCohortAwaitingCurrent: n.campaign_cohort_awaiting_current,
      tasksSubmitted: n.tasks_submitted, awaitingReviewCurrent: n.awaiting_review_current,
      approvedReviews: n.approved_reviews, rejectedReviews: n.rejected_reviews,
      depositsCreditedUnits: depositsCreditedUnits!, campaignChargesUnits: campaignChargesUnits!,
      workerRewardsCreditedUnits: workerRewardsCreditedUnits!, withdrawalPayoutsUnits: withdrawalPayoutsUnits!,
      supportCreated: n.support_created, supportResolved: n.support_resolved, supportOpenCurrent: n.support_open_current,
    },
    trend,
    networkBreakdown,
  };
}
