import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAdvertiserAnalyticsQuery,
  toAdvertiserAnalytics,
} from "../../src/lib/analytics/core/advertiser-analytics.ts";

const valid = {
  from: "2026-12-01",
  to: "2026-12-02",
  granularity: "day",
  summary: {
    campaign_count: 2,
    active_campaigns: 1,
    completed_campaigns: 1,
    cancelled_campaigns: 0,
    removed_campaigns: 0,
    total_quantity: 200,
    tasks_submitted: 120,
    approved: 100,
    rejected: 10,
    awaiting_review: 10,
    total_spend: "24.00000000",
    fulfillment_rate_percent: 60,
    approval_rate_percent: 90.91,
  },
  trend: [
    {
      bucket_start: "2026-12-01",
      campaign_count: 1,
      total_quantity: 100,
      tasks_submitted: 70,
      approved: 60,
      rejected: 5,
      awaiting_review: 5,
      total_spend: "10.00000000",
    },
    {
      bucket_start: "2026-12-02",
      campaign_count: 1,
      total_quantity: 100,
      tasks_submitted: 50,
      approved: 40,
      rejected: 5,
      awaiting_review: 5,
      total_spend: "14.00000000",
    },
  ],
  network_breakdown: [
    {
      network_name: "Instagram",
      campaign_count: 1,
      total_quantity: 100,
      tasks_submitted: 70,
      approved: 60,
      rejected: 5,
      awaiting_review: 5,
      total_spend: "10.00000000",
      fulfillment_rate_percent: 70,
    },
    {
      network_name: "YouTube",
      campaign_count: 1,
      total_quantity: 100,
      tasks_submitted: 50,
      approved: 40,
      rejected: 5,
      awaiting_review: 5,
      total_spend: "14.00000000",
      fulfillment_rate_percent: 50,
    },
  ],
  recent_campaigns: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      campaign_code: "AL-2002",
      campaign_type: "regular",
      status: "completed",
      network_name: "YouTube",
      service_name: "Video views",
      launched_at: "2026-12-02T10:00:00.000Z",
      quantity_total: 100,
      tasks_submitted: 50,
      approved: 40,
      rejected: 5,
      awaiting_review: 5,
      budget_total: "14.00000000",
      fulfillment_rate_percent: 50,
    },
    {
      id: "11111111-1111-4111-8111-111111111111",
      campaign_code: "AL-2001",
      campaign_type: "regular",
      status: "active",
      network_name: "Instagram",
      service_name: "Post likes",
      launched_at: "2026-12-01T10:00:00.000Z",
      quantity_total: 100,
      tasks_submitted: 70,
      approved: 60,
      rejected: 5,
      awaiting_review: 5,
      budget_total: "10.00000000",
      fulfillment_rate_percent: 70,
    },
  ],
};

test("valid analytics preserves exact amounts, campaign outcomes and grouping", () => {
  const result = toAdvertiserAnalytics(valid);
  assert.ok(result);
  assert.equal(result.summary.campaignCount, 2);
  assert.equal(result.summary.activeCampaigns, 1);
  assert.equal(result.summary.completedCampaigns, 1);
  assert.equal(result.summary.tasksSubmitted, 120);
  assert.equal(result.summary.approvalRatePercent, 90.91);
  assert.equal(result.summary.fulfillmentRatePercent, 60);
  assert.equal(result.summary.totalSpendUnits, 2_400_000_000n);
  assert.equal(result.trend.length, 2);
  assert.equal(result.networkBreakdown.length, 2);
  assert.equal(result.recentCampaigns[0].campaignCode, "AL-2002");
  assert.equal(result.recentCampaigns[0].budgetUnits, 1_400_000_000n);
});

test("query supports daily, weekly and monthly groupings and enforces the 366-day cap", () => {
  for (const granularity of ["day", "week", "month"]) {
    assert.equal(parseAdvertiserAnalyticsQuery("2026-01-01", "2027-01-01", granularity).ok, true);
  }
  assert.equal(parseAdvertiserAnalyticsQuery("2025-12-31", "2027-01-01", "day").ok, false);
  assert.equal(parseAdvertiserAnalyticsQuery("2026-12-02", "2026-12-01", "day").ok, false);
  assert.equal(parseAdvertiserAnalyticsQuery("2026-02-30", "2026-03-01", "day").ok, false);
  assert.equal(parseAdvertiserAnalyticsQuery("2026-12-01", "2026-12-02", "year").ok, false);
});

test("empty advertiser result preserves zero summaries and empty network/campaign lists", () => {
  const empty = {
    from: "2026-12-01",
    to: "2026-12-02",
    granularity: "day",
    summary: {
      campaign_count: 0, active_campaigns: 0, completed_campaigns: 0,
      cancelled_campaigns: 0, removed_campaigns: 0, total_quantity: 0,
      tasks_submitted: 0, approved: 0, rejected: 0, awaiting_review: 0,
      total_spend: "0.00000000", fulfillment_rate_percent: null,
      approval_rate_percent: null,
    },
    trend: [
      { bucket_start: "2026-12-01", campaign_count: 0, total_quantity: 0, tasks_submitted: 0, approved: 0, rejected: 0, awaiting_review: 0, total_spend: "0.00000000" },
      { bucket_start: "2026-12-02", campaign_count: 0, total_quantity: 0, tasks_submitted: 0, approved: 0, rejected: 0, awaiting_review: 0, total_spend: "0.00000000" },
    ],
    network_breakdown: [],
    recent_campaigns: [],
  };
  const result = toAdvertiserAnalytics(empty);
  assert.ok(result);
  assert.equal(result.summary.fulfillmentRatePercent, null);
  assert.equal(result.summary.approvalRatePercent, null);
  assert.equal(result.summary.totalSpendUnits, 0n);
  assert.deepEqual(result.networkBreakdown, []);
  assert.deepEqual(result.recentCampaigns, []);
});

test("rejects invalid counters, negative spend, inconsistent status counts and rates", () => {
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    summary: { ...valid.summary, total_spend: "-1.00" },
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    summary: { ...valid.summary, tasks_submitted: 99 },
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    summary: { ...valid.summary, approval_rate_percent: 50 },
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    summary: { ...valid.summary, fulfillment_rate_percent: 20 },
  }), null);
});

test("trend buckets must be ordered, unique and reconcile to the summary", () => {
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    trend: [...valid.trend].reverse(),
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    trend: [valid.trend[0], valid.trend[0]],
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    trend: valid.trend.map((item, index) => index === 0
      ? { ...item, total_spend: "100.00" }
      : item),
  }), null);
});

test("network breakdown must reconcile to summary and may not contain duplicate network names", () => {
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    network_breakdown: [valid.network_breakdown[0]],
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    network_breakdown: [valid.network_breakdown[0], valid.network_breakdown[0]],
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    network_breakdown: valid.network_breakdown.map((item, index) => index === 0
      ? { ...item, tasks_submitted: 999 }
      : item),
  }), null);
});

test("recent campaign metadata is unique, newest-first and uses known statuses/types", () => {
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    recent_campaigns: [...valid.recent_campaigns].reverse(),
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    recent_campaigns: [valid.recent_campaigns[0], valid.recent_campaigns[0]],
  }), null);
  assert.equal(toAdvertiserAnalytics({
    ...valid,
    recent_campaigns: valid.recent_campaigns.map((item, index) => index === 0
      ? { ...item, status: "unknown" }
      : item),
  }), null);
});
