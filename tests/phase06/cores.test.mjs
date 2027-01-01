import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { approvalRate, formatRate, parseTaskFilters, EMPTY_TASKS_TEXT, toWorkerStats, filtersToArgs, statusLabel, REPORT_CATEGORIES } from "../../src/lib/tasks/core/model.ts";
import { reserveTaskFlow, cancelTaskFlow, reportTaskFlow, submitTaskFlow } from "../../src/lib/tasks/core/flows.ts";
import { buildNetworkCards, quoteFor, parseQuantity, validateTargetUrl, viewLabel } from "../../src/lib/campaigns/core/model.ts";
import { launchCampaignFlow, cancelCampaignFlow, createProRequestFlow } from "../../src/lib/campaigns/core/flows.ts";
import { validateDepositAmount, validateTxHash, previewWithdrawal, parseUsdCents, QUICK_AMOUNTS } from "../../src/lib/wallet/core/model.ts";
import { isValidTronAddress, validateWithdrawalAddress } from "../../src/lib/wallet/core/address.ts";
import { addFundsFlow, requestQuoteFlow, withdrawFlow, requiredAssetUnits } from "../../src/lib/wallet/core/flows.ts";
import { NETWORKS } from "../../src/lib/networks/core/catalog.ts";
import { APPROVED_PRICES } from "../../src/lib/pricing/core/pricing.ts";
import { png } from "../verification/helpers.mjs";

const U = "11111111-1111-4111-8111-111111111111", C = "22222222-2222-4222-8222-222222222222", R = "33333333-3333-4333-8333-333333333333";
const okLimiter = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
const rec = (impl = () => ({ data: null, error: null })) => { const calls = []; return { calls, client: { rpc: async (fn, args) => { calls.push({ fn, args }); return impl(fn, args); } } }; };
const base = (extra = {}) => ({ user: { id: U, emailConfirmed: true, accountActive: true }, limiter: okLimiter, ip: null, ...extra });

