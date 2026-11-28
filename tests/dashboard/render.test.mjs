// UI-level tests: real components rendered to HTML with react-dom/server.
// They need `typescript` and `react-dom` (both already project dependencies). If either
// cannot be loaded the suite is skipped (and says so) instead of failing.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire, register } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const fallback = process.env.TEST_NODE_MODULES; // optional: extra node_modules folder (sandbox use)
const resolveFrom = (() => {
  for (const base of [join(root, "package.json"), fallback && join(fallback, "x.js")].filter(Boolean)) {
    try { const r = createRequire(base); r.resolve("typescript"); r.resolve("react-dom/server"); return base; } catch { /* try next */ }
  }
  return null;
})();

const phase03Present = existsSync(join(root, "src/components/auth/Avatar.tsx")) || !!process.env.PHASE03_SRC;
const skip = !resolveFrom ? "typescript / react-dom not resolvable here" : !phase03Present ? "Phase 03 files not present next to the patch (run inside the integrated project)" : false;
let React, html, M;
if (!skip) {
  register("./loader.mjs", { parentURL: pathToFileURL(here + "/").href, data: { resolveFrom, src: join(root, "src"), fallbackSrc: process.env.PHASE03_SRC, stubs: join(here, "stubs") } });
  React = (await import("react")).default ?? (await import("react"));
  const server = await import("react-dom/server");
  html = (el) => (server.renderToStaticMarkup ?? server.default.renderToStaticMarkup)(el);
  const imp = (p) => import(pathToFileURL(join(root, "src", p)).href);
  M = {
    parts: await imp("components/dashboard/parts.tsx"),
    shell: await imp("components/dashboard/DashboardShell.tsx"),
    switcher: await imp("components/dashboard/ModeSwitcher.tsx"),
    sidebar: await imp("components/dashboard/SidebarNav.tsx"),
    mobile: await imp("components/dashboard/MobileNav.tsx"),
    brand: await imp("components/dashboard/Brand.tsx"),
    money: await imp("lib/dashboard/core/money.ts"),
    stats: await imp("lib/dashboard/core/stats.ts"),
  };
}
const h = (...a) => React.createElement(...a);
const ok = (data) => ({ status: "ok", data });
const err = (message) => ({ status: "error", message });
const NOW = new Date("2026-11-14T10:00:00Z");

test("render: Worker/Advertiser switch shows only authorised modes", { skip }, () => {
  const both = html(h(M.switcher.ModeSwitcher, { current: "worker", held: ["worker", "advertiser"] }));
  assert.match(both, /href="\/worker"[^>]*aria-current="page"/);
  assert.match(both, /href="\/advertiser"/);
  const one = html(h(M.switcher.ModeSwitcher, { current: "worker", held: ["worker"] }));
  assert.ok(!one.includes("/advertiser")); assert.match(one, /Worker mode/);
  const none = html(h(M.switcher.ModeSwitcher, { current: "worker", held: ["admin", "super_admin"] }));
  assert.ok(!/href=/.test(none), "an admin value never produces a switch link");
  assert.ok(!/admin/i.test(both));
});

test("render: sidebar — active state, Find Tasks / Withdraw are real links", { skip }, () => {
  globalThis.__TEST_PATHNAME__ = "/worker";
  const out = html(h(M.sidebar.SidebarNav, { mode: "worker" }));
  assert.match(out, /href="\/worker"[^>]*aria-current="page"/);
  assert.equal((out.match(/aria-current="page"/g) ?? []).length, 1);
  for (const label of ["Find Tasks", "Withdraw"]) {
    const i = out.indexOf(label); assert.ok(i > 0, label);
    const item = out.slice(out.lastIndexOf("<li", i), out.indexOf("</li>", i));
    assert.match(item, /href="\/worker\/(tasks|withdraw)"/); assert.ok(!/aria-disabled/.test(item), label + " must be a link"); assert.ok(!/Soon/.test(item));
  }
  globalThis.__TEST_PATHNAME__ = "/profile";
  const p = html(h(M.sidebar.SidebarNav, { mode: "worker" }));
  assert.match(p, /href="\/profile"[^>]*aria-current="page"/);
});

test("render: mobile nav is closed by default, labelled and controls the menu", { skip }, () => {
  globalThis.__TEST_PATHNAME__ = "/worker";
  const out = html(h(M.mobile.MobileNav, { brand: h("span", null, "brand") }, h("p", null, "MENU-BODY")));
  assert.match(out, /aria-expanded="false"/); assert.match(out, /aria-controls="mobile-menu"/);
  assert.match(out, /Open menu/); assert.match(out, /role="dialog"[^>]*aria-modal="true"/);
  assert.match(out, /<div hidden="">/);               // closed: not rendered visible / not focusable
  assert.match(out, /lg:hidden/);                      // desktop uses the sidebar instead
  assert.match(out, /id="mobile-menu"[^>]*tabindex="-1"/);   // dialog can receive focus when it has no focusable child (focus trap fallback)
});

