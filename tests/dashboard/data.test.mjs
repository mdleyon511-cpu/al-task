import test from "node:test";
import assert from "node:assert/strict";
import {
  loadAdvertiserOverview, loadEarnings, loadPending, loadProfile, loadRecentActivity, loadWallet, loadWorkerDashboard,
  EARNINGS_ROW_LIMIT, RECENT_LIMIT,
} from "../../src/lib/dashboard/core/data.ts";
import { formatUsd } from "../../src/lib/dashboard/core/money.ts";
import { mockDb, ME, OTHER } from "./helpers.mjs";

const NOW = new Date("2026-11-14T10:00:00Z");
const world = () => ({
  profiles: [
    { id: ME, username: "leyon_w", country: "Bangladesh", city: "Dhaka", avatar_url: null, account_status: "active" },
    { id: OTHER, username: "someone_else", country: "X", city: "Y", account_status: "active" },
  ],
  wallets: [
    { user_id: ME, available_balance: "12.5", reserved_balance: "2", total_earned: "20", total_withdrawn: "5.5" },
    { user_id: OTHER, available_balance: "999", reserved_balance: "0", total_earned: "999", total_withdrawn: "999" },
  ],
  wallet_transactions: [
    { id: "t1", user_id: ME, transaction_type: "worker_reward_credit", available_delta: "0.5", reserved_delta: "0", created_at: "2026-11-14T08:00:00Z" },
    { id: "t2", user_id: ME, transaction_type: "worker_reward_credit", available_delta: "1", reserved_delta: "0", created_at: "2026-11-12T08:00:00Z" },
    { id: "t3", user_id: ME, transaction_type: "deposit_credit", available_delta: "50", reserved_delta: "0", created_at: "2026-11-14T07:00:00Z" },
    { id: "t4", user_id: ME, transaction_type: "withdrawal_payout", available_delta: "0", reserved_delta: "-2", created_at: "2026-11-01T07:00:00Z" },
    { id: "o1", user_id: OTHER, transaction_type: "worker_reward_credit", available_delta: "500", reserved_delta: "0", created_at: "2026-11-14T08:00:00Z" },
  ],
  task_submissions: [
    { worker_id: ME, status: "pending", reward_amount: "0.002" },
    { worker_id: ME, status: "in_queue", reward_amount: "0.003" },
    { worker_id: ME, status: "paid", reward_amount: "0.004" },
    { worker_id: ME, status: "rejected", reward_amount: "0.005" },
    { worker_id: OTHER, status: "pending", reward_amount: "77" },
  ],
});

// ---- 1. authenticated dashboard gets real data
test("worker dashboard loads real values for the signed-in user", async () => {
  const { db } = mockDb(world());
  const d = await loadWorkerDashboard(db, ME, NOW);
  assert.equal(d.profile.status, "ok"); assert.equal(d.profile.data.username, "leyon_w");
  assert.equal(formatUsd(d.wallet.data.available), "$12.50");
  assert.equal(formatUsd(d.wallet.data.reserved), "$2.00");
  assert.equal(formatUsd(d.wallet.data.withdrawn), "$5.50");     // "Paid Out" = completed withdrawals
  assert.equal(formatUsd(d.earnings.data.todayUnits), "$0.50");
  assert.equal(formatUsd(d.earnings.data.weekUnits), "$1.50");   // deposit is NOT an earning
  assert.equal(d.pending.data.count, 2);                          // paid / rejected are not pending
  assert.equal(formatUsd(d.pending.data.units), "$0.005");
  assert.deepEqual(d.recent.data.map((r) => r.id), ["t1", "t3", "t2", "t4"]);
  assert.equal(formatUsd(d.recent.data.find((r) => r.id === "t4").units), "-$2.00"); // payout shows the reserved movement
});

