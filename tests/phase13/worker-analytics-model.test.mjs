import test from "node:test";
import assert from "node:assert/strict";
import {
  parseWorkerAnalyticsQuery,
  toWorkerAnalytics,
} from "../../src/lib/analytics/core/worker-analytics.ts";

const valid = {
  from: "2026-12-01",
  to: "2026-12-03",
  granularity: "day",
  summary: {
    submitted: 3,
    approved: 1,
    rejected: 1,
    awaiting_review: 1,
    approval_rate_percent: 50,
    earned_units: "0.00200000",
    reward_transactions: 1,
  },
  trend: [
    { bucket_start: "2026-12-01", submitted: 1, awaiting_review: 0, approved: 1, rejected: 0, earned_units: "0.00200000" },
    { bucket_start: "2026-12-02", submitted: 1, awaiting_review: 1, approved: 0, rejected: 0, earned_units: "0.00000000" },
    { bucket_start: "2026-12-03", submitted: 1, awaiting_review: 0, approved: 0, rejected: 1, earned_units: "0.00000000" },
  ],
  earnings_history: [
    { id: "11111111-1111-4111-8111-111111111111", created_at: "2026-12-01T09:00:00.000Z", amount: "0.00200000", description: "Task reward" },
  ],
};

test("valid daily analytics preserves exact reward units and date buckets", () => {
  const result = toWorkerAnalytics(valid);
  assert.ok(result);
  assert.equal(result.summary.submitted, 3);
  assert.equal(result.summary.approved, 1);
  assert.equal(result.summary.rejected, 1);
  assert.equal(result.summary.awaitingReview, 1);
  assert.equal(result.summary.approvalRatePercent, 50);
  assert.equal(result.summary.earnedUnits, 200_000n);
  assert.equal(result.trend.length, 3);
  assert.equal(result.earningsHistory[0].amountUnits, 200_000n);
});

test("approved rate is based on reviewed decisions only and null when no decision exists", () => {
  assert.equal(toWorkerAnalytics({
    ...valid,
    summary: { ...valid.summary, approved: 0, rejected: 0, approval_rate_percent: null },
    trend: valid.trend.map((item) => ({ ...item, approved: 0, rejected: 0 })),
  })?.summary.approvalRatePercent, null);
});

test("date query accepts day, week and month, rejecting invalid or oversized ranges", () => {
  for (const granularity of ["day", "week", "month"]) {
    assert.equal(parseWorkerAnalyticsQuery("2026-01-01", "2026-12-31", granularity).ok, true);
  }
  assert.equal(parseWorkerAnalyticsQuery("2025-12-31", "2026-12-31", "day").ok, false);
  assert.equal(parseWorkerAnalyticsQuery("2026-12-02", "2026-12-01", "day").ok, false);
  assert.equal(parseWorkerAnalyticsQuery("2026-12-01", "2026-12-03", "year").ok, false);
});

test("invalid calendar input and malformed aggregate are rejected", () => {
  assert.equal(parseWorkerAnalyticsQuery("2026-02-30", "2026-03-01", "day").ok, false);
  assert.equal(toWorkerAnalytics({ ...valid, summary: { ...valid.summary, approved: "not-a-count" } }), null);
  assert.equal(toWorkerAnalytics({ ...valid, summary: { ...valid.summary, earned_units: "-1.00" } }), null);
});

test("approval rate must match approved divided by reviewed decisions", () => {
  assert.equal(toWorkerAnalytics({
    ...valid,
    summary: { ...valid.summary, approval_rate_percent: 33.33 },
  }), null);
});

test("trend must be ordered, unique and agree with the summary totals", () => {
  assert.equal(toWorkerAnalytics({
    ...valid,
    trend: [...valid.trend].reverse(),
  }), null);
  assert.equal(toWorkerAnalytics({
    ...valid,
    trend: [valid.trend[0], valid.trend[0], valid.trend[2]],
  }), null);
  assert.equal(toWorkerAnalytics({
    ...valid,
    trend: valid.trend.map((item, i) => i === 0 ? { ...item, submitted: 99 } : item),
  }), null);
});

test("reward history is bounded, has unique IDs and is sorted newest-first", () => {
  const duplicate = valid.earnings_history[0];
  assert.equal(toWorkerAnalytics({
    ...valid,
    earnings_history: [duplicate, duplicate],
  }), null);
  assert.equal(toWorkerAnalytics({
    ...valid,
    earnings_history: [
      duplicate,
      { ...duplicate, id: "22222222-2222-4222-8222-222222222222", created_at: "2026-12-02T09:00:00.000Z" },
    ],
  }), null);
});