test("render: shell has desktop sidebar + mobile menu, the exact logo file and wording, skip link", { skip }, () => {
  globalThis.__TEST_PATHNAME__ = "/worker";
  const out = html(h(M.shell.DashboardShell, { mode: "worker", held: ["worker", "advertiser"], email: "a@b.co" }, h("p", null, "CONTENT")));
  assert.match(out, /<aside class="hidden[^"]*lg:flex/);
  assert.match(out, /Skip to content/); assert.match(out, /<main id="main"/); assert.match(out, /CONTENT/);
  assert.ok(out.includes(`src="${M.brand.LOGO_SRC}"`));
  assert.equal(M.brand.LOGO_ALT, "AL Task — SOCIAL MEDIA EXCHANGE");
  assert.ok(out.includes("SOCIAL MEDIA EXCHANGE"));
  assert.equal((out.match(/<img /g) ?? []).length, 2);   // sidebar + mobile bar: the logo is always the image file
  assert.match(out, /Sign out/);
});

test("render: wallet card — empty wallet, zero balance, error, funded", { skip }, () => {
  const { WalletCard } = M.parts; const u = M.money.toUnits;
  const none = html(h(WalletCard, { wallet: ok(null) }));
  assert.match(none, /No wallet found/);
  const zero = html(h(WalletCard, { wallet: ok({ available: 0n, reserved: 0n, earned: 0n, withdrawn: 0n }) }));
  assert.match(zero, /\$0\.00/); assert.match(zero, /No funds yet/);
  const bad = html(h(WalletCard, { wallet: err("Your wallet could not be loaded. Please try again.") }));
  assert.match(bad, /role="alert"/); assert.match(bad, /could not be loaded/);
  const funded = html(h(WalletCard, { wallet: ok({ available: u("12.5"), reserved: u("2"), earned: u("20"), withdrawn: 0n }) }));
  assert.match(funded, /\$12\.50/); assert.match(funded, /\$2\.00 reserved/); assert.ok(!funded.includes("No funds yet"));
});

test("render: weekly chart — empty state, populated, error; accessible table", { skip }, () => {
  const { WeeklyChart } = M.parts;
  const days = (rows) => ({ ...M.stats.summariseEarnings(rows, NOW), truncated: false });
  const empty = html(h(WeeklyChart, { earnings: ok(days([])) }));
  assert.match(empty, /No earnings in the last 7 days yet/); assert.match(empty, /<table class="sr-only">/);
  const full = html(h(WeeklyChart, { earnings: ok(days([{ available_delta: "2", created_at: "2026-11-14T01:00:00Z" }])) }));
  assert.ok(!full.includes("No earnings in the last 7 days")); assert.match(full, /\$2\.00 in total/); assert.match(full, /height:100%/);
  assert.match(html(h(WeeklyChart, { earnings: err("Your earnings could not be loaded. Please try again.") })), /role="alert"/);
});

test("render: activity card — empty, list, error", { skip }, () => {
  const { ActivityCard } = M.parts; const u = M.money.toUnits;
  assert.match(html(h(ActivityCard, { recent: ok([]) })), /No wallet activity yet/);
  const list = html(h(ActivityCard, { recent: ok([{ id: "a", type: "worker_reward_credit", units: u("0.5"), at: "2026-11-14T08:05:00Z" }, { id: "b", type: "withdrawal_payout", units: u("-2"), at: "2026-11-01T07:00:00Z" }]) }));
  assert.match(list, /Task reward/); assert.match(list, /\+\$0\.50/); assert.match(list, /-\$2\.00/); assert.match(list, /14 Nov, 08:05 UTC/);
  assert.match(html(h(ActivityCard, { recent: err("Recent activity could not be loaded. Please try again.") })), /role="alert"/);
});

test("render: loading skeleton is announced; account notice only for restricted accounts", { skip }, () => {
  assert.match(html(h(M.parts.PageSkeleton)), /role="status"[^>]*>Loading/);
  const prof = (s) => ok({ username: "u", country: null, city: null, avatarUrl: null, accountStatus: s, raw: {} });
  assert.equal(html(h(M.parts.AccountNotice, { profile: prof("active") })), "");
  assert.match(html(h(M.parts.AccountNotice, { profile: prof("suspended") })), /suspended/);
});

test("render: profile card shows profile data, completion and the link to the profile page", { skip }, () => {
  const profile = ok({ username: "leyon_w", country: "Bangladesh", city: "Dhaka", avatarUrl: null, accountStatus: "active", raw: { username: "leyon_w", country: "Bangladesh" } });
  const out = html(h(M.parts.ProfileCard, { profile, email: "a@b.co" }));
  assert.match(out, /leyon_w/); assert.match(out, /Dhaka, Bangladesh/); assert.match(out, /href="\/profile\/setup"/); assert.match(out, /role="progressbar"/);
  const done = ok({ ...profile.data, raw: Object.fromEntries(["username","country","country_code","city","gender","postcode","primary_device","hobby","date_of_birth","occupation","preferred_language"].map((k) => [k, "x"])) });
  assert.match(html(h(M.parts.ProfileCard, { profile: done, email: "a@b.co" })), /href="\/profile"/);
  assert.match(html(h(M.parts.ProfileCard, { profile: err("Your profile could not be loaded. Please try again."), email: "a@b.co" })), /role="alert"/);
});
