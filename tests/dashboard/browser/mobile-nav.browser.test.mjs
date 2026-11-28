// REAL-BROWSER keyboard/focus tests for the mobile menu (Chromium via Playwright).
// Optional: needs `esbuild` and `playwright` (+ a Chromium build). They are not project dependencies, so this
// file SKIPS itself when they are missing. Sandbox/CI may set TEST_NODE_MODULES to a folder that has them.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "..", "..", "..", "src");
const bases = [join(resolve(here, "..", "..", ".."), "package.json"), process.env.TEST_NODE_MODULES && join(process.env.TEST_NODE_MODULES, "x.js")].filter(Boolean);
let esbuild, chromium, nodePath;
for (const b of bases) {
  try { const r = createRequire(b); esbuild = r("esbuild"); chromium = r("playwright").chromium; r.resolve("react-dom/client"); nodePath = dirname(r.resolve("react/package.json")).replace(/[\\/]react$/, ""); break; } catch { /* try next */ }
}
let browser, page, js;
const skip = esbuild && chromium ? false : "esbuild / playwright not available (optional real-browser test)";

const CSS = `[hidden]{display:none!important}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}
.fixed{position:fixed}.inset-0{inset:0}.inset-y-0{top:0;bottom:0}.left-0{left:0}.z-40{z-index:40}.z-50{z-index:50}.w-72{width:18rem}.bg-white{background:#fff}.bg-slate-900\\/40{background:rgba(15,23,42,.4)}
.flex{display:flex}.flex-col{flex-direction:column}.gap-4{gap:1rem}.p-4{padding:1rem}.grid{display:grid}.overflow-y-auto{overflow-y:auto}.self-end{align-self:flex-end}.items-center{align-items:center}.gap-3{gap:.75rem}.px-3{padding-left:.75rem;padding-right:.75rem}.py-2\\.5{padding-top:.625rem;padding-bottom:.625rem}.h-5{height:1.25rem}.w-5{width:1.25rem}.h-10{height:2.5rem}.w-10{width:2.5rem}.inline-flex{display:inline-flex}.justify-center{justify-content:center}.block{display:block}.space-y-1>*+*{margin-top:.25rem}ul{list-style:none;padding:0;margin:0}`;

