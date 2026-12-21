import { toUnits } from "../../dashboard/core/money.ts";
import { parseAnalyticsDateRange } from "./date-range.ts";

export type AdvertiserAnalyticsGranularity = "day" | "week" | "month";

export type AdvertiserAnalyticsQuery = {
  from: string;
  to: string;
  granularity: AdvertiserAnalyticsGranularity;
};

export type AdvertiserAnalyticsQueryResult =
  | { ok: true; value: AdvertiserAnalyticsQuery }
  | { ok: false; message: string };

export type AdvertiserAnalyticsSummary = {
  campaignCount: number;
  activeCampaigns: number;
  completedCampaigns: number;
  cancelledCampaigns: number;
  removedCampaigns: number;
  totalQuantity: number;
  tasksSubmitted: number;
  approved: number;
  rejected: number;
  awaitingReview: number;
  fulfillmentRatePercent: number | null;
  approvalRatePercent: number | null;
  totalSpendUnits: bigint;
};

export type AdvertiserAnalyticsBucket = {
  bucketStart: string;
  campaignCount: number;
  totalQuantity: number;
  tasksSubmitted: number;
  approved: number;
  rejected: number;
  awaitingReview: number;
  totalSpendUnits: bigint;
};

export type AdvertiserNetworkBreakdown = {
  networkName: string;
  campaignCount: number;
  totalQuantity: number;
  tasksSubmitted: number;
  approved: number;
  rejected: number;
  awaitingReview: number;
  totalSpendUnits: bigint;
  fulfillmentRatePercent: number | null;
};

export type AdvertiserRecentCampaign = {
  id: string;
  campaignCode: string;
  campaignType: "regular" | "pro";
  status: "active" | "completed" | "cancelled" | "removed_multiple_reports";
  networkName: string;
  serviceName: string;
  launchedAt: string;
  quantityTotal: number;
  tasksSubmitted: number;
  approved: number;
  rejected: number;
  awaitingReview: number;
  budgetUnits: bigint;
  fulfillmentRatePercent: number | null;
};

export type AdvertiserAnalytics = {
  from: string;
  to: string;
  granularity: AdvertiserAnalyticsGranularity;
  summary: AdvertiserAnalyticsSummary;
  trend: AdvertiserAnalyticsBucket[];
  networkBreakdown: AdvertiserNetworkBreakdown[];
  recentCampaigns: AdvertiserRecentCampaign[];
};

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;
const CAMPAIGN_STATUSES = new Set([
  "active",
  "completed",
  "cancelled",
  "removed_multiple_reports",
]);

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

function nullablePercent(value: unknown, expected: number | null): number | null | undefined {
  if (expected === null) return value === null ? null : undefined;
  const parsed = percent(value);
  return parsed !== null && parsed === expected ? parsed : undefined;
}

function money(value: unknown): bigint | null {
  const parsed = toUnits(value);
  return parsed !== null && parsed >= 0n ? parsed : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return parseAnalyticsDateRange(value, value).ok ? value : null;
}

function timestamp(value: unknown): string | null {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return value;
}

function roundedPercent(part: number, total: number): number | null {
  if (total === 0) return null;
  const numerator = BigInt(part) * 10_000n;
  const denominator = BigInt(total);
  return Number((numerator + denominator / 2n) / denominator) / 100;
}

function parseRange(
  from: unknown,
  to: unknown,
  granularity: unknown,
): AdvertiserAnalyticsQueryResult {
  const range = parseAnalyticsDateRange(from, to);
  if (!range.ok) {
    return { ok: false, message: "Choose valid start and end dates. The end date must not be before the start date." };
  }

  const days = (Date.parse(range.value.endExclusive) - Date.parse(range.value.startInclusive)) / DAY_MS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_RANGE_DAYS) {
    return { ok: false, message: "Choose a date range of up to 366 calendar days." };
  }

  if (granularity !== "day" && granularity !== "week" && granularity !== "month") {
    return { ok: false, message: "Choose daily, weekly, or monthly grouping." };
  }

  return { ok: true, value: { from: range.value.from, to: range.value.to, granularity } };
}

export function parseAdvertiserAnalyticsQuery(
  from: unknown,
  to: unknown,
  granularity: unknown,
): AdvertiserAnalyticsQueryResult {
  return parseRange(from, to, granularity);
}