// ---- 5. stats are scoped to the signed-in user
test("every query carries an owner filter and no other user's data appears", async () => {
  const { db, log } = mockDb(world());
  const d = await loadWorkerDashboard(db, ME, NOW);
  const owner = { profiles: "id", wallets: "user_id", wallet_transactions: "user_id", task_submissions: "worker_id" };
  assert.ok(log.length >= 5);
  for (const q of log) assert.ok(q.filters.some((f) => f.op === "eq" && f.col === owner[q.table] && f.val === ME), `${q.table} lacks owner filter`);
  const blob = JSON.stringify(d, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  for (const leak of ["someone_else", "999", "77", "500", "o1"]) assert.ok(!blob.includes(`"${leak}"`) && !blob.includes(`:${leak}`), `leaked ${leak}`);
  // same data viewed as the other user is a different result
  const other = await loadWorkerDashboard(mockDb(world()).db, OTHER, NOW);
  assert.equal(formatUsd(other.wallet.data.available), "$999.00");
  assert.equal(formatUsd(other.earnings.data.todayUnits), "$500.00");
});

test("queries are read-only and select only the needed columns", async () => {
  const { db, log } = mockDb(world());
  await loadWorkerDashboard(db, ME, NOW);
  for (const q of log) { assert.ok(q.columns && q.columns !== "*", q.table); }
  assert.ok(!log.some((q) => /proof_screenshot_path|metadata|idempotency|description/.test(q.columns)));
  const e = log.find((q) => q.table === "wallet_transactions" && q.filters.some((f) => f.op === "gte"));
  assert.ok(e.filters.some((f) => f.op === "eq" && f.col === "transaction_type" && f.val === "worker_reward_credit"));
  assert.equal(e.limit, EARNINGS_ROW_LIMIT);
  assert.equal(log.find((q) => q.table === "wallet_transactions" && q.limit === RECENT_LIMIT).limit, RECENT_LIMIT);
});

// ---- 6. empty wallet state
test("no wallet row -> ok with null (empty state); zero balances are valid numbers", async () => {
  const w = await loadWallet(mockDb({ wallets: [] }).db, ME);
  assert.deepEqual(w, { status: "ok", data: null });
  const z = await loadWallet(mockDb({ wallets: [{ user_id: ME, available_balance: 0, reserved_balance: 0, total_earned: 0, total_withdrawn: 0 }] }).db, ME);
  assert.equal(formatUsd(z.data.available), "$0.00");
});

test("corrupt wallet amounts are an error, never silently zero", async () => {
  const w = await loadWallet(mockDb({ wallets: [{ user_id: ME, available_balance: "NaN", reserved_balance: 0, total_earned: 0, total_withdrawn: 0 }] }).db, ME);
  assert.equal(w.status, "error");
});

// ---- 7. empty earnings state
test("no transactions/submissions -> zeros and empty lists, not errors", async () => {
  const d = await loadWorkerDashboard(mockDb({ profiles: [], wallets: [], wallet_transactions: [], task_submissions: [] }).db, ME, NOW);
  assert.equal(d.profile.data, null);
  assert.equal(d.wallet.data, null);
  assert.equal(d.earnings.data.weekUnits, 0n); assert.equal(d.earnings.data.todayUnits, 0n); assert.equal(d.earnings.data.days.length, 7);
  assert.equal(d.pending.data.count, 0);
  assert.deepEqual(d.recent.data, []);
});

// ---- 8. error states
test("a failing section reports a generic error; the others still load", async () => {
  for (const table of ["profiles", "wallets", "wallet_transactions", "task_submissions"]) {
    const d = await loadWorkerDashboard(mockDb(world(), { errorOn: table }).db, ME, NOW);
    const statuses = Object.values(d).map((s) => s.status);
    assert.ok(statuses.includes("error"), table);
    assert.ok(statuses.includes("ok"), table);
    assert.ok(!JSON.stringify(d, (_, v) => (typeof v === "bigint" ? "0" : v)).includes("secret db detail"), "raw DB text must not reach the UI");
  }
  const thrown = await loadWorkerDashboard(mockDb(world(), { throwOn: "wallets" }).db, ME, NOW);
  assert.equal(thrown.wallet.status, "error");
  assert.match(thrown.wallet.message, /could not be loaded/);
});

test("row limits are flagged as truncated", async () => {
  const rows = Array.from({ length: EARNINGS_ROW_LIMIT + 10 }, (_, i) => ({ id: "r" + i, user_id: ME, transaction_type: "worker_reward_credit", available_delta: "0.001", reserved_delta: "0", created_at: "2026-11-14T08:00:00Z" }));
  const e = await loadEarnings(mockDb({ wallet_transactions: rows }).db, ME, NOW);
  assert.equal(e.data.truncated, true);
  const small = await loadEarnings(mockDb({ wallet_transactions: rows.slice(0, 3) }).db, ME, NOW);
  assert.equal(small.data.truncated, false);
});

test("advertiser overview reads only profile + wallet", async () => {
  const { db, log } = mockDb(world());
  const o = await loadAdvertiserOverview(db, ME);
  assert.deepEqual(log.map((q) => q.table).sort(), ["profiles", "wallets"]);
  assert.equal(formatUsd(o.wallet.data.available), "$12.50");
});

test("profile loader tolerates missing profile and maps fields", async () => {
  const p = await loadProfile(mockDb(world()).db, ME);
  assert.equal(p.data.city, "Dhaka"); assert.equal(p.data.accountStatus, "active");
  assert.equal((await loadProfile(mockDb({ profiles: [] }).db, ME)).data, null);
});
