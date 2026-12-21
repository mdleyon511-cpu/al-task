import { formatUsd } from "../../dashboard/core/money.ts";
import {
  createAnalyticsExportReport,
  type AnalyticsExportReport,
  type AnalyticsExportSection,
} from "./analytics-export.ts";
import type { AdminAnalytics } from "./admin-analytics.ts";
import type { AdvertiserAnalytics } from "./advertiser-analytics.ts";
import type { WorkerAnalytics } from "./worker-analytics.ts";

function percentage(value: number | null): string {
  return value === null ? "Not available" : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "") + "%";
}

function timestamp(value: string): string {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : value;
}

function commonSections(
  title: string,
  summary: Array<[string, string | number, string]>,
  trendTitle: string,
  trendColumns: string[],
  trendRows: Array<Array<string | number>>,
): AnalyticsExportSection[] {
  return [
    {
      title: title,
      columns: ["Metric", "Value", "Definition"],
      rows: summary,
    },
    {
      title: trendTitle,
      columns: trendColumns,
      rows: trendRows,
    },
  ];
}

export function buildWorkerAnalyticsReport(
  analytics: WorkerAnalytics,
  generatedAt: string,
): AnalyticsExportReport {
  const summary = analytics.summary;
  const sections = commonSections(
    "Worker performance summary",
    [
      ["Tasks submitted", summary.submitted, "Submissions created inside the selected date range."],
      ["Approved reviews", summary.approved, "Review decisions recorded inside the selected date range."],
      ["Rejected reviews", summary.rejected, "Review decisions recorded inside the selected date range."],
      ["Awaiting review", summary.awaitingReview, "Current awaiting-review state for submissions made in the selected range."],
      ["Approval rate", percentage(summary.approvalRatePercent), "Approved divided by approved plus rejected reviews."],
      ["Task rewards earned", formatUsd(summary.earnedUnits), "Actual worker task-reward credits from the wallet ledger."],
      ["Reward transactions", summary.rewardTransactions, "Number of reward-credit ledger entries in the selected date range."],
    ],
    "Task and reward trend",
    ["Period (UTC)", "Submitted", "Approved reviews", "Rejected reviews", "Awaiting review", "Rewards credited"],
    analytics.trend.map((row) => [
      row.bucketStart,
      row.submitted,
      row.approved,
      row.rejected,
      row.awaitingReview,
      formatUsd(row.earnedUnits),
    ]),
  );

  sections.push({
    title: "Recent credited task rewards",
    columns: ["Created at (UTC)", "Description", "Amount"],
    rows: analytics.earningsHistory.map((item) => [
      timestamp(item.createdAt),
      item.description?.trim() || "Task reward",
      formatUsd(item.amountUnits),
    ]),
  });

  return createAnalyticsExportReport({
    scope: "Worker",
    title: "Worker analytics report",
    generatedAt,
    period: { from: analytics.from, to: analytics.to, granularity: analytics.granularity, timezone: "UTC" },
    sections,
    notes: [
      "Approval rate uses reviewed decisions only; awaiting-review tasks are not included in the rate.",
      "Reward amounts are actual task-reward credits from the worker wallet ledger, not deposits or manual adjustments.",
      "The reward history section contains the latest 20 credits returned for the selected date range.",
    ],
  });
}

