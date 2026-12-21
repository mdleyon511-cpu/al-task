import test from "node:test";
import assert from "node:assert/strict";
import { decideAccess, isMode, resolveModes, switchableModes, MODE_HOME } from "../../src/lib/dashboard/core/modes.ts";
import { closeMenu, isActive, isMenuOpen, menuKeyHandler, navFor, toggleMenu } from "../../src/lib/dashboard/core/nav.ts";
import { loadModes } from "../../src/lib/dashboard/core/data.ts";
import { mockDb, ME, OTHER } from "./helpers.mjs";

// ---- 3. Unauthorized role cannot access a mode
test("resolveModes keeps only worker/advertiser, de-duplicates, never yields admin", () => {
  assert.deepEqual(resolveModes([{ role: "advertiser" }, { role: "worker" }, { role: "worker" }]), ["worker", "advertiser"]);
  assert.deepEqual(resolveModes([{ role: "admin" }, { role: "super_admin" }, { role: "" }, { role: null }, {}]), []);
  assert.deepEqual(resolveModes(null), []);
  assert.equal(isMode("admin"), false);
});

test("decideAccess: held mode allowed; missing mode redirected, never allowed", () => {
  assert.deepEqual(decideAccess("worker", ["worker", "advertiser"]), { kind: "allow" });
  assert.deepEqual(decideAccess("advertiser", ["worker"]), { kind: "redirect", to: MODE_HOME.worker });
  assert.deepEqual(decideAccess("worker", ["advertiser"]), { kind: "redirect", to: "/advertiser" });
  assert.deepEqual(decideAccess("worker", []), { kind: "redirect", to: "/account" });
});

test("a request cannot grant itself a mode: access depends only on database rows", async () => {
  const { db } = mockDb({ user_roles: [{ user_id: ME, role: "worker" }, { user_id: OTHER, role: "advertiser" }] });
  const modes = await loadModes(db, ME);
  assert.equal(modes.status, "ok");
  assert.deepEqual(modes.data, ["worker"]);                    // other user's advertiser row is not mine
  assert.equal(decideAccess("advertiser", modes.data).kind, "redirect");
});

test("loadModes filters by the signed-in user and reports errors generically", async () => {
  const a = mockDb({ user_roles: [] });
  await loadModes(a.db, ME);
  assert.deepEqual(a.log[0].filters, [{ op: "eq", col: "user_id", val: ME }]);
  const e = await loadModes(mockDb({}, { errorOn: "user_roles" }).db, ME);
  assert.equal(e.status, "error");
  assert.ok(!JSON.stringify(e).includes("secret db detail"));
  const t = await loadModes(mockDb({}, { throwOn: "user_roles" }).db, ME);
  assert.equal(t.status, "error");
});

// ---- 4. mode switching
test("switcher lists only held modes in a stable order", () => {
  assert.deepEqual(switchableModes(["advertiser", "worker"]), ["worker", "advertiser"]);
  assert.deepEqual(switchableModes(["worker"]), ["worker"]);
  assert.deepEqual(switchableModes([]), []);
});

test("switching is plain navigation between fixed home paths (no role value is submitted)", () => {
  assert.equal(MODE_HOME.worker, "/worker");
  assert.equal(MODE_HOME.advertiser, "/advertiser");
  // each mode has its own nav; Advertiser has no worker routes and vice versa
  assert.ok(navFor("worker").every((i) => !i.href || !i.href.startsWith("/advertiser")));
  assert.ok(navFor("advertiser").every((i) => !i.href || !i.href.startsWith("/worker")));
});

