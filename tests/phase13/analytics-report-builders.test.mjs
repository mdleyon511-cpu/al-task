import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAdminAnalyticsReport,
  buildAdvertiserAnalyticsReport,
  buildWorkerAnalyticsReport,
} from "../../src/lib/analytics/core/analytics-report-builders.ts";

const generatedAt = "2026-12-21T12:00:00.000Z";

test("worker report includes summary, UTC trend and recent credits without ledger identifiers", () => {
  const report = buildWorkerAnalyticsReport({
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
    summary: {
      submitted: 3, approved: 1, rejected: 1, awaitingReview: 1,
      approvalRatePercent: 50, earnedUnits: 250_000n, rewardTransactions: 1,
    },
    trend: [{
      bucketStart: "2026-12-01", submitted: 3, approved: 1, rejected: 1,
      awaitingReview: 1, earnedUnits: 250_000n,
    }],
    earningsHistory: [{
      id: "hidden-ledger-id", createdAt: "2026-12-01T11:00:00.000Z",
      amountUnits: 250_000n, description: "Task reward",
    }],
  }, generatedAt);

  assert.equal(report.scope, "Worker");
  assert.equal(report.generatedAt, generatedAt);
  assert.equal(report.period.timezone, "UTC");
  assert.equal(report.sections.length, 3);
  assert.equal(report.sections[0].rows[4][1], "50%");
  assert.equal(report.sections[2].rows[0][2], "$0.0025");
  assert.doesNotMatch(JSON.stringify(report), /hidden-ledger-id/);
});

test("advertiser report contains network and campaign details but omits campaign UUIDs and target URLs", () => {
  const report = buildAdvertiserAnalyticsReport({
    from: "2026-12-01", to: "2026-12-02", granularity: "day",
    summary: {
      campaignCount: 1, activeCampaigns: 1, completedCampaigns: 0,
      cancelledCampaigns: 0, removedCampaigns: 0, totalQuantity: 100,
      tasksSubmitted: 70, approved: 60, rejected: 5, awaitingReview: 5,
      fulfillmentRatePercent: 70, approvalRatePercent: 92.31,
      totalSpendUnits: 1_000_000_000n,
    },
    trend: [{
      bucketStart: "2026-12-01", campaignCount: 1, totalQuantity: 100,
      tasksSubmitted: 70, approved: 60, rejected: 5, awaitingReview: 5,
      totalSpendUnits: 1_000_000_000n,
    }],
    networkBreakdown: [{
      networkName: "Instagram", campaignCount: 1, totalQuantity: 100,
      tasksSubmitted: 70, approved: 60, rejected: 5, awaitingReview: 5,
      totalSpendUnits: 1_000_000_000n, fulfillmentRatePercent: 70,
    }],
    recentCampaigns: [{
      id: "hidden-campaign-uuid", campaignCode: "AL-2001", campaignType: "regular",
      status: "active", networkName: "Instagram", serviceName: "Post likes",
      launchedAt: "2026-12-01T10:00:00.000Z", quantityTotal: 100,
      tasksSubmitted: 70, approved: 60, rejected: 5, awaitingReview: 5,
      budgetUnits: 1_000_000_000n, fulfillmentRatePercent: 70,
    }],
  }, generatedAt);

  assert.equal(report.scope, "Advertiser");
  assert.equal(report.sections.length, 4);
  assert.equal(report.sections[2].rows[0][0], "Instagram");
  assert.equal(report.sections[3].rows[0][0], "AL-2001");
  assert.doesNotMatch(JSON.stringify(report), /hidden-campaign-uuid|target_url|https:\/\//);
});

test("admin report keeps current snapshots separate from period events and exports aggregate-only rows", () => {
  const report = buildAdminAnalyticsReport({
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
    summary: {
      registeredUsers: 10, activeUsers: 8, restrictedUsers: 1, suspendedUsers: 1,
      workersCurrent: 6, advertisersCurrent: 5, newUsers: 2, newWorkers: 1,
      newAdvertisers: 1, campaignsLaunched: 1, activeCampaigns: 1,
      completedCampaigns: 0, cancelledCampaigns: 0, removedCampaigns: 0,
      campaignCapacity: 100, campaignBudgetUnits: 1_000_000_000n,
      workerRewardAllocationUnits: 600_000_000n, platformCommissionAllocationUnits: 400_000_000n,
      tasksSubmitted: 4, awaitingReviewCurrent: 1, approvedReviews: 2, rejectedReviews: 1,
      depositsCreditedUnits: 2_000_000_000n, campaignChargesUnits: 1_000_000_000n,
      workerRewardsCreditedUnits: 100_000_000n, withdrawalPayoutsUnits: 50_000_000n,
      supportCreated: 1, supportResolved: 1, supportOpenCurrent: 0,
    },
    trend: [{
      bucketStart: "2026-12-01", registeredUsers: 2, newWorkers: 1, newAdvertisers: 1,
      campaignsLaunched: 1, tasksSubmitted: 4, approvedReviews: 2, rejectedReviews: 1,
      depositsCreditedUnits: 2_000_000_000n, campaignChargesUnits: 1_000_000_000n,
      workerRewardsCreditedUnits: 100_000_000n, withdrawalPayoutsUnits: 50_000_000n,
      campaignBudgetUnits: 1_000_000_000n, workerRewardAllocationUnits: 600_000_000n,
      platformCommissionAllocationUnits: 400_000_000n, supportCreated: 1, supportResolved: 1,
    }],
    networkBreakdown: [{
      networkName: "Instagram", campaignCount: 1, campaignCapacity: 100,
      tasksSubmitted: 4, approvedCurrent: 2, rejectedCurrent: 1, awaitingReviewCurrent: 1,
      campaignBudgetUnits: 1_000_000_000n, workerRewardAllocationUnits: 600_000_000n,
      platformCommissionAllocationUnits: 400_000_000n,
    }],
  }, generatedAt);

  assert.equal(report.scope, "Admin");
  assert.equal(report.sections.length, 6);
  assert.equal(report.sections[0].rows[0][1], 10);
  assert.equal(report.sections[1].rows[0][1], 2);
  assert.equal(report.sections[3].rows[0][0], "Deposits credited");
  assert.ok(report.notes.some((note) => note.includes("not recognised revenue or realised profit")));
  assert.doesNotMatch(JSON.stringify(report), /user_id|email|proof_screenshot|target_url/);
});
