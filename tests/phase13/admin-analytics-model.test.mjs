import test from "node:test";
import assert from "node:assert/strict";
import { parseAdminAnalyticsQuery, toAdminAnalytics } from "../../src/lib/analytics/core/admin-analytics.ts";

const valid = {
  from: "2026-12-01", to: "2026-12-02", granularity: "day",
  summary: {
    registered_users: 3, active_users: 3, restricted_users: 0, suspended_users: 0,
    workers_current: 2, advertisers_current: 2,
    new_users: 1, new_workers: 1, new_advertisers: 1,
    campaigns_launched: 1, active_campaigns: 1, completed_campaigns: 0,
    cancelled_campaigns: 0, removed_campaigns: 0, campaign_capacity: 50,
    campaign_budget: "10.00000000", worker_reward_allocation: "6.00000000",
    platform_commission_allocation: "4.00000000",
    tasks_submitted: 2, awaiting_review_current: 1, approved_reviews: 1, rejected_reviews: 1,
    deposits_credited: "20.00000000", campaign_charges: "10.00000000",
    worker_rewards_credited: "3.00000000", withdrawal_payouts: "2.00000000",
    support_created: 2, support_resolved: 1, support_open_current: 1,
  },
  trend: [
    {
      bucket_start: "2026-12-01", registered_users: 1, new_workers: 1, new_advertisers: 0,
      campaigns_launched: 1, tasks_submitted: 1, approved_reviews: 1, rejected_reviews: 0,
      deposits_credited: "10.00000000", campaign_charges: "10.00000000",
      worker_rewards_credited: "2.00000000", withdrawal_payouts: "0.00000000",
      campaign_budget: "10.00000000", worker_reward_allocation: "6.00000000",
      platform_commission_allocation: "4.00000000", support_created: 1, support_resolved: 0,
    },
    {
      bucket_start: "2026-12-02", registered_users: 0, new_workers: 0, new_advertisers: 1,
      campaigns_launched: 0, tasks_submitted: 1, approved_reviews: 0, rejected_reviews: 1,
      deposits_credited: "10.00000000", campaign_charges: "0.00000000",
      worker_rewards_credited: "1.00000000", withdrawal_payouts: "2.00000000",
      campaign_budget: "0.00000000", worker_reward_allocation: "0.00000000",
      platform_commission_allocation: "0.00000000", support_created: 1, support_resolved: 1,
    },
  ],
  network_breakdown: [{
    network_name: "Instagram", campaign_count: 1, campaign_capacity: 50, tasks_submitted: 4,
    approved_current: 3, rejected_current: 0, awaiting_review_current: 1,
    campaign_budget: "10.00000000", worker_reward_allocation: "6.00000000",
    platform_commission_allocation: "4.00000000",
  }],
};

test("valid admin analytics preserves exact money, snapshots and separate event clocks", () => {
  const result = toAdminAnalytics(valid);
  assert.ok(result);
  assert.equal(result.summary.registeredUsers, 3);
  assert.equal(result.summary.workersCurrent, 2);
  assert.equal(result.summary.campaignsLaunched, 1);
  assert.equal(result.summary.tasksSubmitted, 2);
  assert.equal(result.summary.approvedReviews, 1);
  assert.equal(result.summary.supportOpenCurrent, 1);
  assert.equal(result.summary.campaignBudgetUnits, 1_000_000_000n);
  assert.equal(result.summary.platformCommissionAllocationUnits, 400_000_000n);
  assert.equal(result.trend.length, 2);
  assert.equal(result.networkBreakdown[0].tasksSubmitted, 4);
});

test("date parser accepts daily, weekly and monthly ranges up to 366 calendar days", () => {
  for (const granularity of ["day", "week", "month"]) {
    assert.equal(parseAdminAnalyticsQuery("2026-01-01", "2027-01-01", granularity).ok, true);
  }
  assert.equal(parseAdminAnalyticsQuery("2025-12-31", "2027-01-01", "day").ok, false);
  assert.equal(parseAdminAnalyticsQuery("2026-12-02", "2026-12-01", "day").ok, false);
  assert.equal(parseAdminAnalyticsQuery("2026-02-30", "2026-03-01", "day").ok, false);
  assert.equal(parseAdminAnalyticsQuery("2026-12-01", "2026-12-02", "quarter").ok, false);
});