export function buildAdvertiserAnalyticsReport(
  analytics: AdvertiserAnalytics,
  generatedAt: string,
): AnalyticsExportReport {
  const summary = analytics.summary;
  const sections = commonSections(
    "Campaign performance summary",
    [
      ["Campaigns launched", summary.campaignCount, "Campaigns selected by their launch timestamp."],
      ["Active campaigns", summary.activeCampaigns, "Current status of the selected campaign cohort."],
      ["Completed campaigns", summary.completedCampaigns, "Current status of the selected campaign cohort."],
      ["Cancelled campaigns", summary.cancelledCampaigns, "Current status of the selected campaign cohort."],
      ["Removed campaigns", summary.removedCampaigns, "Campaigns currently removed after multiple reports."],
      ["Campaign capacity", summary.totalQuantity, "Total task quantity across campaigns launched in the selected dates."],
      ["Tasks submitted", summary.tasksSubmitted, "Current lifetime submissions for campaigns in the selected launch cohort."],
      ["Approved tasks", summary.approved, "Current lifetime approved submission status for this campaign cohort."],
      ["Rejected tasks", summary.rejected, "Current lifetime rejected submission status for this campaign cohort."],
      ["Awaiting review", summary.awaitingReview, "Current lifetime awaiting-review status for this campaign cohort."],
      ["Fulfillment rate", percentage(summary.fulfillmentRatePercent), "Submitted tasks divided by total campaign capacity."],
      ["Review approval rate", percentage(summary.approvalRatePercent), "Approved divided by approved plus rejected tasks."],
      ["Campaign spend charged", formatUsd(summary.totalSpendUnits), "Full campaign budgets charged at launch."],
    ],
    "Campaign launch trend",
    ["Period (UTC)", "Campaigns", "Capacity", "Submitted", "Approved", "Rejected", "Awaiting review", "Spend charged"],
    analytics.trend.map((row) => [
      row.bucketStart,
      row.campaignCount,
      row.totalQuantity,
      row.tasksSubmitted,
      row.approved,
      row.rejected,
      row.awaitingReview,
      formatUsd(row.totalSpendUnits),
    ]),
  );

  sections.push({
    title: "Network performance",
    columns: ["Network", "Campaigns", "Capacity", "Submitted", "Approved", "Rejected", "Awaiting review", "Fulfillment rate", "Spend charged"],
    rows: analytics.networkBreakdown.map((row) => [
      row.networkName,
      row.campaignCount,
      row.totalQuantity,
      row.tasksSubmitted,
      row.approved,
      row.rejected,
      row.awaitingReview,
      percentage(row.fulfillmentRatePercent),
      formatUsd(row.totalSpendUnits),
    ]),
  });

  sections.push({
    title: "Recently launched campaigns",
    columns: ["Campaign", "Type", "Network", "Service", "Current status", "Launched at (UTC)", "Capacity", "Submitted", "Approved", "Rejected", "Awaiting review", "Fulfillment rate", "Budget charged"],
    rows: analytics.recentCampaigns.map((row) => [
      row.campaignCode,
      row.campaignType,
      row.networkName,
      row.serviceName,
      row.status,
      timestamp(row.launchedAt),
      row.quantityTotal,
      row.tasksSubmitted,
      row.approved,
      row.rejected,
      row.awaitingReview,
      percentage(row.fulfillmentRatePercent),
      formatUsd(row.budgetUnits),
    ]),
  });

  return createAnalyticsExportReport({
    scope: "Advertiser",
    title: "Advertiser analytics report",
    generatedAt,
    period: { from: analytics.from, to: analytics.to, granularity: analytics.granularity, timezone: "UTC" },
    sections,
    notes: [
      "The date range selects campaigns by launch date. Status and submission figures are current lifetime totals for that campaign cohort.",
      "Fulfillment rate is submitted tasks divided by campaign capacity. Review approval rate excludes tasks awaiting review.",
      "Campaign spend is the full budget charged at launch. Closing a campaign does not change this historical charge.",
      "The recent campaign section contains the latest 10 campaigns returned for the selected date range.",
    ],
  });
}

