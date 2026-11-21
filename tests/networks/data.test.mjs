// D. Ownership at the read side: loaders only return / request the signed-in user's rows and safe columns.
import test from "node:test";
import assert from "node:assert/strict";
import { ACCOUNT_COLUMNS, EVENT_COLUMNS, NETWORK_COLUMNS, loadMyAccounts, loadMyEvents, loadNetworkAccounts, loadNetworks } from "../../src/lib/networks/core/data.ts";
import { ME, OTHER, mockDb } from "./helpers.mjs";

const T = "2026-11-10T10:00:00Z";
const acc = (id, user_id, status = "pending") => ({ id, user_id, network_id: "n1", account_username: "u_" + id, account_url: null, status, verified_at: null, unlinked_at: null, created_at: T, updated_at: T });

test("D1 accounts: only the signed-in user's rows come back, and the query filters by owner", async () => {
  const { db, log } = mockDb({ user_network_accounts: [acc("a1", ME), acc("a2", OTHER), acc("a3", ME, "rejected")] });
  const r = await loadMyAccounts(db, ME);
  assert.equal(r.status, "ok");
  assert.deepEqual(r.data.map((x) => x.id).sort(), ["a1", "a3"]);
  assert.ok(log[0].filters.some((f) => f.col === "user_id" && f.val === ME));
});
test("D2 events: owner filter present, other users' history never returned", async () => {
  const ev = (id, user_id) => ({ id, user_id, user_network_account_id: "a1", action: "submitted", previous_status: null, new_status: "pending", created_at: T });
  const { db, log } = mockDb({ network_account_events: [ev("e1", ME), ev("e2", OTHER)] });
  const r = await loadMyEvents(db, ME);
  assert.deepEqual(r.data.map((x) => x.id), ["e1"]);
  assert.ok(log[0].filters.some((f) => f.col === "user_id" && f.val === ME));
});
test("D3 only safe columns are requested: no admin notes, reviewer ids, code hashes, actor ids, evidence, normalized identifiers", () => {
  const all = [NETWORK_COLUMNS, ACCOUNT_COLUMNS, EVENT_COLUMNS].join(",");
  for (const forbidden of ["review_note", "reviewed_by", "code_hash", "actor_id", "actor_type", "normalized_identifier", "screenshot", "observed_identifier", "evidence", "user_id", "*"]) assert.ok(!all.split(",").includes(forbidden), forbidden);
});
test("D4 networks: loads the catalog rows; rows without id / slug are skipped", async () => {
  const { db } = mockDb({ networks: [{ id: "n1", slug: "instagram", name: "Instagram", is_enabled: true, min_public_posts: 3, sort_order: 1 }, { slug: "broken" }] });
  const r = await loadNetworks(db);
  assert.deepEqual(r.data, [{ id: "n1", slug: "instagram", name: "Instagram", isEnabled: true, minPublicPosts: 3 }]);
});
test("D5 invalid status values from the database are dropped, not trusted", async () => {
  const { db } = mockDb({ user_network_accounts: [acc("a1", ME, "hacked"), acc("a2", ME, "verified")] });
  assert.deepEqual((await loadMyAccounts(db, ME)).data.map((x) => x.id), ["a2"]);
});
test("D6 errors and thrown exceptions become a friendly message with no internals", async () => {
  for (const opts of [{ errorOn: "user_network_accounts" }, { throwOn: "user_network_accounts" }]) {
    const r = await loadMyAccounts(mockDb({}, opts).db, ME);
    assert.equal(r.status, "error");
    assert.match(r.message, /could not be loaded/);
    assert.doesNotMatch(r.message, /secret|boom|XX000|network down/i);
  }
});
test("D7 the bundle loads three independent sections; one failing section does not hide the others", async () => {
  const { db } = mockDb({ networks: [], network_account_events: [] }, { errorOn: "user_network_accounts" });
  const d = await loadNetworkAccounts(db, ME);
  assert.equal(d.accounts.status, "error"); assert.equal(d.networks.status, "ok"); assert.equal(d.events.status, "ok");
});

// ---- D8: regression for the old "newest 500 rows" loader ------------------------------------------------------------
import { LIVE_ROW_LIMIT, ACCOUNT_HISTORY_LIMIT, EVENT_RECENT_LIMIT } from "../../src/lib/networks/core/data.ts";
import { buildEntries, computeStats } from "../../src/lib/networks/core/model.ts";
import { NET_IG, NET_YT } from "./helpers.mjs";

