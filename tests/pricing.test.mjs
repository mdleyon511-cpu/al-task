import test from "node:test";
import assert from "node:assert/strict";
import { APPROVED_PRICES, computeCost, computeProCost, approvedRowUnits, MAX_CAMPAIGN_UNITS } from "../src/lib/pricing/core/pricing.ts";
import { formatUsd } from "../src/lib/dashboard/core/money.ts";

const row = (k) => APPROVED_PRICES.find((r) => r.key === k);
const ok = (r) => { assert.equal(r.ok, true); return r.value; };

test("every approved row: advertiser = worker + AL", () => {
  for (const r of APPROVED_PRICES) assert.equal(r.advertiser, r.worker + r.al, r.key);
});

test("approved table values (spec)", () => {
  const want = { like: [4, 2, 2], comment: [7, 4, 3], "x-reply": [7, 4, 3], "bluesky-reply": [7, 4, 3], "telegram-join-channel": [7, 4, 3], "vk-add-friend": [7, 4, 3], share: [13, 6, 7], "x-retweet": [13, 8, 5], "github-star": [4, 2, 2], "github-fork": [4, 2, 2], "start-bot": [5, 3, 2] };
  for (const [k, v] of Object.entries(want)) assert.deepEqual([row(k).advertiser, row(k).worker, row(k).al], v, k);
});

test("Share is not Retweet", () => {
  assert.notDeepEqual([row("share").worker, row("share").al], [row("x-retweet").worker, row("x-retweet").al]);
  assert.equal(row("share").worker, 6);
  assert.equal(row("x-retweet").worker, 8);
});

test("1,000 units cost the per-1,000 price exactly", () => {
  const b = ok(computeCost(approvedRowUnits(row("share")), 1000));
  assert.equal(formatUsd(b.total), "$13.00");
  assert.equal(formatUsd(b.workerPool), "$6.00");
  assert.equal(formatUsd(b.revenue), "$7.00");
});

test("small quantities are exact, never floating point", () => {
  const b = ok(computeCost(approvedRowUnits(row("like")), 1));
  assert.equal(b.total, 400000n);
  assert.equal(b.perTaskReward, 200000n);
  assert.equal(b.total, b.workerPool + b.revenue);
  const c = ok(computeCost(approvedRowUnits(row("x-retweet")), 333));
  assert.equal(c.total, 13n * 333n * 100000n);
  assert.equal(c.total, c.workerPool + c.revenue);
});

test("invariant total = pool + revenue for every row and many quantities", () => {
  for (const r of APPROVED_PRICES) for (const q of [1, 2, 3, 7, 99, 100, 101, 999, 1000, 4321, 9999, 10000]) {
    const b = ok(computeCost(approvedRowUnits(r), q));
    assert.equal(b.total, b.workerPool + b.revenue, `${r.key} ${q}`);
  }
});

test("limits: 0, negative, fraction, NaN, 10,001 rejected; 10,000 accepted", () => {
  const p = approvedRowUnits(row("like"));
  for (const q of [0, -1, 1.5, NaN, Infinity, "5", null]) assert.equal(computeCost(p, q).ok, false, String(q));
  assert.equal(computeCost(p, MAX_CAMPAIGN_UNITS + 1).error, "too_many");
  assert.equal(computeCost(p, MAX_CAMPAIGN_UNITS).ok, true);
});

test("inconsistent prices are refused", () => {
  assert.equal(computeCost({ advertiser: 5n, worker: 1n, al: 1n }, 10).error, "bad_price");
  assert.equal(computeCost({ advertiser: -1n, worker: -2n, al: 1n }, 10).error, "bad_price");
});

test("Pro: $5 per 100 accounts, worker $2, AL $3", () => {
  const b = ok(computeProCost(100));
  assert.equal(formatUsd(b.total), "$5.00");
  assert.equal(formatUsd(b.workerPool), "$2.00");
  assert.equal(formatUsd(b.revenue), "$3.00");
  assert.equal(formatUsd(ok(computeProCost(1000)).total), "$50.00");
  assert.equal(computeProCost(150).error, "not_whole_pack");
  assert.equal(computeProCost(10100).error, "too_many");
});
