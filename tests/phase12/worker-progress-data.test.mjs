import test from "node:test";
import assert from "node:assert/strict";
import {
  loadWorkerAchievementHistory,
  loadWorkerProgress,
  loadWorkerProgressPage,
} from "../../src/lib/tasks/core/progress-data.ts";

const emptyProgress = {
  total_submitted: 0,
  approved_tasks: 0,
  rejected_tasks: 0,
  awaiting_review: 0,
  approval_rate_percent: null,
  lifetime_earnings: "0.00000000",
  task_milestones: [],
  earnings_milestones: [],
};

function fakeDb(results = {}) {
  const calls = [];
  return {
    calls,
    db: {
      rpc: async (name, ...args) => {
        calls.push([name, ...args]);
        const result = results[name] ?? { data: null, error: null };
        if (result instanceof Error) throw result;
        return result;
      },
    },
  };
}

test("worker progress loader calls the zero-argument RPC and parses a valid empty state", async () => {
  const { db, calls } = fakeDb({
    get_my_worker_progress: { data: [emptyProgress], error: null },
  });
  const result = await loadWorkerProgress(db);
  assert.equal(result.status, "ok");
  assert.equal(result.data.totalSubmitted, 0);
  assert.equal(result.data.approvalRatePercent, null);
  assert.equal(result.data.lifetimeEarningsUnits, 0n);
  assert.deepEqual(calls, [["get_my_worker_progress"]]);
});

test("achievement history loader accepts an empty history and calls no user-ID argument", async () => {
  const { db, calls } = fakeDb({
    get_my_achievement_history: { data: [], error: null },
  });
  const result = await loadWorkerAchievementHistory(db);
  assert.deepEqual(result, { status: "ok", data: [] });
  assert.deepEqual(calls, [["get_my_achievement_history"]]);
});

test("progress page loads both independent read-only RPC sections", async () => {
  const { db, calls } = fakeDb({
    get_my_worker_progress: { data: emptyProgress, error: null },
    get_my_achievement_history: { data: [], error: null },
  });
  const result = await loadWorkerProgressPage(db);
  assert.equal(result.progress.status, "ok");
  assert.equal(result.history.status, "ok");
  assert.deepEqual(new Set(calls.map(([name]) => name)), new Set([
    "get_my_worker_progress",
    "get_my_achievement_history",
  ]));
});

test("database errors and malformed responses become generic section errors", async () => {
  const errorDb = fakeDb({
    get_my_worker_progress: { data: null, error: { message: "secret db detail" } },
    get_my_achievement_history: { data: [{ wrong: true }], error: null },
  });
  const progress = await loadWorkerProgress(errorDb.db);
  const history = await loadWorkerAchievementHistory(errorDb.db);
  assert.equal(progress.status, "error");
  assert.equal(history.status, "error");
  assert.match(progress.message, /could not be loaded/);
  assert.match(history.message, /could not be loaded/);
  assert.doesNotMatch(JSON.stringify({ progress, history }), /secret db detail/);
});

test("thrown RPC requests fail safely without exposing internal error text", async () => {
  const { db } = fakeDb({
    get_my_worker_progress: new Error("internal connection detail"),
    get_my_achievement_history: new Error("internal query detail"),
  });
  const result = await loadWorkerProgressPage(db);
  assert.equal(result.progress.status, "error");
  assert.equal(result.history.status, "error");
  assert.doesNotMatch(JSON.stringify(result), /internal (connection|query) detail/);
});
