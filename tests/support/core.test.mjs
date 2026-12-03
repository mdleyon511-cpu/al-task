import test from "node:test";
import assert from "node:assert/strict";
import { CATEGORIES, STATUSES, PRIORITIES, ticketNumber, validateSubject, validateDescription, validateMessage, validateCategory, parseListQuery, OWNER_VIEWS, ADMIN_VIEWS, isKey, statusLabel } from "../../src/lib/support/core/model.ts";
import { transitionAllowed, MATRIX, adminTargets, canOwnerReply, canOwnerClose, canReopen } from "../../src/lib/support/core/transitions.ts";
import { prepareAttachments, safeName, isSupportPath, parseDownload, objectPath, toRpcAttachments } from "../../src/lib/support/core/attachments.ts";
import { createTicketFlow, replyFlow, closeTicketFlow, adminTicketFlow } from "../../src/lib/support/core/flows.ts";
import { png, jpeg, webp } from "../verification/helpers.mjs";

const U = "11111111-1111-4111-8111-111111111111", T = "22222222-2222-4222-8222-222222222222", A = "33333333-3333-4333-8333-333333333333";
const KEY = "key-0123456789abcdef";
const okLimiter = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
function deps(impl = () => ({ data: null, error: null }), extra = {}) {
  const calls = [], uploaded = [], removed = [];
  let n = 0;
  const d = {
    calls, uploaded, removed,
    user: { id: U, emailConfirmed: true }, limiter: okLimiter, ip: null, uuid: () => `aaaaaaaa-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    client: { rpc: async (fn, args) => { calls.push({ fn, args }); return impl(fn, args); } },
    storage: { upload: async (p) => { uploaded.push(p); return true; }, remove: async (ps) => { removed.push(...ps); } },
    ...extra,
  };
  return d;
}

test("six categories with the exact labels", () => {
  assert.deepEqual(CATEGORIES.map((c) => c.label), ["Account & Verification", "Task Related", "Campaign Related", "Wallet & Account Issues", "Technical Problems", "Other"]);
  assert.equal(validateCategory("technical").ok, true); assert.equal(validateCategory("bogus").ok, false); assert.equal(validateCategory(undefined).ok, false);
});
test("statuses, priorities and labels", () => {
  assert.deepEqual([...STATUSES], ["open", "in_progress", "waiting_for_user", "resolved", "closed"]);
  assert.deepEqual([...PRIORITIES], ["low", "normal", "high", "urgent"]);
  assert.equal(statusLabel("waiting_for_user"), "Waiting for User");
  assert.equal(ticketNumber(1042), "T-001042"); assert.equal(ticketNumber(null), "T-—");
});
test("validation: subject, description, message, keys", () => {
  assert.equal(validateSubject("ab").ok, false); assert.equal(validateSubject("a".repeat(201)).ok, false);
  assert.deepEqual(validateSubject("  Hello   world "), { ok: true, value: "Hello world" });
  assert.equal(validateDescription("short").ok, false); assert.equal(validateDescription("x".repeat(5001)).ok, false); assert.equal(validateDescription("long enough text").ok, true);
  assert.equal(validateMessage("   ").ok, false); assert.equal(validateMessage("a\u0000b").value, "ab");
  assert.equal(isKey("short"), false); assert.equal(isKey(KEY), true);
});
test("list queries are allow-listed", () => {
  const q = parseListQuery({ view: "bogus", category: "<x>", status: "closed", priority: "urgent", assignee: "me", q: "  hi ", page: "-4" }, OWNER_VIEWS, "open");
  assert.deepEqual([q.view, q.category, q.status, q.priority, q.assignee, q.q, q.page], ["open", null, "closed", "urgent", "me", "hi", 1]);
  assert.equal(parseListQuery({ view: "stale" }, ADMIN_VIEWS, "unresolved").view, "stale");
  assert.equal(parseListQuery({ assignee: "'; drop table x" }, ADMIN_VIEWS, "unresolved").assignee, null);
  assert.equal(parseListQuery({ q: "x".repeat(500) }, ADMIN_VIEWS, "unresolved").q.length, 100);
});

test("transition matrix: every (op, from, to) combination is decided explicitly", () => {
  const expected = [
    "owner_close open>closed", "owner_close in_progress>closed", "owner_close waiting_for_user>closed", "owner_close resolved>closed",
    "user_reply waiting_for_user>in_progress", "admin_reply open>in_progress",
    "admin_status open>in_progress", "admin_status open>waiting_for_user", "admin_status open>resolved", "admin_status in_progress>waiting_for_user", "admin_status in_progress>resolved",
    "admin_status waiting_for_user>in_progress", "admin_status waiting_for_user>resolved", "admin_reopen resolved>in_progress", "admin_reopen closed>in_progress",
  ];
  assert.deepEqual(MATRIX.map((m) => `${m.op} ${m.from}>${m.to}`).sort(), expected.sort());
  assert.equal(transitionAllowed("admin_status", "closed", "in_progress"), false, "closed only via reopen");
  assert.equal(transitionAllowed("owner_close", "closed", "closed"), false);
  assert.equal(transitionAllowed("admin_status", "open", "closed"), false, "an admin never closes");
  assert.deepEqual(adminTargets("open"), ["in_progress", "waiting_for_user", "resolved"]);
  assert.deepEqual(adminTargets("closed"), []);
  assert.equal(canOwnerReply("resolved"), false); assert.equal(canOwnerClose("resolved"), true); assert.equal(canOwnerClose("closed"), false);
  assert.equal(canReopen("open"), false); assert.equal(canReopen("closed"), true);
});

test("attachments: real content only, 3 files, 5 MB, derived private path", () => {
  const ids = ["aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002", "aaaaaaaa-0000-4000-8000-000000000003"]; let i = 0;
  const r = prepareAttachments([{ name: "../../a<b>.png", bytes: png(320, 240) }, { name: "b.jpg", bytes: jpeg(640, 480) }, { name: "c.webp", bytes: webp(500, 400) }], U, T, () => ids[i++]);
  assert.equal(r.ok, true);
  assert.equal(r.items[0].path, `${U}/${T}/${ids[0]}.png`); assert.equal(r.items[1].path.endsWith(".jpg"), true);
  assert.ok(!/[<>/\\]/.test(r.items[0].name));
  const meta = toRpcAttachments(r.items); assert.ok(!JSON.stringify(meta).includes("path"), "no path is sent to the database");
  assert.equal(prepareAttachments([1, 2, 3, 4].map((k) => ({ name: "x.png", bytes: png(300 + k, 300) })), U, T, () => ids[0]).ok, false);
  assert.equal(prepareAttachments([{ name: "x.png", bytes: png(300, 300) }, { name: "y.png", bytes: png(300, 300) }], U, T, () => ids[0]).ok, false, "same content twice");
  const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  for (const [n, b] of [["x.png", html], ["x.svg", new TextEncoder().encode("<svg onload=alert(1)/>")], ["x.exe", Uint8Array.from([0x4d, 0x5a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])], ["x.zip", Uint8Array.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0])], ["x.pdf", new TextEncoder().encode("%PDF-1.7 hello world")], ["x.png", new Uint8Array(5 * 1024 * 1024 + 1)]])
    assert.equal(prepareAttachments([{ name: n, bytes: b }], U, T, () => ids[0]).ok, false, n);
  assert.equal(safeName("..", "png"), "attachment.png"); assert.equal(safeName(undefined, "jpg"), "attachment.jpg");
  assert.equal(objectPath(U, T, A, "png"), `${U}/${T}/${A}.png`);
  assert.equal(isSupportPath("support-attachments", objectPath(U, T, A, "png")), true);
  assert.equal(isSupportPath("task-proofs", objectPath(U, T, A, "png")), false); assert.equal(isSupportPath("support-attachments", "../x.png"), false);
  assert.equal(parseDownload(T, A).ticket, T); assert.equal(parseDownload("x", A), null); assert.equal(parseDownload(null, null), null);
});

test("create flow: identity from the session, attachments uploaded then one atomic call", async () => {
  const d = deps((fn) => ({ data: { ticket_id: "t", ticket_number: 1001, duplicate: false }, error: null }));
  const r = await createTicketFlow(d, { mode: "worker", category: "technical", subject: "App broken", description: "It does not open at all.", key: KEY, user_id: "evil", sender: "admin" }, [{ name: "a.png", bytes: png(320, 240) }]);
  assert.equal(r.status, "success");
  assert.equal(d.calls.length, 1); assert.equal(d.calls[0].fn, "support_create_ticket");
  assert.deepEqual(Object.keys(d.calls[0].args).sort(), ["p_attachments", "p_category", "p_create_key", "p_description", "p_panel_role", "p_subject", "p_ticket_id"], "no user id / role / actor argument exists");
  assert.equal(d.uploaded.length, 1); assert.ok(d.uploaded[0].startsWith(`${U}/`));
  assert.equal(d.removed.length, 0);
});
test("create flow: validation first, nothing uploaded; no session -> sign-in message", async () => {
  const d = deps();
  const r = await createTicketFlow(d, { mode: "worker", category: "x", subject: "a", description: "b", key: KEY }, []);
  assert.equal(r.status, "error"); assert.ok(r.fieldErrors.category && r.fieldErrors.subject && r.fieldErrors.description);
  assert.equal(d.calls.length, 0); assert.equal(d.uploaded.length, 0);
  const none = await createTicketFlow(deps(undefined, { user: null }), { mode: "worker", category: "other", subject: "abc", description: "long enough text", key: KEY }, []);
  assert.match(none.message, /sign in/i);
  assert.equal((await createTicketFlow(deps(), { mode: "admin", category: "other", subject: "abc", description: "long enough text", key: KEY }, [])).status, "error");
});
test("create flow: uploaded objects are removed when the database refuses, or answers 'duplicate'", async () => {
  const f = [{ name: "a.png", bytes: png(320, 240) }]; const raw = { mode: "advertiser", category: "other", subject: "abc", description: "long enough text", key: KEY };
  const bad = deps(() => ({ data: null, error: { message: "ERROR: rate_limited" } }));
  const r = await createTicketFlow(bad, raw, f); assert.equal(r.status, "error"); assert.match(r.message, /too many/i); assert.equal(bad.removed.length, 1);
  const dup = deps(() => ({ data: { ticket_id: T, ticket_number: 1, duplicate: true }, error: null }));
  const r2 = await createTicketFlow(dup, raw, f); assert.equal(r2.status, "success"); assert.equal(dup.removed.length, 1); assert.equal(r2.data.ticketId, T);
  const noUp = deps(undefined, { storage: { upload: async () => false, remove: async () => undefined } });
  assert.equal((await createTicketFlow(noUp, raw, f)).status, "error"); assert.equal(noUp.calls.length, 0);
  const raw2 = deps(() => ({ data: null, error: { message: 'relation "support_tickets" violates stack trace at /var/db' } }));
  const g = await createTicketFlow(raw2, raw, []); assert.ok(!/relation|stack|\/var/.test(g.message), "raw database errors are never shown");
});
test("reply flow: owner and admin use different functions; admin uploads use the ticket OWNER's folder", async () => {
  const o = deps(() => ({ data: { message_id: "m", status: "in_progress", duplicate: false }, error: null }));
  assert.equal((await replyFlow(o, "owner", { ticketId: T, body: "hello", key: KEY }, [])).status, "success");
  assert.equal(o.calls[0].fn, "support_reply");
  const a = deps((fn) => (fn === "admin_support_ticket" ? { data: { ticket: { customer_id: A } }, error: null } : { data: { message_id: "m", status: "in_progress" }, error: null }));
  assert.equal((await replyFlow(a, "admin", { ticketId: T, body: "hello", key: KEY }, [{ name: "a.png", bytes: png(320, 240) }])).status, "success");
  assert.deepEqual(a.calls.map((c) => c.fn), ["admin_support_ticket", "admin_support_reply"]); assert.ok(a.uploaded[0].startsWith(`${A}/${T}/`));
  assert.equal((await replyFlow(deps(), "owner", { ticketId: "nope", body: "x", key: KEY }, [])).status, "error");
  assert.equal((await replyFlow(deps(), "owner", { ticketId: T, body: " ", key: KEY }, [])).status, "error");
  const closed = deps(() => ({ data: null, error: { message: "ticket_not_replyable" } }));
  assert.match((await replyFlow(closed, "owner", { ticketId: T, body: "x", key: KEY }, [])).message, /resolved or closed/);
});
test("close and admin flows", async () => {
  const d = deps(); assert.equal((await closeTicketFlow(d, { ticketId: T })).status, "success"); assert.equal(d.calls[0].fn, "support_close_ticket");
  assert.equal((await closeTicketFlow(deps(), { ticketId: "x" })).status, "error");
  const cases = [["status", "resolved", "admin_support_set_status"], ["priority", "urgent", "admin_support_set_priority"], ["assign", A, "admin_support_assign"], ["assign", "", "admin_support_assign"], ["reopen", "", "admin_support_reopen"], ["note", "hello", "admin_support_add_note"]];
  for (const [kind, value, fn] of cases) { const x = deps(); const r = await adminTicketFlow(x, { kind, ticketId: T, value, expected: "open" }); assert.equal(r.status, "success", kind); assert.equal(x.calls[0].fn, fn); }
  for (const [kind, value] of [["status", "closed"], ["status", "open"], ["status", "bogus"], ["priority", "critical"], ["assign", "not-a-uuid"], ["note", " "], ["delete", ""]])
    assert.equal((await adminTicketFlow(deps(), { kind, ticketId: T, value })).status, "error", `${kind}:${value}`);
  const conflict = deps(() => ({ data: null, error: { message: "ticket_state_changed" } }));
  assert.match((await adminTicketFlow(conflict, { kind: "status", ticketId: T, value: "resolved", expected: "open" })).message, /changed by someone else/);
  const denied = deps(() => ({ data: null, error: { message: "missing_admin_permission:support.assign", code: "42501" } }));
  assert.match((await adminTicketFlow(denied, { kind: "assign", ticketId: T, value: A })).message, /not allowed/i);
});
test("rate limiting is applied before any database call", async () => {
  const d = deps(undefined, { limiter: { hit: () => ({ ok: false, retryAfterSec: 30 }) } });
  const r = await createTicketFlow(d, { mode: "worker", category: "other", subject: "abc", description: "long enough text", key: KEY }, []);
  assert.equal(r.status, "error"); assert.equal(d.calls.length, 0);
});
