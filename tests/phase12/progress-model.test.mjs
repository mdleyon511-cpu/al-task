import test from "node:test";
import assert from "node:assert/strict";
import { toWorkerProgress } from "../../src/lib/tasks/core/progress.ts";

const taskMilestones = [
  { id: "t1", code: "tasks_1", type: "tasks_completed", name: "1 task completed", description: null, sort_order: 10, current_value: "1", threshold: "1.00", remaining: "0.00", progress_percent: 100 },
  { id: "t100", code: "tasks_100", type: "tasks_completed", name: "100 tasks completed", description: null, sort_order: 20, current_value: "1", threshold: "100.00", remaining: "99.00", progress_percent: 1 },
  { id: "t500", code: "tasks_500", type: "tasks_completed", name: "500 tasks completed", description: null, sort_order: 30, current_value: "1", threshold: "500.00", remaining: "499.00", progress_percent: 0.2 },
  { id: "t2000", code: "tasks_2000", type: "tasks_completed", name: "2,000 tasks completed", description: null, sort_order: 40, current_value: "1", threshold: "2000.00", remaining: "1999.00", progress_percent: 0.05 },
  { id: "t5000", code: "tasks_5000", type: "tasks_completed", name: "5,000 tasks completed", description: null, sort_order: 50, current_value: "1", threshold: "5000.00", remaining: "4999.00", progress_percent: 0.02 },
  { id: "t10000", code: "tasks_10000", type: "tasks_completed", name: "10,000 tasks completed", description: null, sort_order: 60, current_value: "1", threshold: "10000.00", remaining: "9999.00", progress_percent: 0.01 },
];
const earningsMilestones = [
  { id: "e1", code: "earnings_1", type: "earnings", name: "$1 earned", description: null, sort_order: 110, current_value: "0.00200000", threshold: "1.00", remaining: "0.99800000", progress_percent: 0.2 },
  { id: "e5", code: "earnings_5", type: "earnings", name: "$5 earned", description: null, sort_order: 120, current_value: "0.00200000", threshold: "5.00", remaining: "4.99800000", progress_percent: 0.04 },
  { id: "e20", code: "earnings_20", type: "earnings", name: "$20 earned", description: null, sort_order: 130, current_value: "0.00200000", threshold: "20.00", remaining: "19.99800000", progress_percent: 0.01 },
  { id: "e50", code: "earnings_50", type: "earnings", name: "$50 earned", description: null, sort_order: 140, current_value: "0.00200000", threshold: "50.00", remaining: "49.99800000", progress_percent: 0 },
  { id: "e100", code: "earnings_100", type: "earnings", name: "$100 earned", description: null, sort_order: 150, current_value: "0.00200000", threshold: "100.00", remaining: "99.99800000", progress_percent: 0 },
  { id: "e500", code: "earnings_500", type: "earnings", name: "$500 earned", description: null, sort_order: 160, current_value: "0.00200000", threshold: "500.00", remaining: "499.99800000", progress_percent: 0 },
];
const response = () => ({
  total_submitted: 3,
  approved_tasks: 1,
  rejected_tasks: 1,
  awaiting_review: 1,
  approval_rate_percent: 33.33,
  lifetime_earnings: "0.00200000",
  task_milestones: taskMilestones,
  earnings_milestones: earningsMilestones,
});

test("parses summary and both DB-driven milestone arrays", () => {
  const progress = toWorkerProgress([response()]);
  assert.ok(progress);
  assert.deepEqual(
    [progress.totalSubmitted, progress.approvedTasks, progress.rejectedTasks, progress.awaitingReview, progress.approvalRatePercent],
    [3, 1, 1, 1, 33.33],
  );
  assert.equal(progress.lifetimeEarningsUnits, 200000n);
  assert.equal(progress.taskMilestones.length, 6);
  assert.equal(progress.earningsMilestones.length, 6);
  assert.equal(progress.taskMilestones[0].progressPercent, 100);
  assert.equal(progress.taskMilestones[1].remaining, 99);
  assert.equal(progress.earningsMilestones[0].progressPercent, 0.2);
  assert.equal(progress.earningsMilestones[1].remainingUnits, 499800000n);
});

