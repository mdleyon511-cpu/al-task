import test from "node:test";
import assert from "node:assert/strict";
import { toAchievementHistory } from "../../src/lib/tasks/core/achievements.ts";

const earned = {
  user_achievement_id: "history-1",
  achievement_id: "achievement-1",
  code: "tasks_1",
  achievement_type: "tasks_completed",
  threshold: "1.00",
  name: "First task",
  description: null,
  sort_order: 10,
  status: "earned",
  earned_at: "2026-12-18T10:00:00.000Z",
  revoked_at: null,
};
const revoked = {
  ...earned,
  user_achievement_id: "history-2",
  achievement_id: "achievement-2",
  code: "earnings_5",
  achievement_type: "earnings",
  threshold: "5.00",
  name: "Five dollars earned",
  description: "A historic award",
  sort_order: 20,
  status: "revoked",
  earned_at: "2026-12-17T10:00:00.000Z",
  revoked_at: "2026-12-19T10:00:00.000Z",
};

test("parses earned and revoked history while keeping thresholds exact", () => {
  const history = toAchievementHistory([earned, revoked]);
  assert.ok(history);
  assert.equal(history.length, 2);
  assert.equal(history[0].status, "earned");
  assert.equal(history[0].thresholdUnits, 100_000_000n);
  assert.equal(history[1].status, "revoked");
  assert.equal(history[1].thresholdUnits, 500_000_000n);
  assert.equal(history[1].revokedAt, revoked.revoked_at);
  assert.equal(history[1].description, "A historic award");
});

test("accepts an empty history and nullable descriptions", () => {
  assert.deepEqual(toAchievementHistory([]), []);
  assert.equal(toAchievementHistory([{ ...earned, description: null }])?.[0].description, null);
});

test("rejects non-array, malformed, unknown and inconsistent status data", () => {
  assert.equal(toAchievementHistory(null), null);
  assert.equal(toAchievementHistory([null]), null);
  assert.equal(toAchievementHistory([{ ...earned, status: "pending" }]), null);
  assert.equal(toAchievementHistory([{ ...earned, status: "revoked" }]), null);
  assert.equal(toAchievementHistory([{ ...revoked, revoked_at: null }]), null);
  assert.equal(toAchievementHistory([{ ...earned, threshold: "0" }]), null);
  assert.equal(toAchievementHistory([{ ...earned, earned_at: "not-a-date" }]), null);
  assert.equal(toAchievementHistory([{ ...earned, achievement_type: "withdrawal" }]), null);
});

test("rejects duplicate history or definition IDs", () => {
  assert.equal(toAchievementHistory([earned, { ...earned, user_achievement_id: "history-2" }]), null);
  assert.equal(toAchievementHistory([earned, { ...earned, achievement_id: "achievement-2" }]), null);
});

test("rejects invalid sort order and non-text identity fields", () => {
  assert.equal(toAchievementHistory([{ ...earned, sort_order: -1 }]), null);
  assert.equal(toAchievementHistory([{ ...earned, code: "" }]), null);
  assert.equal(toAchievementHistory([{ ...earned, description: 12 }]), null);
});
