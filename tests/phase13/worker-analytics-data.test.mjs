import test from "node:test";
import assert from "node:assert/strict";
import { loadWorkerAnalytics } from "../../src/lib/analytics/core/worker-analytics-data.ts";

const response = {
  from: "2026-12-01",
  to: "2026-12-01",
  granularity: "day",
  summary: {
    submitted: 0,
    approved: 0,
    rejected: 0,
    awaiting_review: 0,
    approval_rate_percent: null,
    earned_units: "0.00000000",
    reward_transactions: 0,
  },
  trend: [
    { bucket_start: "2026-12-01", submitted: 0, awaiting_review: 0, approved: 0, rejected: 0, earned_units: "0.00000000" },
  ],
  earnings_history: [],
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

test("loader calls only the authenticated analytics RPC with date and granularity arguments", async () => {
  const { db, calls } = fakeDb({ data: response, error: null });
  const result = await loadWorkerAnalytics(db, {
    from: "2026-12-01",
    to: "2026-12-01",
    granularity: "day",
  });
  assert.equal(result.status, "ok");
  assert.equal(result.data.summary.submitted, 0);
  assert.deepEqual(calls, [{
    name: "get_my_worker_analytics",
    args: {
      p_from: "2026-12-01",
      p_to: "2026-12-01",
      p_granularity: "day",
    },
  }]);
  assert.equal("user_id" in calls[0].args, false);
});

test("invalid range is rejected before any database call", async () => {
  const { db, calls } = fakeDb({ data: response, error: null });
  const result = await loadWorkerAnalytics(db, {
    from: "2026-12-04",
    to: "2026-12-01",
    granularity: "day",
  });
  assert.equal(result.status, "error");
  assert.equal(calls.length, 0);
});

test("database and malformed response failures return a generic safe message", async () => {
  const failedDb = fakeDb({ data: null, error: { message: "sensitive internal SQL" } });
  const failed = await loadWorkerAnalytics(failedDb.db, {
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
  });
  assert.equal(failed.status, "error");
  assert.doesNotMatch(JSON.stringify(failed), /sensitive internal SQL/);

  const malformedDb = fakeDb({ data: { bad: true }, error: null });
  const malformed = await loadWorkerAnalytics(malformedDb.db, {
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
  });
  assert.equal(malformed.status, "error");
});

test("thrown RPC failures remain generic", async () => {
  const { db } = fakeDb(new Error("private connection details"));
  const result = await loadWorkerAnalytics(db, {
    from: "2026-12-01", to: "2026-12-01", granularity: "day",
  });
  assert.equal(result.status, "error");
  assert.doesNotMatch(JSON.stringify(result), /private connection details/);
});
