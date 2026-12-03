// UI tests: the real Support components rendered to HTML with react-dom/server (Worker, Advertiser, Admin views).
// Skipped (and says so) when typescript / react-dom cannot be resolved (set TEST_NODE_MODULES in a bare sandbox).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); const root = resolve(here, "..", "..");
const fallback = process.env.TEST_NODE_MODULES;
const resolveFrom = (() => { for (const b of [join(root, "package.json"), fallback && join(fallback, "x.js")].filter(Boolean)) { try { const r = createRequire(b); r.resolve("typescript"); r.resolve("react-dom/server"); return b; } catch { /* next */ } } return null; })();
const skip = resolveFrom ? false : "typescript / react-dom not resolvable here";
let React, html, V, F;
if (!skip) {
  register("./loader.mjs", { parentURL: pathToFileURL(here + "/").href, data: { resolveFrom, src: join(root, "src"), stubs: join(here, "stubs") } });
  React = (await import("react")).default ?? (await import("react"));
  const server = await import("react-dom/server"); html = (el) => (server.renderToStaticMarkup ?? server.default.renderToStaticMarkup)(el);
  V = await import(pathToFileURL(join(root, "src/components/support/SupportViews.tsx")).href);
  F = await import(pathToFileURL(join(root, "src/components/support/SupportForms.tsx")).href);
}
const h = (...a) => React.createElement(...a);
const T = "22222222-2222-4222-8222-222222222222", A = "33333333-3333-4333-8333-333333333333";
const Q = (o = {}) => ({ view: "open", category: null, status: null, priority: null, assignee: null, q: null, page: 1, ...o });

