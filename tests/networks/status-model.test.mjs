// C (slot rules, logic side) + E (status rules) + model/stats/order.
import test from "node:test";
import assert from "node:assert/strict";
import { NETWORKS } from "../../src/lib/networks/core/catalog.ts";
import { ALLOWED_TRANSITIONS, RESERVES_SLOT, STATUSES, STATUS_INFO, WORKER_TRANSITIONS, canTransition, reservesSlot, workerCanUnlink } from "../../src/lib/networks/core/status.ts";
import { accountIdentifier, buildEntries, computeStats, entryCanUnlink, orderEntries } from "../../src/lib/networks/core/model.ts";

test("C1 slot reservation table: pending / manual_review / verified reserve; rejected / unlinked release", () => {
  assert.deepEqual(RESERVES_SLOT, { pending: true, manual_review: true, verified: true, rejected: false, unlinked: false });
  assert.deepEqual(STATUSES.filter(reservesSlot), ["pending", "manual_review", "verified"]);
});

// This literal table is ALSO asserted against the real database in supabase/tests/database/14_phase05_*.test.sql
// (section 4) and by tests/networks/db-parity.test.mjs when a scratch database is available.
const EXPECTED = {
  pending: ["manual_review", "verified", "rejected", "unlinked"],
  manual_review: ["verified", "rejected", "unlinked"],
  verified: ["unlinked"],
  rejected: [],
  unlinked: [],
};
test("E1 allowed transitions equal the approved table; everything else is refused", () => {
  assert.deepEqual(ALLOWED_TRANSITIONS, EXPECTED);
  for (const from of STATUSES) for (const to of STATUSES) assert.equal(canTransition(from, to), EXPECTED[from].includes(to), `${from} -> ${to}`);
});
test("E2 rejected and unlinked are final; verified can only be unlinked", () => {
  for (const to of STATUSES) { assert.equal(canTransition("rejected", to), false); assert.equal(canTransition("unlinked", to), false); }
  assert.deepEqual(ALLOWED_TRANSITIONS.verified, ["unlinked"]);
});
test("E3 a worker can only unlink a live account: never verify, reject, or change a final one", () => {
  assert.deepEqual(WORKER_TRANSITIONS, { pending: ["unlinked"], manual_review: ["unlinked"], verified: ["unlinked"], rejected: [], unlinked: [] });
  for (const s of STATUSES) assert.equal(workerCanUnlink(s), s === "pending" || s === "manual_review" || s === "verified");
  for (const from of STATUSES) assert.ok(!WORKER_TRANSITIONS[from].includes("verified") && !WORKER_TRANSITIONS[from].includes("rejected"));
});
test("E4 status messages: the five approved sentences, no admin text, no misleading labels", () => {
  assert.equal(STATUS_INFO.pending.message, "Your account submission is waiting for verification.");
  assert.equal(STATUS_INFO.manual_review.message, "Your account is currently under manual review.");
  assert.equal(STATUS_INFO.verified.message, "Your account has been successfully verified.");
  assert.match(STATUS_INFO.rejected.message, /replacement/i);
  assert.match(STATUS_INFO.unlinked.message, /no longer connected/i);
  assert.equal(new Set(STATUSES.map((s) => STATUS_INFO[s].label)).size, 5, "labels are distinct");
  assert.notEqual(STATUS_INFO.pending.label, "Verified");
});

const nets = NETWORKS.map((n, i) => ({ id: `net-${i + 1}`, slug: n.slug, name: n.name, isEnabled: true, minPublicPosts: 3 }));
const acc = (slug, status, extra = {}) => ({ id: `acc-${slug}-${status}`, networkId: nets.find((n) => n.slug === slug).id, username: `${slug}_user`, url: null, status, verifiedAt: null, unlinkedAt: null, createdAt: "2026-11-10T10:00:00Z", updatedAt: "2026-11-10T10:00:00Z", ...extra });

