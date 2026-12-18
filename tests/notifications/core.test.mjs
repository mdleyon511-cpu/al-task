import test from "node:test";
import assert from "node:assert/strict";
import { CATEGORIES, CATEGORY_IDS, safeDestination, parseListQuery, validateTitle, validateBody, parseUtcDateTime, parseUsernames, validateGroupName, canEdit, canPublish, canSchedule, canUnschedule, canExpire, canArchive, canRetry, statusLabel, isFilter } from "../../src/lib/notifications/core/model.ts";
import { markReadFlow, markAllReadFlow, setPreferencesFlow, saveAnnouncementFlow, announcementActionFlow, saveGroupFlow, groupMembersFlow } from "../../src/lib/notifications/core/flows.ts";
import { authorizeCron, runScheduler, timingSafeEqualStr } from "../../src/lib/notifications/core/cron.ts";

const U = "11111111-1111-4111-8111-111111111111", N = "22222222-2222-4222-8222-222222222222", G = "33333333-3333-4333-8333-333333333333";
const okLimiter = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
function deps(impl = () => ({ data: null, error: null }), extra = {}) {
  const calls = [];
  return { calls, user: { id: U, emailConfirmed: true }, limiter: okLimiter, ip: null, client: { rpc: async (fn, args) => { calls.push({ fn, args }); return impl(fn, args); } }, ...extra };
}

test("eight categories with fixed ids", () => {
  assert.deepEqual([...CATEGORY_IDS], ["account_verification", "task_updates", "campaign_updates", "pro_campaign_updates", "support_updates", "account_security", "wallet_updates", "announcements"]);
  assert.equal(CATEGORIES.length, 8);
});
test("safeDestination: only internal user routes", () => {
  for (const ok of ["/worker/my-tasks", "/advertiser/campaigns/abc-123", "/account/notifications", "/worker/support/11111111-1111-4111-8111-111111111111", "/worker/my-tasks?x=1"]) assert.equal(safeDestination(ok), ok, ok);
  for (const bad of ["https://evil.example", "//evil.example", "/admin/users", "/worker/../admin", "/worker//x", "javascript:alert(1)", "\\\\evil", "/worker/a b", "/worker/%2e%2e/x", "", null, undefined, 5, "/worker/" + "a".repeat(400), "/account/..", "/api/cron/announcements", "worker/x"]) assert.equal(safeDestination(bad), null, String(bad));
});
test("parseListQuery sanitises filter, category and page", () => {
  assert.deepEqual(parseListQuery({}), { filter: "all", category: null, page: 1 });
  assert.deepEqual(parseListQuery({ filter: "unread", category: "wallet_updates", page: "3" }), { filter: "unread", category: "wallet_updates", page: 3 });
  assert.deepEqual(parseListQuery({ filter: "x", category: "x", page: "-5" }), { filter: "all", category: null, page: 1 });
  assert.deepEqual(parseListQuery({ page: ["2", "3"] }).page, 2);
  assert.equal(parseListQuery({ page: "99999999" }).page, 1);
  assert.equal(isFilter("read"), false);
});
test("title / body / group validation", () => {
  assert.equal(validateTitle("ab").ok, false); assert.equal(validateTitle("a".repeat(121)).ok, false);
  assert.deepEqual(validateTitle("  Hello\u0000 there "), { ok: true, value: "Hello there" });
  assert.equal(validateBody("").ok, false); assert.equal(validateBody("x".repeat(2001)).ok, false); assert.equal(validateBody("x".repeat(2000)).ok, true);
  assert.equal(validateGroupName("a").ok, false); assert.equal(validateGroupName("Beta").ok, true);
});
test("parseUtcDateTime", () => {
  assert.deepEqual(parseUtcDateTime(""), { ok: true, value: null });
  assert.deepEqual(parseUtcDateTime("2030-01-02T03:04"), { ok: true, value: "2030-01-02T03:04:00.000Z" });
  assert.equal(parseUtcDateTime("2030-02-31T03:04").ok, false); assert.equal(parseUtcDateTime("tomorrow").ok, false); assert.equal(parseUtcDateTime("2030-13-01T00:00").ok, false);
});
test("parseUsernames: dedupes, lowercases, bounds", () => {
  assert.deepEqual(parseUsernames("Alice, bob\nALICE;carol"), { ok: true, value: ["alice", "bob", "carol"] });
  assert.equal(parseUsernames("").ok, false); assert.equal(parseUsernames("bad name!").ok, false);
  assert.equal(parseUsernames(Array.from({ length: 101 }, (_, i) => `u${i}`).join(" ")).ok, false);
});
test("status matrix mirrors the database", () => {
  const row = (st) => [canEdit(st), canPublish(st), canSchedule(st), canUnschedule(st), canExpire(st), canArchive(st), canRetry(st)].map(Number).join("");
  assert.deepEqual({ draft: row("draft"), scheduled: row("scheduled"), publishing: row("publishing"), published: row("published"), expired: row("expired"), archived: row("archived") },
    { draft: "1110010", scheduled: "1101000", publishing: "0000101", published: "0000101", expired: "0000010", archived: "0000000" });
  assert.equal(statusLabel("publishing"), "Publishing"); assert.equal(statusLabel("zzz"), "Draft");
});