test("UI create form: six categories, subject, description, private attachments, hidden mode + key, no user field", { skip }, () => {
  for (const mode of ["worker", "advertiser"]) {
    const out = html(h(F.CreateTicketForm, { mode, formKey: "key-0123456789abcdef", base: `/${mode}/support` }));
    for (const l of ["Account &amp; Verification", "Task Related", "Campaign Related", "Wallet &amp; Account Issues", "Technical Problems", "Other"]) assert.ok(out.includes(l), l);
    assert.match(out, new RegExp(`name="mode" value="${mode}"`)); assert.match(out, /name="key" value="key-0123456789abcdef"/);
    assert.match(out, /name="files"[^>]*type="file"|type="file"[^>]*name="files"/); assert.match(out, /accept="image\/png,image\/jpeg,image\/webp"/);
    assert.ok(!/name="(user|userId|role|sender|permission)"/i.test(out)); assert.match(out, /<label[^>]*>Subject/); assert.match(out, /<label[^>]*>Description/);
  }
});
test("UI owner list: views, search, filters, empty and error states, pagination", { skip }, () => {
  const rows = [{ id: T, ticket_number: 1042, category: "technical", subject: "App broken", status: "waiting_for_user", last_message_at: "2026-12-01T10:00:00Z" }];
  const out = html(h(V.OwnerList, { base: "/worker/support", q: Q(), data: { total: 25, rows } }));
  for (const l of ["Open", "Waiting for User", "Resolved", "Closed"]) assert.ok(out.includes(l), l);
  assert.match(out, /T-001042/); assert.match(out, /Technical Problems/); assert.match(out, /Waiting for User/); assert.match(out, new RegExp(`href="/worker/support/${T}"`));
  assert.match(out, /role="search"/); assert.match(out, /Page 1 of 3/); assert.match(out, /href="\/worker\/support\?[^"]*page=2"/);
  assert.match(html(h(V.OwnerList, { base: "/advertiser/support", q: Q(), data: { total: 0, rows: [] } })), /no tickets here yet[\s\S]*Create a ticket/);
  assert.match(html(h(V.OwnerList, { base: "/advertiser/support", q: Q({ q: "zzz" }), data: { total: 0, rows: [] } })), /No tickets match these filters/);
  assert.match(html(h(V.OwnerList, { base: "/worker/support", q: Q(), data: null })), /role="alert"/);
});
test("UI owner detail: number, mode, conversation, secure links, safe history; never notes/priority/paths", { skip }, () => {
  const t = { ticket_number: 7, category: "other", subject: "Hi there", description: "A <script>alert(1)</script> test", status: "open", panel_role: "advertiser", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T11:00:00Z" };
  const out = html(h("div", null, h(V.OwnerHeader, { t }), h(V.Conversation, { ticketId: T, messages: [{ id: "m1", sender: "admin", mine: false, body: "We are on it", created_at: "2026-12-01T10:30:00Z", attachments: [{ id: A, name: "shot.png", size: 20480 }] }] }), h(V.History, { events: [{ type: "status_changed", old: "open", new: "in_progress", by: "support", created_at: "2026-12-01T10:31:00Z" }] })));
  assert.match(out, /T-000007/); assert.match(out, /Created from Advertiser mode/); assert.match(out, /AL Task Support/); assert.match(out, /Open → In Progress|Status changed: Open → In Progress/);
  assert.ok(!out.includes("<script>"), "user text is escaped"); assert.match(out, /&lt;script&gt;/);
  assert.match(out, new RegExp(`href="/support-download\\?ticket=${T}&amp;attachment=${A}"`));
  assert.ok(!/support-attachments|object_path|bucket|priority|internal/i.test(out));
});
test("UI forms: reply, close (confirmation), file picker hints; admin controls carry the expected status", { skip }, () => {
  const r = html(h(F.ReplyForm, { ticketId: T, formKey: "key-0123456789abcdef" })); assert.match(r, /name="ticketId"/); assert.match(r, /Send reply/); assert.match(r, /Up to 3 images/);
  const c = html(h(F.CloseTicketForm, { ticketId: T })); assert.match(c, /type="checkbox"[^>]*required/); assert.match(c, /Close ticket/);
  const a = html(h(F.AdminControl, { kind: "status", ticketId: T, status: "open", options: F.statusOptions(["in_progress", "resolved"]), label: "Change status", button: "Update status" }));
  assert.match(a, /name="expected" value="open"/); assert.match(a, /In Progress/); assert.ok(!/>Closed</.test(a), "Closed is never offered to an admin");
  const n = html(h(F.AdminControl, { kind: "note", ticketId: T, status: "open", label: "Add note", button: "Save note" })); assert.match(n, /<textarea/);
});
test("UI admin list: every required column, stale marker, filters, assignee options, empty state", { skip }, () => {
  const rows = [{ id: T, ticket_number: 9, user_id: A, customer: "alice", panel_role: "worker", category: "wallet_account", subject: "Money", status: "in_progress", priority: "urgent", assignee: "bob", created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-02T10:00:00Z", last_admin_reply_at: null, stale: true }];
  const out = html(h(V.AdminList, { base: "/admin/support-tickets", q: Q({ view: "unresolved" }), data: { total: 1, rows }, assignees: [{ id: A, name: "bob" }] }));
  for (const c of ["Ticket", "Customer", "Mode", "Category", "Subject", "Status", "Priority", "Assigned", "Created", "Updated", "Last reply"]) assert.ok(out.includes(`>${c}</th>`), c);
  assert.match(out, /STALE/); assert.match(out, /alice/); assert.match(out, /Urgent/); assert.match(out, /Unassigned/); assert.match(out, /Urgent unresolved/); assert.match(out, /Wallet &amp; Account Issues/);
  assert.match(html(h(V.AdminList, { base: "/admin/support-tickets", q: Q(), data: { total: 0, rows: [] }, assignees: [] })), /No tickets match this view/);
});
test("UI admin history shows admin-only events and actors", { skip }, () => {
  const out = html(h(V.History, { admin: true, events: [{ type: "internal_note", by: "admin", actor: "bob", visibility: "admin", created_at: "2026-12-01T10:31:00Z" }, { type: "priority_changed", old: "normal", new: "high", actor: "bob", visibility: "admin", created_at: "2026-12-01T10:32:00Z" }] }));
  assert.match(out, /Internal note added · bob · admin only/); assert.match(out, /Priority: normal → high/);
});