/** Strictly validates the private aggregate result before it reaches the advertiser UI. */
export function toAdvertiserAnalytics(value: unknown): AdvertiserAnalytics | null {
  const row = asRecord(value);
  if (!row) return null;

  const query = parseRange(row.from, row.to, row.granularity);
  if (!query.ok) return null;
  const summaryRow = asRecord(row.summary);
  if (!summaryRow) return null;

  const campaignCount = count(summaryRow.campaign_count);
  const activeCampaigns = count(summaryRow.active_campaigns);
  const completedCampaigns = count(summaryRow.completed_campaigns);
  const cancelledCampaigns = count(summaryRow.cancelled_campaigns);
  const removedCampaigns = count(summaryRow.removed_campaigns);
  const totalQuantity = count(summaryRow.total_quantity);
  const tasksSubmitted = count(summaryRow.tasks_submitted);
  const approved = count(summaryRow.approved);
  const rejected = count(summaryRow.rejected);
  const awaitingReview = count(summaryRow.awaiting_review);
  const totalSpendUnits = money(summaryRow.total_spend);

  if (
    campaignCount === null || activeCampaigns === null ||
    completedCampaigns === null || cancelledCampaigns === null ||
    removedCampaigns === null || totalQuantity === null ||
    tasksSubmitted === null || approved === null || rejected === null ||
    awaitingReview === null || totalSpendUnits === null
  ) return null;

  if (
    activeCampaigns + completedCampaigns + cancelledCampaigns + removedCampaigns !== campaignCount ||
    approved + rejected + awaitingReview !== tasksSubmitted
  ) return null;

  const expectedFulfillment = roundedPercent(tasksSubmitted, totalQuantity);
  const fulfillmentRatePercent = nullablePercent(summaryRow.fulfillment_rate_percent, expectedFulfillment);
  const expectedApproval = roundedPercent(approved, approved + rejected);
  const approvalRatePercent = nullablePercent(summaryRow.approval_rate_percent, expectedApproval);
  if (fulfillmentRatePercent === undefined || approvalRatePercent === undefined) return null;

  if (!Array.isArray(row.trend) || row.trend.length < 1 || row.trend.length > MAX_RANGE_DAYS) {
    return null;
  }

  const trend: AdvertiserAnalyticsBucket[] = [];
  const bucketDates = new Set<string>();
  let previousBucket = "";
  let trendCampaigns = 0n;
  let trendQuantity = 0n;
  let trendSubmitted = 0n;
  let trendApproved = 0n;
  let trendRejected = 0n;
  let trendAwaiting = 0n;
  let trendSpend = 0n;

  for (const item of row.trend) {
    const bucket = asRecord(item);
    if (!bucket) return null;

    const bucketStart = dateOnly(bucket.bucket_start);
    const bucketCampaigns = count(bucket.campaign_count);
    const bucketQuantity = count(bucket.total_quantity);
    const bucketSubmitted = count(bucket.tasks_submitted);
    const bucketApproved = count(bucket.approved);
    const bucketRejected = count(bucket.rejected);
    const bucketAwaiting = count(bucket.awaiting_review);
    const bucketSpend = money(bucket.total_spend);

    if (
      !bucketStart || bucketDates.has(bucketStart) ||
      (previousBucket !== "" && bucketStart <= previousBucket) ||
      bucketCampaigns === null || bucketQuantity === null ||
      bucketSubmitted === null || bucketApproved === null ||
      bucketRejected === null || bucketAwaiting === null ||
      bucketSpend === null || bucketApproved + bucketRejected + bucketAwaiting !== bucketSubmitted
    ) return null;

    bucketDates.add(bucketStart);
    previousBucket = bucketStart;
    trendCampaigns += BigInt(bucketCampaigns);
    trendQuantity += BigInt(bucketQuantity);
    trendSubmitted += BigInt(bucketSubmitted);
    trendApproved += BigInt(bucketApproved);
    trendRejected += BigInt(bucketRejected);
    trendAwaiting += BigInt(bucketAwaiting);
    trendSpend += bucketSpend;

    trend.push({
      bucketStart,
      campaignCount: bucketCampaigns,
      totalQuantity: bucketQuantity,
      tasksSubmitted: bucketSubmitted,
      approved: bucketApproved,
      rejected: bucketRejected,
      awaitingReview: bucketAwaiting,
      totalSpendUnits: bucketSpend,
    });
  }

  if (
    trendCampaigns !== BigInt(campaignCount) ||
    trendQuantity !== BigInt(totalQuantity) ||
    trendSubmitted !== BigInt(tasksSubmitted) ||
    trendApproved !== BigInt(approved) ||
    trendRejected !== BigInt(rejected) ||
    trendAwaiting !== BigInt(awaitingReview) ||
    trendSpend !== totalSpendUnits
  ) return null;

  if (!Array.isArray(row.network_breakdown) || row.network_breakdown.length > 100) return null;
  const networkBreakdown: AdvertiserNetworkBreakdown[] = [];
  const networkNames = new Set<string>();
  let networkCampaigns = 0n;
  let networkQuantity = 0n;
  let networkSubmitted = 0n;
  let networkApproved = 0n;
  let networkRejected = 0n;
  let networkAwaiting = 0n;
  let networkSpend = 0n;

  for (const item of row.network_breakdown) {
    const network = asRecord(item);
    if (!network) return null;
    const networkName = text(network.network_name);
    const networkCampaignCount = count(network.campaign_count);
    const networkTotalQuantity = count(network.total_quantity);
    const networkTasksSubmitted = count(network.tasks_submitted);
    const networkApprovedCount = count(network.approved);
    const networkRejectedCount = count(network.rejected);
    const networkAwaitingCount = count(network.awaiting_review);
    const networkTotalSpend = money(network.total_spend);

    if (
      !networkName || networkNames.has(networkName) ||
      networkCampaignCount === null || networkTotalQuantity === null ||
      networkTasksSubmitted === null || networkApprovedCount === null ||
      networkRejectedCount === null || networkAwaitingCount === null ||
      networkTotalSpend === null ||
      networkApprovedCount + networkRejectedCount + networkAwaitingCount !== networkTasksSubmitted
    ) return null;

    const expectedNetworkFulfillment = roundedPercent(networkTasksSubmitted, networkTotalQuantity);
    const networkFulfillmentRate = nullablePercent(
      network.fulfillment_rate_percent,
      expectedNetworkFulfillment,
    );
    if (networkFulfillmentRate === undefined) return null;

    networkNames.add(networkName);
    networkCampaigns += BigInt(networkCampaignCount);
    networkQuantity += BigInt(networkTotalQuantity);
    networkSubmitted += BigInt(networkTasksSubmitted);
    networkApproved += BigInt(networkApprovedCount);
    networkRejected += BigInt(networkRejectedCount);
    networkAwaiting += BigInt(networkAwaitingCount);
    networkSpend += networkTotalSpend;

    networkBreakdown.push({
      networkName,
      campaignCount: networkCampaignCount,
      totalQuantity: networkTotalQuantity,
      tasksSubmitted: networkTasksSubmitted,
      approved: networkApprovedCount,
      rejected: networkRejectedCount,
      awaitingReview: networkAwaitingCount,
      totalSpendUnits: networkTotalSpend,
      fulfillmentRatePercent: networkFulfillmentRate,
    });
  }

  if (
    networkCampaigns !== BigInt(campaignCount) ||
    networkQuantity !== BigInt(totalQuantity) ||
    networkSubmitted !== BigInt(tasksSubmitted) ||
    networkApproved !== BigInt(approved) ||
    networkRejected !== BigInt(rejected) ||
    networkAwaiting !== BigInt(awaitingReview) ||
    networkSpend !== totalSpendUnits
  ) return null;

  if (!Array.isArray(row.recent_campaigns) || row.recent_campaigns.length > 10) return null;
  const recentCampaigns: AdvertiserRecentCampaign[] = [];
  const campaignIds = new Set<string>();
  let previousLaunchedAt = Number.POSITIVE_INFINITY;

  for (const item of row.recent_campaigns) {
    const campaign = asRecord(item);
    if (!campaign) return null;

    const id = text(campaign.id);
    const campaignCode = text(campaign.campaign_code);
    const campaignType = campaign.campaign_type;
    const status = campaign.status;
    const networkName = text(campaign.network_name);
    const serviceName = text(campaign.service_name);
    const launchedAt = timestamp(campaign.launched_at);
    const quantityTotal = count(campaign.quantity_total);
    const campaignSubmitted = count(campaign.tasks_submitted);
    const campaignApproved = count(campaign.approved);
    const campaignRejected = count(campaign.rejected);
    const campaignAwaiting = count(campaign.awaiting_review);
    const budgetUnits = money(campaign.budget_total);

    if (
      !id || !campaignCode || campaignIds.has(id) ||
      (campaignType !== "regular" && campaignType !== "pro") ||
      typeof status !== "string" || !CAMPAIGN_STATUSES.has(status) ||
      !networkName || !serviceName || !launchedAt ||
      quantityTotal === null || quantityTotal === 0 ||
      campaignSubmitted === null || campaignApproved === null ||
      campaignRejected === null || campaignAwaiting === null ||
      budgetUnits === null ||
      campaignApproved + campaignRejected + campaignAwaiting !== campaignSubmitted
    ) return null;

    const launchedAtMs = Date.parse(launchedAt);
    if (launchedAtMs > previousLaunchedAt) return null;
    previousLaunchedAt = launchedAtMs;
    campaignIds.add(id);

    const campaignFulfillment = nullablePercent(
      campaign.fulfillment_rate_percent,
      roundedPercent(campaignSubmitted, quantityTotal),
    );
    if (campaignFulfillment === undefined) return null;

    recentCampaigns.push({
      id,
      campaignCode,
      campaignType,
      status: status as AdvertiserRecentCampaign["status"],
      networkName,
      serviceName,
      launchedAt,
      quantityTotal,
      tasksSubmitted: campaignSubmitted,
      approved: campaignApproved,
      rejected: campaignRejected,
      awaitingReview: campaignAwaiting,
      budgetUnits,
      fulfillmentRatePercent: campaignFulfillment,
    });
  }

  return {
    ...query.value,
    summary: {
      campaignCount,
      activeCampaigns,
      completedCampaigns,
      cancelledCampaigns,
      removedCampaigns,
      totalQuantity,
      tasksSubmitted,
      approved,
      rejected,
      awaitingReview,
      fulfillmentRatePercent,
      approvalRatePercent,
      totalSpendUnits,
    },
    trend,
    networkBreakdown,
    recentCampaigns,
  };
}
