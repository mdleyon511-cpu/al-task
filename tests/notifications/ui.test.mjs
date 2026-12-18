// UI tests: the real Phase 08 components rendered to HTML with react-dom/server.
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
let React, html, F, S;
if (!skip) {
  register("./loader.mjs", { parentURL: pathToFileURL(here + "/").href, data: { resolveFrom, src: join(root, "src"), stubs: join(root, "tests", "support", "stubs") } });
  React = (await import("react")).default ?? (await import("react"));
  const server = await import("react-dom/server"); html = (el) => (server.renderToStaticMarkup ?? server.default.renderToStaticMarkup)(el);
  F = await import(pathToFileURL(join(root, "src/components/notifications/NotificationForms.tsx")).href);
  S = await import(pathToFileURL(join(root, "src/components/dashboard/NotificationBell.tsx")).href);
}
const h = (...a) => React.createElement(...a);
const ID = "22222222-2222-4222-8222-222222222222";
const note = (o = {}) => ({ id: ID, category: "task_updates", category_label: "Task updates", title: "Task approved", message: "Your task was approved.", destination: "/worker/my-tasks", is_read: false, created_at: "2026-12-01T10:00:00Z", ...o });

test("UI notification item: unread badge, safe internal link, mark-as-read control", { skip }, () => {
  const out = html(h(F.NotificationItem, { n: note() }));
  assert.match(out, /New/); assert.match(out, /href="\/worker\/my-tasks"/); assert.match(out, /Mark as read/); assert.match(out, /Task updates/); assert.match(out, /1 Dec 2026/);
});
test("UI notification item: read state offers 'Mark as unread' and no New badge", { skip }, () => {
  const out = html(h(F.NotificationItem, { n: note({ is_read: true }) }));
  assert.doesNotMatch(out, />New</); assert.match(out, /Mark as unread/);
});
test("UI notification item: an unsafe destination is never rendered as a link", { skip }, () => {
  for (const bad of ["https://evil.example/x", "//evil.example", "/admin/users", "javascript:alert(1)", "/worker/../admin", null]) {
    const out = html(h(F.NotificationItem, { n: note({ destination: bad }) }));
    assert.doesNotMatch(out, /<a /, String(bad)); assert.match(out, /Task approved/);
  }
});
test("UI notification item: text is escaped (no HTML injection)", { skip }, () => {
  const out = html(h(F.NotificationItem, { n: note({ title: "<img src=x onerror=alert(1)>", message: "<script>alert(1)</script>" }) }));
  assert.doesNotMatch(out, /<img|<script/); assert.match(out, /&lt;script&gt;/);
});
test("UI preferences: one labelled checkbox per category, reflecting the stored state", { skip }, () => {
  const items = [{ category: "task_updates", label: "Task updates", description: "d1", enabled: true }, { category: "wallet_updates", label: "Wallet updates", description: "d2", enabled: false }];
  const out = html(h(F.PreferencesForm, { items }));
  assert.match(out, /name="pref_task_updates"[^>]*checked|checked[^>]*name="pref_task_updates"/);
  assert.doesNotMatch(out, /name="pref_wallet_updates"[^>]*checked/); assert.match(out, /for="pref-wallet_updates"/); assert.match(out, /Save preferences/);
});
test("UI mark-all-read: disabled when nothing is unread; carries the category", { skip }, () => {
  assert.match(html(h(F.MarkAllReadForm, { category: null, disabled: true })), /\sdisabled=""/);
  const out = html(h(F.MarkAllReadForm, { category: "wallet_updates", disabled: false })); assert.match(out, /name="category" value="wallet_updates"/); assert.doesNotMatch(out, /\sdisabled=""/);
});
test("UI announcement form: audiences, groups, schedule + expiry, no user/role field; edit carries id + revision", { skip }, () => {
  const out = html(h(F.AnnouncementForm, { groups: [{ id: ID, name: "Beta testers" }], selected: [ID], canSchedule: true }));
  for (const l of ["All users", "Workers", "Advertisers", "Beta testers", "Scheduled time", "Expires", "Save draft"]) assert.ok(out.includes(l), l);
  assert.match(out, /name="groupIds" value="22222222-2222-4222-8222-222222222222"/); assert.doesNotMatch(out, /name="(userId|role|permission)"/);
  const edit = html(h(F.AnnouncementForm, { a: { id: ID, revision: 4, title: "T title", body: "B", target_workers: true }, groups: [], selected: [], canSchedule: false }));
  assert.match(edit, /name="id" value="22222222/); assert.match(edit, /name="revision" value="4"/); assert.match(edit, /\sdisabled=""/); assert.match(edit, /No user groups yet/);
});
test("UI announcement control: destructive actions need an explicit confirmation", { skip }, () => {
  const out = html(h(F.AnnouncementControl, { id: ID, kind: "publish", label: "Publish now", tone: "primary", confirm: "I confirm." }));
  assert.match(out, /type="checkbox"/); assert.match(out, /\sdisabled=""/); assert.match(out, /name="kind" value="publish"/);
  assert.match(html(h(F.AnnouncementControl, { id: ID, kind: "schedule", label: "Schedule", withTime: true })), /type="datetime-local"/);
});
test("UI group forms render", { skip }, () => {
  assert.match(html(h(F.GroupForm, {})), /Create group/);
  assert.match(html(h(F.GroupMemberForm, { groupId: ID, kind: "add", label: "Add members" })), /name="usernames"/);
  assert.match(html(h(F.GroupMemberForm, { groupId: ID, kind: "remove", userId: ID, label: "Remove" })), /name="userId"/);
});
test("UI bell: link to the shared inbox, unread badge capped at 99+, accessible name", { skip }, () => {
  const none = html(h(S.NotificationBell, { unread: 0 })); assert.match(none, /href="\/account\/notifications"/); assert.match(none, /aria-label="Notifications"/);
  const some = html(h(S.NotificationBell, { unread: 7 })); assert.match(some, /aria-label="Notifications, 7 unread"/); assert.match(some, />7</);
  assert.match(html(h(S.NotificationBell, { unread: 250 })), />99\+</);
});
