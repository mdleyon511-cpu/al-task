// B (server side of linking) + C (duplicate / slot errors) + D (ownership, IDOR, forged input).
import test from "node:test";
import assert from "node:assert/strict";
import { LINK_LIMIT, linkAccountFlow, mapDbError, unlinkAccountFlow } from "../../src/lib/networks/core/flows.ts";
import { NET_IG, flowClient, okLimiter, user } from "./helpers.mjs";

// Same contract as the Phase 03 limiter (hit(key, limit, windowMs) -> {ok, retryAfterSec}); local copy keeps this test independent.
const createLimiter = () => { const h = new Map(); return { hit(k, limit) { const n = (h.get(k) ?? 0) + 1; h.set(k, n); return n > limit ? { ok: false, retryAfterSec: 60 } : { ok: true, retryAfterSec: 0 }; } }; };
const form = (o = {}) => ({ networkSlug: "instagram", username: "alice_1", url: "", confirmPhoto: "on", confirmPublic: "on", ...o });
const deps = (over = {}, c = flowClient()) => ({ client: c.client, user, limiter: okLimiter, ip: null, ...over, _calls: c.calls });
const rpcCalls = (d) => d._calls.filter((c) => c.kind === "rpc");

test("B-ok valid submission calls the database function once, with the server-derived network id, and reports the real result", async () => {
  const d = deps(); const r = await linkAccountFlow(d, form());
  assert.equal(r.status, "success"); assert.match(r.message, /Instagram account submitted/); assert.match(r.message, /Pending/);
  const [call] = rpcCalls(d);
  assert.equal(rpcCalls(d).length, 1);
  assert.deepEqual(call.args, { p_network_id: NET_IG, p_account_username: "alice_1", p_account_url: null, p_declared_profile_photo: true, p_declared_profile_public: true });
});
test("B-unauth an unauthenticated caller is rejected before anything is read or written", async () => {
  const d = deps({ user: null }); const r = await linkAccountFlow(d, form());
  assert.equal(r.status, "error"); assert.match(r.message, /sign in/i); assert.equal(d._calls.length, 0);
  assert.equal((await unlinkAccountFlow(d, { accountId: "bbbbbbbb-0000-0000-0000-000000000001", confirm: "yes" })).status, "error"); assert.equal(d._calls.length, 0);
});
test("B-unverified an account with an unconfirmed e-mail is refused", async () => {
  const d = deps({ user: { id: user.id, emailConfirmed: false } });
  assert.equal((await linkAccountFlow(d, form())).status, "error"); assert.equal(d._calls.length, 0);
});
test("B-invalid invalid input never reaches the database and returns field errors + the typed values", async () => {
  for (const bad of [form({ username: "" }), form({ username: "has space" }), form({ url: "javascript:alert(1)" }), form({ url: "https://evil.com/x" }), form({ confirmPhoto: "" }), form({ networkSlug: "myspace" }), form({ username: "a".repeat(200) })]) {
    const d = deps(); const r = await linkAccountFlow(d, bad);
    assert.equal(r.status, "error"); assert.ok(r.fieldErrors && Object.keys(r.fieldErrors).length); assert.equal(d._calls.length, 0, JSON.stringify(bad));
  }
  assert.equal((await linkAccountFlow(deps(), form({ url: "https://evil.com/x", username: "typed_name" }))).values.username, "typed_name");
});
test("D-forged a browser-supplied user id / role / status / network id is ignored by construction", async () => {
  const d = deps(); await linkAccountFlow(d, form({ userId: "22222222-2222-2222-2222-222222222222", user_id: "x", role: "admin", status: "verified", networkId: "cccccccc-0000-0000-0000-000000000009", p_user_id: "x" }));
  const args = rpcCalls(d)[0].args;
  assert.deepEqual(Object.keys(args).sort(), ["p_account_url", "p_account_username", "p_declared_profile_photo", "p_declared_profile_public", "p_network_id"]);
  assert.equal(args.p_network_id, NET_IG);
});
test("B-network-lookup an unknown / disabled network in the database is refused", async () => {
  for (const networks of [[], [{ id: NET_IG, slug: "instagram", is_enabled: false }]]) {
    const d = deps({}, flowClient({ networks })); const r = await linkAccountFlow(d, form());
    assert.equal(r.status, "error"); assert.match(r.message, /not available/); assert.equal(rpcCalls(d).length, 0);
  }
});
test("C-dup database slot / duplicate errors become clear sentences, with no internals", async () => {
  const cases = [["network_slot_already_used", /already have an account on this network/], ["network_account_already_linked", /already linked to an AL Task user/], ["account_not_active", /cannot add accounts/]];
  for (const [msg, re] of cases) {
    const r = await linkAccountFlow(deps({}, flowClient({ rpc: () => ({ data: null, error: { message: msg, code: "23505" } }) })), form());
    assert.equal(r.status, "error"); assert.match(r.message, re); assert.equal(r.values.username, "alice_1");
  }
});
test("B-errors unknown database errors never leak: generic sentence only", async () => {
  for (const e of [{ message: 'duplicate key value violates unique constraint "una_live_identifier_key" Detail: Key (x)=(y)', code: "XX000" }, { message: "permission denied for table user_network_accounts", code: "42501" }, { message: "connection to server at 10.0.0.5 failed", code: "08006" }]) {
    const r = await linkAccountFlow(deps({}, flowClient({ rpc: () => ({ data: null, error: e }) })), form());
    assert.equal(r.status, "error"); assert.equal(r.message, "Something went wrong. Please try again.");
  }
  assert.equal(mapDbError({ message: "x", code: "23514" }), "Some of the information was not accepted. Please check it and try again.");
  const thrown = await linkAccountFlow(deps({}, flowClient({ rpc: () => { throw new Error("secret stack"); } })), form());
  assert.equal(thrown.message, "Something went wrong. Please try again.");
});
test("B-success-real no fake success: a database result without an id is an error", async () => {
  const r = await linkAccountFlow(deps({}, flowClient({ rpc: () => ({ data: null, error: null }) })), form());
  assert.equal(r.status, "error");
});
test("B-ratelimit repeated submissions are rate limited per user (and per IP when a trusted IP exists)", async () => {
  const limiter = createLimiter(); const d = deps({ limiter, ip: "203.0.113.9" });
  let blocked = 0;
  for (let i = 0; i < LINK_LIMIT.max + 3; i++) { const r = await linkAccountFlow(d, form({ username: "" })); if (/Too many attempts/.test(r.message)) blocked++; }
  assert.equal(blocked, 3);
});
test("D-unlink the account id comes from the form but is only a lookup key: the database function scopes it to auth.uid()", async () => {
  const d = deps(); const id = "bbbbbbbb-0000-0000-0000-000000000001";
  const r = await unlinkAccountFlow(d, { accountId: id, confirm: "yes", userId: "22222222-2222-2222-2222-222222222222" });
  assert.equal(r.status, "success"); assert.match(r.message, /unlinked/i);
  assert.deepEqual(rpcCalls(d), [{ kind: "rpc", fn: "unlink_network_account", args: { p_account_id: id } }]);
});
test("D-unlink-idor another user's / unknown account id: the database says not found and the worker sees a neutral message", async () => {
  const r = await unlinkAccountFlow(deps({}, flowClient({ rpc: () => ({ data: null, error: { message: "network_account_not_found", code: "P0002" } }) })), { accountId: "bbbbbbbb-0000-0000-0000-000000000002", confirm: "yes" });
  assert.equal(r.status, "error"); assert.equal(r.message, "This account was not found.");
});
test("B-unlink-input malformed ids and a missing confirmation never reach the database", async () => {
  for (const raw of [{ accountId: "1; drop table", confirm: "yes" }, { accountId: "", confirm: "yes" }, { accountId: "bbbbbbbb-0000-0000-0000-000000000001" }, { accountId: "bbbbbbbb-0000-0000-0000-000000000001", confirm: "no" }]) {
    const d = deps(); assert.equal((await unlinkAccountFlow(d, raw)).status, "error"); assert.equal(d._calls.length, 0);
  }
});
test("B-unlink-rejected unlinking an already released account gives a clear message", async () => {
  const r = await unlinkAccountFlow(deps({}, flowClient({ rpc: () => ({ data: null, error: { message: "network_account_not_active", code: "23514" } }) })), { accountId: "bbbbbbbb-0000-0000-0000-000000000001", confirm: "yes" });
  assert.match(r.message, /not linked any more/);
});
