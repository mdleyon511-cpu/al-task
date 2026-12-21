import test from "node:test";
import assert from "node:assert/strict";
import { loadAdvertiserAnalytics } from "../../src/lib/analytics/core/advertiser-analytics-data.ts";

const response = {
  from: "2026-12-01",
  to: "2026-12-01",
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
  ],
  network_breakdown: [],
  recent_campaigns: [],
};

function fakeDb(result) {
  const calls = [];
  return {
    calls,
    db: {
      rpc: async (name, args) => {
        calls.push({ name, args });
        if (result instanceof Error) throw result;
        return result;
      },
    },
  };
}

test("loader calls only the advertiser analytics RPC and sends no owner identifier", async () => {
  const { db, calls } = fakeDb({ data: response, error: null });
  const result = await loadAdvertiserAnalytics(db, {
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
  });
  assert.equal(result.status, "ok");
  assert.equal(result.data.summary.campaignCount, 0);
  assert.deepEqual(calls, [{
    name: "get_my_advertiser_analytics",
    args: { p_from: "2026-12-01", p_to: "2026-12-01", p_granularity: "day" },
  }]);
  assert.equal("user_id" in calls[0].args, false);
  assert.equal("advertiser_id" in calls[0].args, false);
});

test("invalid range is rejected before database access", async () => {
  const { db, calls } = fakeDb({ data: response, error: null });
  const result = await loadAdvertiserAnalytics(db, {
    from: "2026-12-02", to: "2026-12-01", granularity: "day",
  });
  assert.equal(result.status, "error");
  assert.equal(calls.length, 0);
});

test("database and malformed response errors remain generic", async () => {
  const failedDb = fakeDb({ data: null, error: { message: "private SQL detail" } });
  const failed = await loadAdvertiserAnalytics(failedDb.db, {
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
  });
  assert.equal(failed.status, "error");
  assert.doesNotMatch(JSON.stringify(failed), /private SQL detail/);

  const malformedDb = fakeDb({ data: { unexpected: true }, error: null });
  const malformed = await loadAdvertiserAnalytics(malformedDb.db, {
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
  });
  assert.equal(malformed.status, "error");
});

test("thrown RPC errors do not leak internal details", async () => {
  const { db } = fakeDb(new Error("private connection string"));
  const result = await loadAdvertiserAnalytics(db, {
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
  });
  assert.equal(result.status, "error");
  assert.doesNotMatch(JSON.stringify(result), /private connection string/);
});