test("approval rate = approved / total submitted, null when nothing submitted", () => {
  assert.equal(approvalRate(3, 4), 75); assert.equal(approvalRate(1, 3), 33.3); assert.equal(approvalRate(2, 3), 66.7);
  assert.equal(approvalRate(0, 5), 0); assert.equal(approvalRate(5, 5), 100);
  assert.equal(approvalRate(0, 0), null); assert.equal(approvalRate(6, 5), null); assert.equal(approvalRate(-1, 5), null);
  assert.equal(formatRate(null), "—"); assert.equal(formatRate(75), "75%"); assert.equal(formatRate(33.3), "33.3%");
  const s = toWorkerStats([{ total_submitted: "10", approved: 7, rejected: 2, awaiting_review: 1, approval_rate_percent: 70 }]);
  assert.deepEqual([s.totalSubmitted, s.approved, s.ratePercent], [10, 7, 70]);
  assert.equal(toWorkerStats([]).ratePercent, null);
});
test("empty state text is exact; statuses labelled", () => {
  assert.equal(EMPTY_TASKS_TEXT, "No task available at this time");
  assert.deepEqual(["in_progress", "in_queue", "pending", "approved", "rejected", "paid"].map(statusLabel), ["In Progress", "In Queue", "Pending", "Approved", "Rejected", "Approved"]);
});
test("task filters: unknown network / hostile search / bad page are dropped", () => {
  const f = parseTaskFilters({ network: "nope", service: "like", q: "  a%b_c\n ", page: "-3" }, ["instagram"]);
  assert.deepEqual(f, { network: null, category: "like", q: "abc", page: 1 });
  assert.equal(parseTaskFilters({ network: "instagram", page: "2" }, ["instagram"]).network, "instagram");
  assert.deepEqual(filtersToArgs({ network: "instagram", category: null, q: "x", page: 3 }), { p_network_slug: "instagram", p_category: null, p_search: "x", p_limit: 20, p_offset: 40 });
});
test("task flows: ids come from the session, bad ids never reach the database, errors are mapped", async () => {
  const r = rec(() => ({ data: R, error: null }));
  assert.equal((await reserveTaskFlow({ ...base(), client: r.client }, { campaignId: "x" })).status, "error"); assert.equal(r.calls.length, 0);
  const s = await reserveTaskFlow({ ...base(), client: r.client }, { campaignId: C }); assert.equal(s.status, "success"); assert.deepEqual(r.calls[0].args, { p_campaign_id: C });
  const bad = rec(() => ({ data: null, error: { message: "verified_network_account_required" } }));
  assert.match((await reserveTaskFlow({ ...base(), client: bad.client }, { campaignId: C })).message, /verified account/);
  const secret = rec(() => ({ data: null, error: { message: "relation secret_table does not exist" } }));
  assert.equal((await reserveTaskFlow({ ...base(), client: secret.client }, { campaignId: C })).message, "Something went wrong. Please try again.");
  assert.equal((await reserveTaskFlow({ ...base({ user: null }), client: r.client }, { campaignId: C })).status, "error");
  assert.equal((await cancelTaskFlow({ ...base(), client: r.client }, { reservationId: R })).status, "success");
});
test("report flow: category allow-list, details length, one report per worker is a database rule mapped to a sentence", async () => {
  const r = rec();
  assert.equal((await reportTaskFlow({ ...base(), client: r.client }, { campaignId: C, category: "hack" })).status, "error");
  assert.equal((await reportTaskFlow({ ...base(), client: r.client }, { campaignId: C, category: "other", details: "x".repeat(1001) })).status, "error");
  assert.equal(r.calls.length, 0);
  assert.equal((await reportTaskFlow({ ...base(), client: r.client }, { campaignId: C, category: REPORT_CATEGORIES[0].value })).status, "success");
  const dup = rec(() => ({ data: null, error: { message: "already_reported" } }));
  assert.equal((await reportTaskFlow({ ...base(), client: dup.client }, { campaignId: C, category: "other" })).message, "You already reported this task.");
});
test("submit flow: proof is validated, stored under the SESSION user's folder, removed again if the database refuses", async () => {
  const files = new Map(); const storage = { upload: async (p, b) => (files.set(p, b), true), remove: async (p) => void files.delete(p) };
  const good = rec(() => ({ data: R, error: null }));
  const o = await submitTaskFlow({ ...base({ storage }), client: good.client, uuid: () => "fixed" }, { reservationId: R, file: { bytes: png(300, 300, { salt: 1 }) }, note: " done " });
  assert.equal(o.status, "success"); assert.equal(good.calls[0].args.p_proof_screenshot_path, `${U}/${R}/fixed.png`); assert.equal(good.calls[0].args.p_proof_note, "done");
  assert.equal(files.size, 1);
  files.clear();
  const bad = rec(() => ({ data: null, error: { message: "proof_screenshot_already_used" } }));
  const e = await submitTaskFlow({ ...base({ storage }), client: bad.client }, { reservationId: R, file: { bytes: png(300, 300, { salt: 2 }) } });
  assert.equal(e.status, "error"); assert.equal(files.size, 0, "orphan proof removed");
  assert.equal((await submitTaskFlow({ ...base({ storage }), client: good.client }, { reservationId: R, file: { bytes: new TextEncoder().encode("<script>") } })).status, "error");
  assert.equal((await submitTaskFlow({ ...base({ storage }), client: good.client }, { reservationId: R, file: null })).status, "error");
});

test("submit flow: suspended account is denied before the service-role proof upload or submit RPC", async () => {
  let uploads = 0;
  const calls = rec();
  const storage = {
    upload: async () => { uploads++; return true; },
    remove: async () => {},
  };
  const suspended = base({
    user: { id: U, emailConfirmed: true, accountActive: false },
    storage,
  });
  const result = await submitTaskFlow({ ...suspended, client: calls.client }, {
    reservationId: R,
    file: { bytes: png(300, 300) },
  });
  assert.equal(result.status, "error");
  assert.match(result.message, /account cannot do this right now/i);
  assert.equal(uploads, 0, "inactive account must not call the service-role Storage uploader");
  assert.equal(calls.calls.length, 0, "inactive account must not call submit_task");
});