export function buildAdminAnalyticsReport(
  analytics: AdminAnalytics,
  generatedAt: string,
): AnalyticsExportReport {
  const s = analytics.summary;
  const sections = [
    {
      title: "Current platform snapshot",
      columns: ["Metric", "Value", "Definition"],
      rows: [
        ["Registered users", s.registeredUsers, "Current count across all profiles."],
        ["Active accounts", s.activeUsers, "Current active account status."],
        ["Restricted accounts", s.restrictedUsers, "Current restricted account status."],
        ["Suspended accounts", s.suspendedUsers, "Current suspended account status."],
        ["Worker accounts", s.workersCurrent, "Distinct current Worker role assignments."],
        ["Advertiser accounts", s.advertisersCurrent, "Distinct current Advertiser role assignments."],
      ],
    },
    {
      title: "Activity during selected period",
      columns: ["Metric", "Value", "Definition"],
      rows: [
        ["New users", s.newUsers, "Profiles created in the selected dates."],
        ["New Worker roles", s.newWorkers, "Worker role assignments created in the selected dates."],
        ["New Advertiser roles", s.newAdvertisers, "Advertiser role assignments created in the selected dates."],
        ["Campaigns launched", s.campaignsLaunched, "Campaigns whose launch timestamp is in the selected dates."],
        ["Tasks submitted", s.tasksSubmitted, "Submissions created in the selected dates."],
        ["Approved reviews", s.approvedReviews, "Approved review decisions made in the selected dates."],
        ["Rejected reviews", s.rejectedReviews, "Rejected review decisions made in the selected dates."],
        ["Awaiting review", s.awaitingReviewCurrent, "Current awaiting-review state for submissions made in the selected dates."],
        ["Support tickets created", s.supportCreated, "Tickets created in the selected dates."],
        ["Support tickets resolved", s.supportResolved, "Tickets resolved in the selected dates."],
        ["Currently unresolved support tickets", s.supportOpenCurrent, "Current unresolved support-ticket snapshot."],
      ],
    },
    {
      title: "Selected campaign launch cohort",
      columns: ["Metric", "Value", "Definition"],
      rows: [
        ["Active campaigns", s.activeCampaigns, "Current status of campaigns launched in the selected dates."],
        ["Completed campaigns", s.completedCampaigns, "Current status of campaigns launched in the selected dates."],
        ["Cancelled campaigns", s.cancelledCampaigns, "Current status of campaigns launched in the selected dates."],
        ["Removed campaigns", s.removedCampaigns, "Current status of campaigns launched in the selected dates."],
        ["Campaign capacity", s.campaignCapacity, "Total task quantity in the selected launch cohort."],
        ["Campaign budget charged", formatUsd(s.campaignBudgetUnits), "Full budget recorded at campaign launch."],
        ["Worker reward allocation", formatUsd(s.workerRewardAllocationUnits), "Worker reward snapshot multiplied by quantity and divided by 1,000."],
        ["Platform commission allocation", formatUsd(s.platformCommissionAllocationUnits), "Commission budget component from launch snapshots; not recognised profit."],
      ],
    },
    {
      title: "Actual wallet ledger activity",
      columns: ["Metric", "Value", "Definition"],
      rows: [
        ["Deposits credited", formatUsd(s.depositsCreditedUnits), "Actual deposit_credit ledger entries."],
        ["Campaign charges", formatUsd(s.campaignChargesUnits), "Actual campaign_charge ledger entries."],
        ["Worker rewards credited", formatUsd(s.workerRewardsCreditedUnits), "Actual worker_reward_credit ledger entries."],
        ["Withdrawal payouts", formatUsd(s.withdrawalPayoutsUnits), "Actual withdrawal_payout ledger entries."],
      ],
    },
    {
      title: "Platform trend",
      columns: [
        "Period (UTC)", "New users", "New Worker roles", "New Advertiser roles",
        "Campaigns launched", "Tasks submitted", "Approved reviews", "Rejected reviews",
        "Deposits credited", "Campaign charges", "Worker rewards credited", "Withdrawal payouts",
        "Campaign budget", "Worker reward allocation", "Commission allocation",
        "Support created", "Support resolved",
      ],
      rows: analytics.trend.map((row) => [
        row.bucketStart,
        row.registeredUsers,
        row.newWorkers,
        row.newAdvertisers,
        row.campaignsLaunched,
        row.tasksSubmitted,
        row.approvedReviews,
        row.rejectedReviews,
        formatUsd(row.depositsCreditedUnits),
        formatUsd(row.campaignChargesUnits),
        formatUsd(row.workerRewardsCreditedUnits),
        formatUsd(row.withdrawalPayoutsUnits),
        formatUsd(row.campaignBudgetUnits),
        formatUsd(row.workerRewardAllocationUnits),
        formatUsd(row.platformCommissionAllocationUnits),
        row.supportCreated,
        row.supportResolved,
      ]),
    },
    {
      title: "Network performance for the selected campaign cohort",
      columns: [
        "Network", "Campaigns", "Capacity", "Submitted", "Approved",
        "Rejected", "Awaiting review", "Budget charged", "Worker allocation", "Commission allocation",
      ],
      rows: analytics.networkBreakdown.map((row) => [
        row.networkName,
        row.campaignCount,
        row.campaignCapacity,
        row.tasksSubmitted,
        row.approvedCurrent,
        row.rejectedCurrent,
        row.awaitingReviewCurrent,
        formatUsd(row.campaignBudgetUnits),
        formatUsd(row.workerRewardAllocationUnits),
        formatUsd(row.platformCommissionAllocationUnits),
      ]),
    },
  ] satisfies AnalyticsExportSection[];

  return createAnalyticsExportReport({
    scope: "Admin",
    title: "AL Task platform analytics report",
    generatedAt,
    period: { from: analytics.from, to: analytics.to, granularity: analytics.granularity, timezone: "UTC" },
    sections,
    notes: [
      "Current account, role, campaign-status and unresolved-support figures are snapshots, independent of the selected date range.",
      "Review decisions are grouped by reviewed_at; submissions are grouped by submitted_at. These are separate event clocks.",
      "The selected campaign cohort is based on launched_at. Network task totals are current lifetime status totals for those campaigns.",
      "Wallet figures are actual ledger movements. Campaign budget, worker reward allocation and commission allocation are separate launch-time measures.",
      "Commission allocation is not recognised revenue or realised profit. No user identifiers, contact details, proof data, target URLs or individual wallet transaction rows are included.",
    ],
  });
}