test("keeps monetary calculations exact at eight decimal places", () => {
  const row = response();
  row.lifetime_earnings = "0.00000001";
  row.earnings_milestones = earningsMilestones.map((m) => ({
    ...m,
    current_value: "0.00000001",
    remaining: (BigInt(Math.round(Number(m.threshold) * 100_000_000)) - 1n).toString(),
  }));
  // Database numeric text may be fixed-width or trimmed. Restore exact decimal notation.
  row.earnings_milestones = earningsMilestones.map((m) => {
    const thresholdUnits = BigInt(Math.round(Number(m.threshold) * 100_000_000));
    const remaining = thresholdUnits - 1n;
    const dollars = remaining / 100_000_000n;
    const cents = (remaining % 100_000_000n).toString().padStart(8, "0");
    return { ...m, current_value: "0.00000001", remaining: `${dollars}.${cents}`, progress_percent: Number((10_000n + thresholdUnits / 2n) / thresholdUnits) / 100 };
  });
  const progress = toWorkerProgress(row);
  assert.ok(progress);
  assert.equal(progress.lifetimeEarningsUnits, 1n);
  assert.equal(progress.earningsMilestones[0].currentUnits, 1n);
});

test("zero activity is a valid result and does not invent a zero approval percentage", () => {
  const row = response();
  row.total_submitted = 0;
  row.approved_tasks = 0;
  row.rejected_tasks = 0;
  row.awaiting_review = 0;
  row.approval_rate_percent = null;
  row.lifetime_earnings = "0";
  row.task_milestones = taskMilestones.map((m) => ({ ...m, current_value: "0", remaining: m.threshold, progress_percent: 0 }));
  row.earnings_milestones = earningsMilestones.map((m) => ({ ...m, current_value: "0", remaining: m.threshold, progress_percent: 0 }));
  const progress = toWorkerProgress(row);
  assert.ok(progress);
  assert.equal(progress.approvalRatePercent, null);
  assert.equal(progress.lifetimeEarningsUnits, 0n);
  assert.equal(progress.taskMilestones[0].remaining, 1);
  assert.equal(progress.earningsMilestones[0].remainingUnits, 100_000_000n);
});

test("rejects malformed, incomplete, duplicated and inconsistent API data", () => {
  assert.equal(toWorkerProgress(null), null);
  assert.equal(toWorkerProgress({ ...response(), rejected_tasks: "not-a-number" }), null);
  assert.equal(toWorkerProgress({ ...response(), approved_tasks: 2 }), null);
  assert.equal(toWorkerProgress({ ...response(), approval_rate_percent: 50 }), null);
  const noActiveTaskMilestones = response();
  noActiveTaskMilestones.task_milestones = [];
  assert.deepEqual(toWorkerProgress(noActiveTaskMilestones)?.taskMilestones, []);
  const duplicate = response();
  duplicate.task_milestones = [...taskMilestones, taskMilestones[0]];
  assert.equal(toWorkerProgress(duplicate), null);
  const badRemaining = response();
  badRemaining.earnings_milestones = earningsMilestones.map((m, i) => i === 0 ? { ...m, remaining: "1.00" } : m);
  assert.equal(toWorkerProgress(badRemaining), null);
  const badPercent = response();
  badPercent.task_milestones = taskMilestones.map((m, i) => i === 1 ? { ...m, progress_percent: 101 } : m);
  assert.equal(toWorkerProgress(badPercent), null);
  const wrongCurrent = response();
  wrongCurrent.earnings_milestones = earningsMilestones.map((m, i) => i === 0 ? { ...m, current_value: "0.00300000" } : m);
  assert.equal(toWorkerProgress(wrongCurrent), null);
});