test("C2 entries: one per catalog network, approved order, live account found for each reserving status", () => {
  const e = buildEntries(nets, [acc("instagram", "pending"), acc("youtube", "manual_review"), acc("github", "verified")]);
  assert.equal(e.length, 20);
  assert.deepEqual(e.map((x) => x.network.slug), NETWORKS.map((n) => n.slug));
  for (const slug of ["instagram", "youtube", "github"]) { const x = e.find((y) => y.network.slug === slug); assert.ok(x.live); assert.equal(x.canLink, false); assert.equal(x.disabledReason, "slot_reserved"); }
  assert.equal(e.find((x) => x.network.slug === "reddit").canLink, true);
});
test("C3 rejected and unlinked release the slot (replacement allowed) and are remembered as 'last'", () => {
  for (const status of ["rejected", "unlinked"]) {
    const e = buildEntries(nets, [acc("instagram", status)]).find((x) => x.network.slug === "instagram");
    assert.equal(e.live, null); assert.equal(e.canLink, true); assert.equal(e.last.status, status);
  }
});
test("C4 history + a live replacement: the live row wins, the old rejected row stays as history", () => {
  const e = buildEntries(nets, [acc("instagram", "rejected", { createdAt: "2026-11-01T00:00:00Z" }), acc("instagram", "pending", { id: "new", createdAt: "2026-11-05T00:00:00Z" })]).find((x) => x.network.slug === "instagram");
  assert.equal(e.live.id, "new"); assert.equal(e.last.status, "rejected");
});
test("C5 only the owner's rows matter: rows of another network id are never attached", () => {
  const e = buildEntries(nets, [{ ...acc("instagram", "verified"), networkId: "unknown-network" }]);
  assert.ok(e.every((x) => x.live === null));
});
test("C6 a network missing / disabled in the database cannot be linked, with a reason", () => {
  const e = buildEntries(nets.filter((n) => n.slug !== "vk").map((n) => (n.slug === "max" ? { ...n, isEnabled: false } : n)), []);
  for (const slug of ["vk", "max"]) { const x = e.find((y) => y.network.slug === slug); assert.equal(x.canLink, false); assert.equal(x.disabledReason, "network_unavailable"); }
  assert.equal(computeStats(e).available, 18);
});
test("G-order: linked networks first, approved order kept inside both groups", () => {
  const e = buildEntries(nets, [acc("tiktok", "pending"), acc("instagram", "verified"), acc("max", "manual_review")]);
  const { linked, unlinked } = orderEntries(e);
  assert.deepEqual(linked.map((x) => x.network.name), ["Instagram", "TikTok", "MAX"]);
  assert.equal(unlinked.length, 17);
  assert.deepEqual(unlinked.map((x) => x.network.name), NETWORKS.map((n) => n.name).filter((n) => !["Instagram", "TikTok", "MAX"].includes(n)));
});
test("G-stats: all numbers are derived from the rows (nothing fixed except the catalog size)", () => {
  assert.deepEqual(computeStats(buildEntries(nets, [])), { total: 20, linked: 0, available: 20, pending: 0, verified: 0 });
  const s = computeStats(buildEntries(nets, [acc("instagram", "pending"), acc("youtube", "manual_review"), acc("github", "verified"), acc("reddit", "rejected"), acc("vk", "unlinked")]));
  assert.deepEqual(s, { total: 20, linked: 3, available: 17, pending: 2, verified: 1 });
});
test("model: identifier shows the username, else host + path, never throws; unlink offered only for live accounts", () => {
  assert.equal(accountIdentifier({ username: "alice", url: null }), "@alice");
  assert.equal(accountIdentifier({ username: null, url: "https://www.instagram.com/alice/" }), "instagram.com/alice");
  assert.equal(accountIdentifier({ username: null, url: "not a url" }), "not a url");
  assert.equal(accountIdentifier({ username: null, url: null }), "—");
  const [live] = buildEntries(nets, [acc("instagram", "verified")]);
  assert.equal(entryCanUnlink(live), true);
  assert.equal(entryCanUnlink(buildEntries(nets, [acc("instagram", "rejected")])[0]), false);
});