// ---- campaigns ----
const NET = (slug, enabled = true) => ({ id: "net-" + slug, slug, name: slug, is_enabled: enabled });
const SV = (slug, name, extra = {}) => ({ id: `${slug}-${name}`, network_id: "net-" + slug, service_name: name, service_slug: name.toLowerCase(), service_category: name.toLowerCase(), advertiser_price_per_1000: "4.0000", worker_reward_per_1000: "2.0000", platform_commission_per_1000: "2.0000", is_enabled: true, ...extra });
test("campaign network cards: approved order, search, View N Services, disabled hidden", () => {
  const nets = NETWORKS.map((n) => NET(n.slug)); nets.reverse();
  const cards = buildNetworkCards(nets, [SV("instagram", "Like"), SV("instagram", "Comment"), SV("github", "Star"), SV("github", "Fork", { is_enabled: false })]);
  assert.deepEqual(cards.map((c) => c.slug), NETWORKS.map((n) => n.slug));
  assert.equal(cards[0].viewLabel, "View 2 Services"); assert.equal(cards.find((c) => c.slug === "github").serviceCount, 1);
  assert.equal(cards.find((c) => c.slug === "youtube").viewLabel, null); assert.equal(viewLabel(0), null);
  assert.deepEqual(buildNetworkCards(nets, [], "twit").map((c) => c.slug), ["x-twitter"]);
  assert.deepEqual(buildNetworkCards(nets, [], "ig").map((c) => c.slug), ["instagram"]);
  assert.equal(buildNetworkCards([NET("instagram", false)], []).length, 0);
});
test("quote + quantity + URL rules", () => {
  assert.equal(parseQuantity("10000"), 10000); assert.equal(parseQuantity("10001"), null); assert.equal(parseQuantity("0"), null); assert.equal(parseQuantity("1.5"), null); assert.equal(parseQuantity("-1"), null); assert.equal(parseQuantity(" 7 "), 7);
  const q = quoteFor(SV("x", "Like"), 1000); assert.equal(q.value.breakdown.total, 400000000n);
  assert.equal(quoteFor(SV("x", "Like", { advertiser_price_per_1000: "5.0000" }), 10).ok, false);
  assert.equal(validateTargetUrl("https://www.instagram.com/p/abc/", "instagram").ok, true);
  for (const bad of ["http://instagram.com/p/x", "https://instagram.com.evil.test/p", "https://evil.test/instagram.com", "javascript:alert(1)", "https://user:pw@instagram.com/x", "https://instagram.com:8080/x", "", "https://instagram.com/a b"]) assert.equal(validateTargetUrl(bad, "instagram").ok, false, bad);
  assert.equal(validateTargetUrl("https://youtu.be/abc", "youtube").ok, true); assert.equal(validateTargetUrl("https://discord.gg/abc", "discord").ok, true);
});
const svcRead = (row, slug = "instagram") => ({ from: (t) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: t === "services" ? row : { slug }, error: null }) }) }) }) });
test("launch flow: validates before the database, passes the idempotency id, never sends a price or user id", async () => {
  const r = rec(() => ({ data: R, error: null }));
  const d = { ...base(), client: r.client, read: svcRead(SV("instagram", "Like", { id: C })) };
  assert.equal((await launchCampaignFlow(d, { serviceId: C, targetUrl: "https://instagram.com/p/x", quantity: "1000", requestId: R, confirm: "on" })).status, "success");
  assert.deepEqual(Object.keys(r.calls[0].args).sort(), ["p_city", "p_country_code", "p_gender", "p_quantity", "p_request_id", "p_service_id", "p_target_url"]);
  assert.equal(r.calls[0].args.p_request_id, R);
  const o = await launchCampaignFlow(d, { serviceId: C, targetUrl: "https://instagram.com/p/x", quantity: "1000", requestId: R, confirm: "on" });
  assert.match(o.message, /\$4\.00/);
  const n = r.calls.length;
  for (const bad of [{ quantity: "10001" }, { confirm: undefined }, { targetUrl: "https://evil.test/x" }, { requestId: "no" }]) {
    const res = await launchCampaignFlow(d, { serviceId: C, targetUrl: "https://instagram.com/p/x", quantity: "1000", requestId: R, confirm: "on", ...bad }); assert.equal(res.status, "error");
  }
  assert.equal(r.calls.length, n, "no database call for invalid input");
  const low = rec(() => ({ data: null, error: { message: "insufficient_balance" } }));
  assert.match((await launchCampaignFlow({ ...d, client: low.client }, { serviceId: C, targetUrl: "https://instagram.com/p/x", quantity: "5", requestId: R, confirm: true })).message, /Add funds/);
});
test("cancel flow requires explicit confirmation (non-refundable)", async () => {
  const r = rec();
  assert.equal((await cancelCampaignFlow({ ...base(), client: r.client, read: {} }, { campaignId: C })).status, "error"); assert.equal(r.calls.length, 0);
  const o = await cancelCampaignFlow({ ...base(), client: r.client, read: {} }, { campaignId: C, confirm: "on" }); assert.match(o.message, /No refund/);
});
test("Pro request: categories, packs of 100, no reward field, charged only on approval", async () => {
  const r = rec(() => ({ data: R, error: null }));
  const d = { ...base(), client: r.client, read: {} };
  const good = { category: "instagram", title: "Report accounts", description: "Please report these accounts", proofRequirements: "Screenshot of report", targetUrl: "https://instagram.com/bad", quantity: "200", requestId: R };
  const o = await createProRequestFlow(d, good); assert.equal(o.status, "success"); assert.match(o.message, /\$10\.00/); assert.match(o.message, /only if an Admin approves/);
  assert.ok(!Object.keys(r.calls[0].args).some((k) => /reward|price|worker/.test(k)));
  for (const bad of [{ category: "survey" }, { quantity: "150" }, { quantity: "10100" }, { title: "ab" }, { targetUrl: "javascript:x" }]) assert.equal((await createProRequestFlow(d, { ...good, ...bad })).status, "error");
  assert.equal((await createProRequestFlow(d, { ...good, category: "android_app_download", targetUrl: "https://play.google.com/store/apps/details?id=x" })).status, "success");
});