function heavyHistory() {
  const day = (i) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
  // one OLD verified Instagram account + 650 newer rejected/unlinked YouTube accounts (a worker who keeps replacing)
  const accounts = [{ ...acc("old-live", ME, "verified"), network_id: NET_IG, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-02T00:00:00Z" }];
  const events = [{ id: "e-old-1", user_id: ME, user_network_account_id: "old-live", action: "submitted", previous_status: null, new_status: "pending", created_at: "2025-01-01T00:00:00Z" },
                  { id: "e-old-2", user_id: ME, user_network_account_id: "old-live", action: "verified", previous_status: "pending", new_status: "verified", created_at: "2025-01-02T00:00:00Z" }];
  for (let i = 0; i < 650; i++) {
    const st = i % 2 ? "rejected" : "unlinked";
    accounts.push({ ...acc("h" + i, ME, st), network_id: NET_YT, account_username: "yt" + i, created_at: day(i), updated_at: day(i) });
    events.push({ id: "e-h" + i, user_id: ME, user_network_account_id: "h" + i, action: "submitted", previous_status: null, new_status: st, created_at: day(i) });
  }
  return { accounts, events };
}
const nets = [{ id: NET_IG, slug: "instagram", name: "Instagram", is_enabled: true, min_public_posts: 3, sort_order: 1 }, { id: NET_YT, slug: "youtube", name: "YouTube", is_enabled: true, min_public_posts: 3, sort_order: 2 }];

test("D8 more than 500 historical rows: the OLD active account is still loaded and its slot is NOT offered again", async () => {
  const { accounts, events } = heavyHistory();
  assert.ok(accounts.length > 500 && events.length > 500);
  const { db } = mockDb({ networks: nets, user_network_accounts: accounts, network_account_events: events });
  const d = await loadNetworkAccounts(db, ME);
  assert.equal(d.accounts.status, "ok");
  assert.ok(d.accounts.data.some((a) => a.id === "old-live" && a.status === "verified"), "the old verified account must be present");
  const entries = buildEntries(d.networks.data, d.accounts.data, d.events.data);
  const ig = entries.find((e) => e.network.slug === "instagram");
  assert.equal(ig.live?.id, "old-live");
  assert.equal(ig.canLink, false);
  assert.equal(ig.disabledReason, "slot_reserved");
  assert.deepEqual(ig.history.map((e) => e.id), ["e-old-1", "e-old-2"], "its history is complete even though it is older than the recent-history window");
  const yt = entries.find((e) => e.network.slug === "youtube");
  assert.equal(yt.live, null); assert.equal(yt.canLink, true);
  assert.equal(computeStats(entries).linked, 1);
});
test("D9 history is bounded (no unbounded growth) while the live set is never cut", async () => {
  const { accounts, events } = heavyHistory();
  const { db, log } = mockDb({ networks: nets, user_network_accounts: accounts, network_account_events: events });
  const d = await loadNetworkAccounts(db, ME);
  assert.ok(d.accounts.data.length <= LIVE_ROW_LIMIT + ACCOUNT_HISTORY_LIMIT);
  assert.ok(d.events.data.length <= EVENT_RECENT_LIMIT + 1000);
  const accQueries = log.filter((q) => q.table === "user_network_accounts");
  assert.equal(accQueries.length, 2, "one query for live accounts, one bounded query for history");
  const liveQ = accQueries.find((q) => q.filters.some((f) => f.op === "in" && f.val.includes("verified")));
  assert.ok(liveQ && liveQ.filters.some((f) => f.col === "user_id" && f.val === ME), "the live query is owner-filtered and status-filtered");
  assert.ok(liveQ.limit >= 20, "the live cap can never hide one account per network (20)");
});
test("D10 the live query never returns another user's accounts, even with heavy data", async () => {
  const { accounts } = heavyHistory();
  const { db } = mockDb({ networks: nets, user_network_accounts: [...accounts, { ...acc("other-live", OTHER, "verified"), network_id: NET_YT }] });
  const d = await loadMyAccounts(db, ME);
  assert.ok(!d.data.some((a) => a.id === "other-live"));
});
test("D11 if either account query fails the whole section reports an error (never a half-true page)", async () => {
  let n = 0;
  const { db } = mockDb({ user_network_accounts: [] });
  const flaky = { from: (t) => { const b = db.from(t); if (t !== "user_network_accounts") return b; n++; return n === 2 ? { ...b, select: () => ({ eq: () => ({ in: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { code: "XX000" } }) }) }) }) }) } : b; } };
  const r = await loadMyAccounts(flaky, ME);
  assert.equal(r.status, "error");
});