// ---- flows
test("markReadFlow: needs a session, a uuid; maps errors; never sends a user id", async () => {
  assert.equal((await markReadFlow(deps(undefined, { user: null }), { id: N })).status, "error");
  assert.equal((await markReadFlow(deps(), { id: "nope" })).status, "error");
  const d = deps(); const r = await markReadFlow(d, { id: N, read: "false" });
  assert.equal(r.status, "success"); assert.deepEqual(d.calls, [{ fn: "my_notification_set_read", args: { p_id: N, p_read: false } }]);
  const nf = await markReadFlow(deps(() => ({ data: null, error: { message: "notification_not_found", code: "P0002" } })), { id: N });
  assert.equal(nf.status, "error"); assert.match(nf.message, /not found/);
  const leak = await markReadFlow(deps(() => ({ data: null, error: { message: 'relation "x" secret detail' } })), { id: N });
  assert.doesNotMatch(leak.message, /secret|relation/);
});
test("markReadFlow: unconfirmed e-mail and rate limit are refused before any call", async () => {
  const d1 = deps(undefined, { user: { id: U, emailConfirmed: false } }); assert.equal((await markReadFlow(d1, { id: N })).status, "error"); assert.equal(d1.calls.length, 0);
  const d2 = deps(undefined, { limiter: { hit: () => ({ ok: false, retryAfterSec: 9 }) } }); const r = await markReadFlow(d2, { id: N });
  assert.equal(r.status, "error"); assert.equal(d2.calls.length, 0);
});
test("markAllReadFlow validates the category", async () => {
  assert.equal((await markAllReadFlow(deps(), { category: "bogus" })).status, "error");
  const d = deps(); assert.equal((await markAllReadFlow(d, { category: "" })).status, "success"); assert.deepEqual(d.calls[0].args, { p_category: null });
  const d2 = deps(); await markAllReadFlow(d2, { category: "wallet_updates" }); assert.deepEqual(d2.calls[0].args, { p_category: "wallet_updates" });
});
test("setPreferencesFlow sends every category explicitly (unchecked = false)", async () => {
  const d = deps(); const r = await setPreferencesFlow(d, { pref_task_updates: "on", pref_announcements: "on" }, CATEGORY_IDS);
  assert.equal(r.status, "success"); const ch = d.calls[0].args.p_changes;
  assert.equal(ch.length, 8); assert.deepEqual(ch.filter((c) => c.enabled).map((c) => c.category).sort(), ["announcements", "task_updates"]);
  assert.ok(!("p_user_id" in d.calls[0].args));
});
const baseForm = { title: "Maintenance", body: "Tonight at 23:00 UTC.", targetWorkers: "on" };
test("saveAnnouncementFlow validates everything before the database call", async () => {
  const d = deps(); const r = await saveAnnouncementFlow(d, { title: "x", body: "", scheduledFor: "bad" });
  assert.equal(r.status, "error"); assert.ok(r.fieldErrors.title && r.fieldErrors.body && r.fieldErrors.scheduledFor && r.fieldErrors.audience); assert.equal(d.calls.length, 0);
  assert.equal((await saveAnnouncementFlow(deps(), { ...baseForm, groupIds: "not-a-uuid" })).status, "error");
  assert.equal((await saveAnnouncementFlow(deps(), { ...baseForm, id: "zzz" })).status, "error");
});
test("saveAnnouncementFlow passes typed arguments and the revision", async () => {
  const d = deps(() => ({ data: { id: N }, error: null }));
  const r = await saveAnnouncementFlow(d, { ...baseForm, id: N, revision: "3", important: "on", groupIds: G, scheduledFor: "2030-01-02T03:04", expiresAt: "2030-02-02T03:04" });
  assert.equal(r.status, "success"); assert.equal(r.data.id, N);
  assert.deepEqual(d.calls[0], { fn: "admin_announcement_save", args: { p_id: N, p_title: "Maintenance", p_body: "Tonight at 23:00 UTC.", p_important: true, p_target_all: false, p_target_workers: true, p_target_advertisers: false, p_group_ids: [G], p_scheduled_for: "2030-01-02T03:04:00.000Z", p_expires_at: "2030-02-02T03:04:00.000Z", p_expected_revision: 3 } });
});
test("saveAnnouncementFlow maps database tokens to fixed sentences", async () => {
  for (const [tok, re] of [["announcement_changed", /changed by someone else/], ["announcement_content_locked", /can no longer be edited/], ["schedule_in_past", /future/], ["invalid_group", /group/]]) {
    const r = await saveAnnouncementFlow(deps(() => ({ data: null, error: { message: tok } })), baseForm); assert.match(r.message, re, tok);
  }
  assert.match((await saveAnnouncementFlow(deps(() => ({ data: null, error: { message: "boom", code: "42501" } })), baseForm)).message, /not allowed/);
});
test("announcementActionFlow: every kind maps to one RPC; schedule needs a time", async () => {
  const map = { publish: "admin_announcement_publish", unschedule: "admin_announcement_unschedule", expire: "admin_announcement_expire", archive: "admin_announcement_archive", retry: "admin_announcement_retry_failed", process: "admin_announcement_process" };
  for (const [kind, fn] of Object.entries(map)) { const d = deps(); assert.equal((await announcementActionFlow(d, { kind, id: N })).status, "success"); assert.deepEqual(d.calls, [{ fn, args: { p_id: N } }]); }
  assert.equal((await announcementActionFlow(deps(), { kind: "schedule", id: N })).status, "error");
  const d = deps(); assert.equal((await announcementActionFlow(d, { kind: "schedule", id: N, scheduledFor: "2030-01-02T03:04" })).status, "success"); assert.equal(d.calls[0].fn, "admin_announcement_schedule");
  assert.equal((await announcementActionFlow(deps(), { kind: "drop_everything", id: N })).status, "error");
  assert.equal((await announcementActionFlow(deps(), { kind: "publish", id: "x" })).status, "error");
  assert.match((await announcementActionFlow(deps(undefined, { user: null }), { kind: "publish", id: N })).message, /sign in/i);
});
test("publish success message says accepted, not delivered", async () => {
  const r = await announcementActionFlow(deps(), { kind: "publish", id: N }); assert.match(r.message, /accepted/i); assert.doesNotMatch(r.message, /delivered to everyone|completed/i);
});
test("group flows", async () => {
  assert.equal((await saveGroupFlow(deps(), { name: "a" })).status, "error");
  const d = deps(); assert.equal((await saveGroupFlow(d, { name: "Beta", description: "x" })).status, "success"); assert.equal(d.calls[0].fn, "admin_group_save");
  const dup = await saveGroupFlow(deps(() => ({ data: null, error: { message: "group_name_taken" } })), { name: "Beta" }); assert.match(dup.message, /already exists/);
  const add = await groupMembersFlow(deps(() => ({ data: { added: 2, unknown: ["nobody"] }, error: null })), { kind: "add", groupId: G, usernames: "a b nobody" });
  assert.equal(add.status, "success"); assert.match(add.message, /2 member.*nobody/);
  assert.equal((await groupMembersFlow(deps(), { kind: "add", groupId: G, usernames: "" })).status, "error");
  assert.equal((await groupMembersFlow(deps(), { kind: "remove", groupId: G, userId: "x" })).status, "error");
  const d2 = deps(); await groupMembersFlow(d2, { kind: "remove", groupId: G, userId: U }); assert.deepEqual(d2.calls[0], { fn: "admin_group_remove_member", args: { p_group_id: G, p_user_id: U } });
  assert.equal((await groupMembersFlow(deps(), { kind: "nuke", groupId: G })).status, "error");
});