// ---- wallet ----
const M = (o = {}) => ({ id: C, code: "usdt_bep20", asset: "USDT", blockchain_network: "BSC", display_name: "x", deposit_address: "0xabc", min_amount: "5.00", max_amount: "500.00", network_fee: "0", is_enabled: true, withdrawal_enabled: true, withdrawal_min_gross: "3.00", withdrawal_network_fee: "0.4000", ...o });
test("deposit amount: $5-$500, 2 decimals, quick amounts, method cannot widen the window", () => {
  assert.deepEqual(QUICK_AMOUNTS, [5, 10, 50, 100, 250, 500]);
  for (const a of ["5", "5.00", "$10", "500", "123.45"]) assert.equal(validateDepositAmount(a, M()).ok, true, a);
  for (const a of ["4.99", "500.01", "0", "-5", "abc", "1e3", "5.123", "", null, "NaN"]) assert.equal(validateDepositAmount(a, M()).ok, false, String(a));
  assert.equal(validateDepositAmount("600", M({ max_amount: "9999" })).ok, false);
  assert.equal(validateDepositAmount("20", M({ min_amount: "25" })).ok, false);
  assert.equal(parseUsdCents("12.5"), 1250n);
});
test("tx hash and withdrawal address validation per network; TRON checksum", () => {
  assert.equal(validateTxHash("0x" + "a".repeat(64), "usdt_bep20").ok, true); assert.equal(validateTxHash("a".repeat(64), "usdt_bep20").ok, false);
  assert.equal(validateTxHash("a".repeat(64), "usdt_trc20").ok, true); assert.equal(validateTxHash("", "usdt_trc20").ok, false); assert.equal(validateTxHash("a'; drop", "trx_tron").ok, false);
  assert.equal(isValidTronAddress("TLyqzVGLV1srkB7dToTAEqgDSfPtXRJZYH"), true);
  assert.equal(isValidTronAddress("TLyqzVGLV1srkB7dToTAEqgDSfPtXRJZYX"), false);
  assert.equal(validateWithdrawalAddress("0x" + "1".repeat(40), "usdt_bep20").ok, true); assert.equal(validateWithdrawalAddress("0x12", "usdt_bep20").ok, false);
  assert.equal(validateWithdrawalAddress("TLyqzVGLV1srkB7dToTAEqgDSfPtXRJZYH", "usdt_bep20").ok, false);
  assert.equal(validateWithdrawalAddress("x", "trx_tron").ok, false);
});
test("withdrawal preview: BEP20 min $3, TRC20 min $5, fee deducted, platform fee $0", () => {
  const bep = M(), trc = M({ code: "usdt_trc20", withdrawal_min_gross: "5.00", withdrawal_network_fee: "1.0000" });
  assert.equal(previewWithdrawal(bep, "2.99").ok, false); assert.equal(previewWithdrawal(bep, "3").ok, true);
  assert.equal(previewWithdrawal(trc, "4.99").ok, false); assert.equal(previewWithdrawal(trc, "5").ok, true);
  assert.deepEqual(previewWithdrawal(trc, "10").value, { gross: 1000000000n, fee: 100000000n, net: 900000000n });
  assert.equal(previewWithdrawal(M({ withdrawal_min_gross: "0.50", withdrawal_network_fee: "1.0000" }), "1").ok, false);
});
const wRead = (row) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }) });
test("add funds flow: hash required, TRX needs a quote id, nothing hardcoded, request stays pending", async () => {
  const r = rec(() => ({ data: R, error: null }));
  const d = (row) => ({ ...base(), client: r.client, read: wRead(row) });
  const h = "0x" + "b".repeat(64);
  assert.equal((await addFundsFlow(d(M()), { methodId: C, amount: "50", txHash: h })).status, "success");
  assert.deepEqual(r.calls[0].args, { p_payment_method_id: C, p_amount_usd: "50.00", p_tx_hash: h, p_quote_id: null, p_screenshot_path: null, p_note: null });
  assert.equal((await addFundsFlow(d(M()), { methodId: C, amount: "50", txHash: "" })).status, "error");
  assert.equal((await addFundsFlow(d(M({ is_enabled: false })), { methodId: C, amount: "50", txHash: h })).status, "error");
  assert.equal((await addFundsFlow(d(M({ deposit_address: null })), { methodId: C, amount: "50", txHash: h })).status, "error", "no address configured by the Admin -> unavailable");
  const trx = M({ code: "trx_tron", asset: "TRX" }); const th = "c".repeat(64);
  assert.equal((await addFundsFlow(d(trx), { methodId: C, amount: "50", txHash: th })).status, "error");
  assert.equal((await addFundsFlow(d(trx), { methodId: C, amount: "50", txHash: th, quoteId: R })).status, "success");
  assert.match((await addFundsFlow(d(M()), { methodId: C, amount: "50", txHash: h })).message, /Admin verifies/);
});
test("TRX quote: live rate injected, recorded with expiry, rounded UP, refused when the source is down", async () => {
  assert.equal(requiredAssetUnits(5000000000n, 25000000n), 20000000000n);
  assert.equal(requiredAssetUnits(100n, 3n), 3333333334n);
  const rows = []; const quotes = { insert: async (row) => (rows.push(row), { data: [{ id: R }], error: null }) };
  const rates = { usdPerUnit: async () => ({ rate: "0.25", source: "test-source" }) };
  const o = await requestQuoteFlow({ ...base(), client: rec().client, read: wRead(M({ code: "trx_tron", asset: "TRX" })), rates, quotes, now: () => new Date("2026-11-26T00:00:00Z") }, { methodId: C, amount: "50" });
  assert.equal(o.status, "success"); assert.equal(o.data.requiredAmount, "200.00000000");
  assert.deepEqual([rows[0].usd_amount, rows[0].rate_usd, rows[0].rate_source, rows[0].expires_at], ["50.00", "0.25000000", "test-source", "2026-11-26T00:10:00.000Z"]);
  const down = await requestQuoteFlow({ ...base(), client: rec().client, read: wRead(M({ code: "trx_tron", asset: "TRX" })), rates: { usdPerUnit: async () => null }, quotes }, { methodId: C, amount: "50" });
  assert.equal(down.status, "error"); assert.equal(rows.length, 1);
  assert.equal((await requestQuoteFlow({ ...base(), client: rec().client, read: wRead(M()), rates, quotes }, { methodId: C, amount: "50" })).status, "error", "only TRX methods get quotes");
  assert.equal((await requestQuoteFlow({ ...base(), client: rec().client, read: wRead(M({ code: "trx_tron", asset: "TRX" })), rates: { usdPerUnit: async () => ({ rate: "0", source: "x" }) }, quotes }, { methodId: C, amount: "50" })).status, "error");
});
test("withdraw flow", async () => {
  const r = rec(() => ({ data: R, error: null }));
  const d = { ...base(), client: r.client, read: wRead(M()) };
  const addr = "0x" + "1".repeat(40);
  const o = await withdrawFlow(d, { methodId: C, amount: "10", address: addr, requestId: R }); assert.equal(o.status, "success"); assert.match(o.message, /\$9\.60/);
  assert.deepEqual(r.calls[0].args, { p_payment_method_id: C, p_amount_gross: "10.00", p_destination_address: addr, p_request_id: R });
  assert.equal((await withdrawFlow(d, { methodId: C, amount: "2", address: addr, requestId: R })).status, "error");
  assert.equal((await withdrawFlow({ ...d, read: wRead(M({ withdrawal_enabled: false })) }, { methodId: C, amount: "10", address: addr, requestId: R })).status, "error");
  assert.equal((await withdrawFlow(d, { methodId: C, amount: "10", address: "nope", requestId: R })).status, "error");
});