test.before(async () => {
  if (skip) return;
  const out = await esbuild.build({
    entryPoints: [join(here, "harness.jsx")], bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    define: { "process.env.NODE_ENV": '"development"' }, nodePaths: [nodePath],
    alias: { "next/link": join(here, "link-stub.jsx"), "next/navigation": join(here, "nav-stub.js") },
    plugins: [{ name: "at-alias", setup(b) { b.onResolve({ filter: /^@\// }, (a) => ({ path: [".ts", ".tsx"].map((e) => join(src, a.path.slice(2)) + e).find(existsSync) })); } }],
    loader: { ".ts": "ts", ".tsx": "tsx", ".jsx": "jsx", ".js": "js" },
  });
  js = out.outputFiles[0].text;
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); });

async function fresh(viewport = { width: 390, height: 800 }) {
  page = await browser.newPage({ viewport });
  const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(`<style>${CSS}</style><div id="root"></div>`);
  await page.addScriptTag({ content: js });
  await page.waitForSelector("#mobile-menu", { state: "attached" });
  return errors;
}
const active = () => page.evaluate(() => { const a = document.activeElement; return a ? (a.id || a.textContent?.trim() || a.tagName) : null; });
const insideDialog = () => page.evaluate(() => !!document.activeElement?.closest("#mobile-menu"));
const isOpen = () => page.locator("#mobile-menu").isVisible();
const trigger = () => page.locator('button[aria-controls="mobile-menu"]');
const open = async () => { await trigger().click(); await page.waitForSelector("#mobile-menu", { state: "visible" }); };

test("browser: opens, focus moves into the dialog (close button), aria-expanded true", { skip }, async () => {
  const errors = await fresh(); assert.equal(await isOpen(), false);
  await open();
  assert.equal(await trigger().getAttribute("aria-expanded"), "true");
  assert.equal(await active(), "Close menu");
  assert.deepEqual(errors, []); await page.close();
});

test("browser: Tab and Shift+Tab never leave the open dialog (many presses, both directions)", { skip }, async () => {
  await fresh(); await open();
  const n = await page.locator("#mobile-menu").evaluate((d, sel) => d.querySelectorAll(sel).length, 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])');
  assert.ok(n >= 5, `expected several focusable controls, got ${n}`);
  const seen = new Set();
  for (let i = 0; i < n * 2 + 3; i++) { await page.keyboard.press("Tab"); assert.equal(await insideDialog(), true, `Tab #${i + 1} left the dialog`); seen.add(await active()); }
  assert.equal(seen.size, n, "Tab must visit every control and wrap around");
  for (let i = 0; i < n * 2 + 3; i++) { await page.keyboard.press("Shift+Tab"); assert.equal(await insideDialog(), true, `Shift+Tab #${i + 1} left the dialog`); }
  await page.close();
});

test("browser: wraps — Tab on the last control goes to the first, Shift+Tab on the first goes to the last", { skip }, async () => {
  await fresh(); await open();
  assert.equal(await active(), "Close menu");
  await page.keyboard.press("Shift+Tab"); assert.equal(await active(), "signout");   // first -> last
  await page.keyboard.press("Tab"); assert.equal(await active(), "Close menu");       // last -> first
  await page.close();
});

test("browser: if focus is outside the open dialog, Tab pulls it back in", { skip }, async () => {
  await fresh(); await open();
  await page.evaluate(() => document.getElementById("outside").focus());
  assert.equal(await insideDialog(), false);
  await page.keyboard.press("Tab"); assert.equal(await insideDialog(), true);
  await page.evaluate(() => document.getElementById("outside").focus());
  await page.keyboard.press("Shift+Tab"); assert.equal(await insideDialog(), true);
  await page.close();
});

test("browser: Find Tasks and Withdraw are real links and reachable by Tab", { skip }, async () => {
  await fresh(); await open();
  const names = new Set();
  for (let i = 0; i < 20; i++) { await page.keyboard.press("Tab"); names.add(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? "")); }
  assert.ok([...names].some((t) => /Find Tasks/.test(t)) && [...names].some((t) => /Withdraw/.test(t)), [...names].join("|"));
  assert.ok([...names].some((t) => /Dashboard/.test(t)) && [...names].some((t) => /Profile/.test(t)));
  await page.close();
});

test("browser: Escape closes the menu and focus returns to the menu button", { skip }, async () => {
  await fresh(); await open();
  await page.keyboard.press("Tab"); await page.keyboard.press("Escape");
  assert.equal(await isOpen(), false);
  assert.equal(await trigger().getAttribute("aria-expanded"), "false");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-controls")), "mobile-menu");
  await page.close();
});

test("browser: backdrop click closes and restores focus to the menu button", { skip }, async () => {
  await fresh(); await open();
  await page.mouse.click(370, 400);                                         // right of the 18rem dialog = backdrop
  assert.equal(await isOpen(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-controls")), "mobile-menu");
  await page.close();
});

test("browser: close button closes and restores focus; the menu can be reopened and trapped again", { skip }, async () => {
  await fresh(); await open();
  await page.getByRole("button", { name: "Close menu" }).click();
  assert.equal(await isOpen(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-controls")), "mobile-menu");
  await open(); await page.keyboard.press("Tab"); assert.equal(await insideDialog(), true);
  await page.close();
});

test("browser: navigating (tapping a menu link) closes the menu, URL state changes, focus returns to the menu button", { skip }, async () => {
  await fresh(); await open();
  await page.locator("#mobile-menu").getByRole("link", { name: "Profile" }).click({ timeout: 3000 });
  assert.equal(await page.locator("#path").textContent(), "/profile");
  assert.equal(await isOpen(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-controls")), "mobile-menu");
  await page.close();
});

test("browser: desktop navigation and the mode switcher are unaffected (work without the mobile menu)", { skip }, async () => {
  const errors = await fresh({ width: 1280, height: 800 });
  await page.locator("#desktop").getByRole("link", { name: "Advertiser" }).click();
  assert.equal(await page.locator("#path").textContent(), "/advertiser");
  await page.locator("#desktop").getByRole("link", { name: "Profile" }).click();
  assert.equal(await page.locator("#path").textContent(), "/profile");
  assert.equal(await isOpen(), false);
  // keyboard Tab on the page is not trapped while the menu is closed
  await page.evaluate(() => document.getElementById("outside").focus()); await page.keyboard.press("Tab");
  assert.equal(await insideDialog(), false);
  assert.deepEqual(errors, []); await page.close();
});