// ---- cron
test("authorizeCron: secret required, bearer only, constant-time compare", () => {
  const S = "s".repeat(32);
  assert.deepEqual(authorizeCron(`Bearer ${S}`, S), { ok: true });
  assert.deepEqual(authorizeCron(null, S), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron("Bearer wrong", S), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron(S, S), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron(`bearer ${S}`, S), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron(`Bearer ${S}x`, S), { ok: false, status: 401 });
  assert.deepEqual(authorizeCron("Bearer anything", undefined), { ok: false, status: 503 });
  assert.deepEqual(authorizeCron("Bearer short", "short"), { ok: false, status: 503 });
  assert.equal(timingSafeEqualStr("abc", "abc"), true); assert.equal(timingSafeEqualStr("abc", "abd"), false); assert.equal(timingSafeEqualStr("abc", "ab"), false);
});
test("runScheduler calls only the service function with bounded arguments", async () => {
  const calls = []; const c = { rpc: async (fn, a) => { calls.push([fn, a]); return { data: { promoted: 1 }, error: null }; } };
  assert.deepEqual(await runScheduler(c), { ok: true, result: { promoted: 1 } }); assert.deepEqual(calls, [["service_process_announcements", { p_batch: 200, p_max_announcements: 5 }]]);
  assert.deepEqual(await runScheduler({ rpc: async () => ({ data: null, error: { message: "x" } }) }), { ok: false });
});