test("seed prices equal the approved table (parsed from the SQL file, not retyped)", () => {
  const sql = readFileSync("supabase/seed/phase06_required_services_seed.sql", "utf8");
  const rows = [...sql.matchAll(/\('([a-z-]+)',\s*'([^']+)',\s*'([a-z-]+)',\s*'([a-z]+)',\s*(\d+),\s*(\d+),/g)];
  assert.ok(rows.length >= 7, "seed rows found: " + rows.length);
  const byLabel = Object.fromEntries(APPROVED_PRICES.map((p) => [p.key, p]));
  const expect = { "x-twitter/reply": "x-reply", "bluesky/reply": "bluesky-reply", "telegram/join-channel": "telegram-join-channel", "vk/add-friend": "vk-add-friend", "x-twitter/retweet": "x-retweet", "github/star": "github-star", "github/fork": "github-fork" };
  const seen = new Set();
  for (const m of rows) {
    const key = expect[`${m[1]}/${m[3]}`]; assert.ok(key, `unexpected service ${m[1]}/${m[3]}`);
    const p = byLabel[key]; assert.deepEqual([Number(m[5]), Number(m[6]), Number(m[5]) - Number(m[6])], [p.advertiser, p.worker, p.al], key); seen.add(key);
  }
  assert.equal(seen.size, 7);
});