test("weekly and monthly RPC buckets must start on the UTC calendar boundary", () => {
  const weekly = { ...valid, from: "2026-12-02", to: "2026-12-06", granularity: "week",
    trend: [{ ...valid.trend[0], bucket_start: "2026-11-30", registered_users: 1,
      new_workers: 1, new_advertisers: 0, campaigns_launched: 1, tasks_submitted: 2,
      approved_reviews: 1, rejected_reviews: 1, deposits_credited: "20", campaign_charges: "10",
      worker_rewards_credited: "3", withdrawal_payouts: "2", campaign_budget: "10",
      worker_reward_allocation: "6", platform_commission_allocation: "4", support_created: 2, support_resolved: 1 }],
    summary: { ...valid.summary, new_users: 1, new_advertisers: 0, tasks_submitted: 2 } };
  assert.ok(toAdminAnalytics(weekly));
  assert.equal(toAdminAnalytics({ ...weekly, trend: [{ ...weekly.trend[0], bucket_start: "2026-12-02" }] }), null);
});

test("empty analytics returns zero data while preserving null-free chart buckets", () => {
  const zero = {
    from: "2026-12-01", to: "2026-12-02", granularity: "day",
    summary: {
      registered_users: 0, active_users: 0, restricted_users: 0, suspended_users: 0,
      workers_current: 0, advertisers_current: 0, new_users: 0, new_workers: 0, new_advertisers: 0,
      campaigns_launched: 0, active_campaigns: 0, completed_campaigns: 0, cancelled_campaigns: 0,
      removed_campaigns: 0, campaign_capacity: 0, campaign_budget: "0", worker_reward_allocation: "0",
      platform_commission_allocation: "0", tasks_submitted: 0, awaiting_review_current: 0,
      approved_reviews: 0, rejected_reviews: 0, deposits_credited: "0", campaign_charges: "0",
      worker_rewards_credited: "0", withdrawal_payouts: "0", support_created: 0,
      support_resolved: 0, support_open_current: 0,
    },
    trend: ["2026-12-01", "2026-12-02"].map((bucket_start) => ({
      bucket_start, registered_users: 0, new_workers: 0, new_advertisers: 0, campaigns_launched: 0,
      tasks_submitted: 0, approved_reviews: 0, rejected_reviews: 0, deposits_credited: "0",
      campaign_charges: "0", worker_rewards_credited: "0", withdrawal_payouts: "0",
      campaign_budget: "0", worker_reward_allocation: "0", platform_commission_allocation: "0",
      support_created: 0, support_resolved: 0,
    })),
    network_breakdown: [],
  };
  const parsed = toAdminAnalytics(zero);
  assert.ok(parsed);
  assert.equal(parsed.summary.registeredUsers, 0);
  assert.equal(parsed.networkBreakdown.length, 0);
});

test("rejects inconsistent totals, duplicate networks, unsafe counters and negative ledger totals", () => {
  assert.equal(toAdminAnalytics({ ...valid, summary: { ...valid.summary, active_users: 2 } }), null);
  assert.equal(toAdminAnalytics({ ...valid, summary: { ...valid.summary, tasks_submitted: 99 } }), null);
  assert.equal(toAdminAnalytics({ ...valid, summary: { ...valid.summary, campaign_budget: "-1.00" } }), null);
  assert.equal(toAdminAnalytics({ ...valid, trend: [...valid.trend].reverse() }), null);
  assert.equal(toAdminAnalytics({ ...valid, network_breakdown: [valid.network_breakdown[0], valid.network_breakdown[0]] }), null);
  assert.equal(toAdminAnalytics({ ...valid, summary: { ...valid.summary, registered_users: Number.MAX_SAFE_INTEGER + 1 } }), null);
  assert.equal(toAdminAnalytics({ ...valid, trend: [valid.trend[0]] }), null);
});
