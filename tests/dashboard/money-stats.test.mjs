import test from "node:test";
import assert from "node:assert/strict";
import { formatUsd, sumUnits, toUnits } from "../../src/lib/dashboard/core/money.ts";
import { chartBars, summariseEarnings, summarisePending, transactionLabel, todayStart, weekWindowStart } from "../../src/lib/dashboard/core/stats.ts";

test("toUnits: numbers, strings, invalid input", () => {
  assert.equal(toUnits(0), 0n);
  assert.equal(toUnits("12.5"), 1_250_000_000n);
  assert.equal(toUnits(0.00000001), 1n);
  assert.equal(toUnits("-3.25000000"), -325_000_000n);
  for (const bad of [null, undefined, "", "abc", "1e5", NaN, Infinity, {}, [], "1,5"]) assert.equal(toUnits(bad), null, String(bad));
});

test("exact sums (no floating point drift)", () => {
  const parts = Array.from({ length: 10 }, () => toUnits(0.1));
  assert.equal(sumUnits(parts), toUnits(1));
  assert.equal(formatUsd(sumUnits(parts)), "$1.00");
});

test("formatUsd", () => {
  assert.equal(formatUsd(0n), "$0.00");
  assert.equal(formatUsd(toUnits("1234567.5")), "$1,234,567.50");
  assert.equal(formatUsd(toUnits("0.0025")), "$0.0025");
  assert.equal(formatUsd(toUnits("0.12345678")), "$0.12345678");
  assert.equal(formatUsd(toUnits("-2")), "-$2.00");
});

const NOW = new Date("2026-11-14T10:30:00Z"); // a Saturday
test("window boundaries are UTC midnights", () => {
  assert.equal(todayStart(NOW), "2026-11-14T00:00:00.000Z");
  assert.equal(weekWindowStart(NOW), "2026-11-08T00:00:00.000Z");
});

test("summariseEarnings: today, week, bucketing and skipped rows", () => {
  const rows = [
    { available_delta: "0.5", created_at: "2026-11-14T09:00:00Z" },
    { available_delta: 0.25, created_at: "2026-11-14T00:00:00Z" },
    { available_delta: "1", created_at: "2026-11-13T23:59:59Z" },
    { available_delta: "2", created_at: "2026-11-08T00:00:00Z" },
    { available_delta: "9", created_at: "2026-11-07T23:59:59Z" }, // outside window
    { available_delta: "x", created_at: "2026-11-14T09:00:00Z" }, // invalid amount
    { available_delta: "-1", created_at: "2026-11-14T09:00:00Z" }, // not a credit
    { available_delta: "1", created_at: "garbage" },
  ];
  const s = summariseEarnings(rows, NOW);
  assert.equal(s.days.length, 7);
  assert.deepEqual(s.days.map((d) => d.key), ["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14"]);
  assert.deepEqual(s.days.map((d) => d.label), ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  assert.equal(formatUsd(s.todayUnits), "$0.75");
  assert.equal(formatUsd(s.weekUnits), "$3.75");
  assert.equal(s.skipped, 4);
});

test("summariseEarnings: empty input gives zeros, 7 days", () => {
  for (const input of [[], null, undefined]) {
    const s = summariseEarnings(input, NOW);
    assert.equal(s.weekUnits, 0n); assert.equal(s.todayUnits, 0n); assert.equal(s.days.length, 7);
  }
});

test("summarisePending", () => {
  const p = summarisePending([{ reward_amount: "0.002" }, { reward_amount: 0.003 }, { reward_amount: "bad" }]);
  assert.equal(p.count, 2); assert.equal(formatUsd(p.units), "$0.005"); assert.equal(p.skipped, 1);
  assert.deepEqual(summarisePending([]), { count: 0, units: 0n, skipped: 0 });
});

test("chartBars: relative heights, minimum visible bar, all-zero", () => {
  const s = summariseEarnings([{ available_delta: "100", created_at: "2026-11-14T01:00:00Z" }, { available_delta: "0.5", created_at: "2026-11-13T01:00:00Z" }], NOW);
  const bars = chartBars(s.days);
  assert.equal(bars[6].percent, 100); assert.equal(bars[5].percent, 4); assert.equal(bars[0].percent, 0);
  assert.ok(chartBars(summariseEarnings([], NOW).days).every((b) => b.percent === 0));
});

test("transactionLabel covers the Phase 02 enum and falls back", () => {
  for (const t of ["deposit_credit", "campaign_charge", "worker_reward_credit", "withdrawal_hold", "withdrawal_payout", "withdrawal_release", "withdrawal_penalty", "admin_adjustment"])
    assert.notEqual(transactionLabel(t), "Wallet activity", t);
  assert.equal(transactionLabel("new_type"), "Wallet activity");
  assert.equal(transactionLabel(null), "Wallet activity");
});
