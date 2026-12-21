import test from "node:test";
import assert from "node:assert/strict";
import { loadAdminAnalytics } from "../../src/lib/analytics/core/admin-analytics-data.ts";

const emptyResponse = {
  from: "2026-12-01", to: "2026-12-01", granularity: "day",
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
  trend: [{
    bucket_start: "2026-12-01", registered_users: 0, new_workers: 0, new_advertisers: 0,
    campaigns_launched: 0, tasks_submitted: 0, approved_reviews: 0, rejected_reviews: 0,
    deposits_credited: "0", campaign_charges: "0", worker_rewards_credited: "0", withdrawal_payouts: "0",
    campaign_budget: "0", worker_reward_allocation: "0", platform_commission_allocation: "0",
    support_created: 0, support_resolved: 0,
  }],
  network_breakdown: [],
};
function fakeDb(result) {
  const calls = [];
  return { calls, db: { rpc: async (name, args) => {
    calls.push({ name, args });
    if (result instanceof Error) throw result;
    return result;
  } } };
}

test("loader invokes only the admin aggregate RPC and never sends an owner identifier", async () => {
  const { db, calls } = fakeDb({ data: emptyResponse, error: null });
  const result = await loadAdminAnalytics(db, { from: "2026-12-01", to: "2026-12-01", granularity: "day" });
  assert.equal(result.status, "ok");
  assert.deepEqual(calls, [{
    name: "get_admin_platform_analytics",
    args: { p_from: "2026-12-01", p_to: "2026-12-01", p_granularity: "day" },
  }]);
  assert.equal("user_id" in calls[0].args, false);
  assert.equal("admin_id" in calls[0].args, false);
});

test("invalid date range is rejected before database access", async () => {
  const { db, calls } = fakeDb({ data: emptyResponse, error: null });
  const result = await loadAdminAnalytics(db, { from: "2026-12-02", to: "2026-12-01", granularity: "day" });
  assert.equal(result.status, "error");
  assert.equal(calls.length, 0);
});

test("database, malformed and thrown errors are generic and never leak internals", async () => {
  const input = { from: "2026-12-01", to: "2026-12-01", granularity: "day" };
  const failed = await loadAdminAnalytics(fakeDb({ data: null, error: { message: "private SQL detail" } }).db, input);
  assert.equal(failed.status, "error");
  assert.doesNotMatch(JSON.stringify(failed), /private SQL detail/);
  const malformed = await loadAdminAnalytics(fakeDb({ data: { unexpected: true }, error: null }).db, input);
  assert.equal(malformed.status, "error");
  const thrown = await loadAdminAnalytics(fakeDb(new Error("secret connection string")).db, input);
  assert.equal(thrown.status, "error");
  assert.doesNotMatch(JSON.stringify(thrown), /secret connection string/);
});