// ---- 9. mobile navigation behaviour
test("nav: Find Tasks, My Tasks and Withdraw link to their Phase 06 pages; active state", () => {
  const w = navFor("worker");
  assert.equal(w.find((i) => i.id === "find-tasks")?.href, "/worker/tasks");
  assert.equal(w.find((i) => i.id === "my-tasks")?.href, "/worker/my-tasks");
  assert.equal(w.find((i) => i.id === "progress")?.href, "/worker/progress");
  assert.equal(w.find((i) => i.id === "progress")?.icon, "trophy");
  assert.equal(w.find((i) => i.id === "analytics")?.href, "/worker/analytics");
  assert.equal(w.find((i) => i.id === "analytics")?.icon, "trend");
  assert.equal(w.find((i) => i.id === "withdraw")?.href, "/worker/withdraw");
  const a = navFor("advertiser");
  assert.equal(a.find((i) => i.id === "campaigns")?.href, "/advertiser/campaigns");
  assert.equal(a.find((i) => i.id === "analytics")?.href, "/advertiser/analytics");
  assert.equal(a.find((i) => i.id === "analytics")?.icon, "trend");
  assert.equal(a.find((i) => i.id === "add-funds")?.href, "/advertiser/add-funds");
  assert.equal(isActive("/worker", "/worker"), true);
  assert.equal(isActive("/worker/", "/worker"), true);
  assert.equal(isActive("/worker/x", "/worker"), false);       // dashboard root is exact
  assert.equal(isActive("/profile/setup", "/profile"), true);
  assert.equal(isActive("/profiles", "/profile"), false);
  assert.equal(isActive("/worker", null), false);              // disabled items are never active
});

test("mobile menu: opens, closes on toggle, on Escape and on navigation", () => {
  let s = closeMenu();
  assert.equal(isMenuOpen(s, "/worker"), false);
  s = toggleMenu(s, "/worker");
  assert.equal(isMenuOpen(s, "/worker"), true);
  assert.equal(isMenuOpen(s, "/profile"), false);               // navigated away -> closed without any effect
  assert.equal(menuKeyHandler(s, "/worker", "Tab"), s);         // other keys keep it open
  assert.equal(menuKeyHandler(s, "/worker", "Escape"), null);
  assert.equal(toggleMenu(s, "/worker"), null);
  assert.equal(menuKeyHandler(null, "/worker", "Escape"), null);
  // reopening on a new page works after having navigated away
  assert.equal(isMenuOpen(toggleMenu(s, "/profile"), "/profile"), true);
});

// ---- focus trap logic (audit fix 2)
import { cycleFocus, FOCUSABLE_SELECTOR } from "../../src/lib/dashboard/core/nav.ts";
test("cycleFocus: Tab/Shift+Tab wrap inside the dialog, default behaviour elsewhere", () => {
  assert.equal(cycleFocus(0, 5, false), null);      // middle: browser default
  assert.equal(cycleFocus(3, 5, false), null);
  assert.equal(cycleFocus(4, 5, false), 0);         // Tab on last -> first
  assert.equal(cycleFocus(0, 5, true), 4);          // Shift+Tab on first -> last
  assert.equal(cycleFocus(2, 5, true), null);
  assert.equal(cycleFocus(-1, 5, false), 0);        // focus outside -> pulled in at the start
  assert.equal(cycleFocus(-1, 5, true), 4);         //                  or at the end
  assert.equal(cycleFocus(9, 5, false), 0);         // stale index
  assert.equal(cycleFocus(0, 1, false), 0);         // single control keeps focus on itself
  assert.equal(cycleFocus(0, 1, true), 0);
  assert.equal(cycleFocus(0, 0, false), null);      // nothing focusable
});

test("every Tab press from every start position stays inside a 6-control dialog (simulation)", () => {
  for (const shift of [false, true]) for (let start = -1; start < 6; start++) {
    let at = start;
    for (let i = 0; i < 40; i++) { const t = cycleFocus(at, 6, shift); at = t ?? (at < 0 ? (shift ? 5 : 0) : Math.max(0, Math.min(5, at + (shift ? -1 : 1)))); assert.ok(at >= 0 && at < 6); }
  }
});

test("focusable selector skips disabled controls and tabindex=-1", () => {
  assert.match(FOCUSABLE_SELECTOR, /button:not\(\[disabled\]\)/); assert.match(FOCUSABLE_SELECTOR, /a\[href\]/); assert.match(FOCUSABLE_SELECTOR, /tabindex="-1"/);
});
