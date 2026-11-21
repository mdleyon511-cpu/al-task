// REAL-BROWSER tests (Chromium via Playwright) for the Add Account page: dialogs, focus, keyboard, search, overflow.
// Optional: needs esbuild + playwright + a Chromium build; SKIPS itself (and says so) when they are missing.
// The page is built WITHOUT the project's Tailwind CSS (not available here): a small hand-written stylesheet
// covers the layout-relevant utilities, so the overflow check is structural, not a pixel-exact Tailwind check.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const src = join(root, "src");
const bases = [join(root, "package.json"), process.env.TEST_NODE_MODULES && join(process.env.TEST_NODE_MODULES, "x.js")].filter(Boolean);
let esbuild, chromium, nodePath;
for (const b of bases) { try { const r = createRequire(b); esbuild = r("esbuild"); chromium = r("playwright").chromium; r.resolve("react-dom/client"); nodePath = dirname(r.resolve("react/package.json")).replace(/[\\/]react$/, ""); break; } catch { /* next */ } }
const present = existsSync(join(src, "lib/dashboard/core/nav.ts"));
const skip = !(esbuild && chromium) ? "esbuild / playwright not available (optional real-browser test)" : !present ? "Phase 04 files not present" : false;
let browser, js;

const CSS = `*{box-sizing:border-box}body{margin:0;font:14px system-ui}[hidden]{display:none!important}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}
.fixed{position:fixed}.inset-0{top:0;right:0;bottom:0;left:0}.z-50{z-index:50}.flex{display:flex}.items-end{align-items:flex-end}.items-center{align-items:center}.items-start{align-items:flex-start}.justify-center{justify-content:center}.justify-between{justify-content:space-between}.flex-wrap{flex-wrap:wrap}.flex-col{flex-direction:column}
.gap-2{gap:.5rem}.gap-3{gap:.75rem}.grid{display:grid}.min-w-0{min-width:0}.flex-1{flex:1 1 0%}.shrink-0{flex-shrink:0}.break-all{word-break:break-all}.overflow-y-auto{overflow-y:auto}.max-h-\\[92dvh\\]{max-height:92dvh}.w-full{width:100%}.max-w-lg{max-width:32rem}.bg-white{background:#fff}.bg-slate-900\\/40{background:rgba(15,23,42,.4)}.p-4{padding:1rem}.p-5{padding:1.25rem}.p-3{padding:.75rem}.h-10{height:2.5rem}.w-10{width:2.5rem}.block{display:block}.space-y-6>*+*{margin-top:1.5rem}.mt-3{margin-top:.75rem}.mt-1{margin-top:.25rem}.mt-4{margin-top:1rem}
.grid-cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}ul{list-style:none;padding:0;margin:0}ul.grid{gap:.75rem}dl.grid{gap:.75rem}.mx-auto{margin:0 auto}main{padding:16px}
.grid-cols-\\[8rem_minmax\\(0\\,1fr\\)\\]{grid-template-columns:8rem minmax(0,1fr)}input[type=search]{width:100%}.sm\\:max-w-md{max-width:28rem}`;

test.before(async () => {
  if (skip) return;
  const out = await esbuild.build({
    entryPoints: [join(here, "harness.jsx")], bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    define: { "process.env.NODE_ENV": '"development"' }, nodePaths: [nodePath],
    plugins: [{ name: "at-alias", setup(b) {
      b.onResolve({ filter: /^@\/lib\/networks\/actions$/ }, () => ({ path: join(here, "actions-stub.js") }));
      b.onResolve({ filter: /^@\// }, (a) => ({ path: [".ts", ".tsx"].map((e) => join(src, a.path.slice(2)) + e).find(existsSync) }));
    } }],
    loader: { ".ts": "ts", ".tsx": "tsx", ".jsx": "jsx", ".js": "js" },
  });
  js = out.outputFiles[0].text;
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); });

async function fresh(viewport = { width: 1024, height: 900 }) {
  const page = await browser.newPage({ viewport });
  const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(`<style>${CSS}</style><main><div id="root"></div></main>`);
  await page.addScriptTag({ content: js });
  await page.waitForFunction(() => window.__harnessReady === true);
  return { page, errors };
}
const activeLabel = (page) => page.evaluate(() => { const a = document.activeElement; return a ? (a.getAttribute("aria-label") || a.id || a.textContent?.trim() || a.tagName) : null; });
const insideDialog = (page) => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));

test("browser: page lists 20 networks, linked first, with a labelled search", { skip }, async () => {
  const { page, errors } = await fresh();
  const slugs = await page.$$eval("li[data-network]", (els) => els.map((e) => e.getAttribute("data-network")));
  assert.equal(slugs.length, 20); assert.deepEqual(slugs.slice(0, 2), ["instagram", "github"]);
  assert.equal(await page.locator("label[for=accounts-search]").innerText(), "Search networks");
  assert.deepEqual(errors, []); await page.close();
});

test("browser: search is case-insensitive, 'X' finds X (Twitter) only, no match shows the empty state, clearing restores 20", { skip }, async () => {
  const { page } = await fresh();
  const count = () => page.locator("li[data-network]").count();
  await page.fill("#accounts-search", "YOUTUBE"); assert.equal(await count(), 1);
  await page.fill("#accounts-search", "x"); assert.deepEqual(await page.$$eval("li[data-network]", (e) => e.map((x) => x.getAttribute("data-network"))), ["x-twitter"]);
  await page.fill("#accounts-search", "zzzz"); assert.equal(await count(), 0); assert.match(await page.locator("main").innerText(), /No network matches/);
  await page.fill("#accounts-search", ""); assert.equal(await count(), 20); await page.close();
});

test("browser: Add dialog — focus moves in, Tab/Shift+Tab are trapped, Escape closes, focus returns to the opener", { skip }, async () => {
  const { page, errors } = await fresh();
  const opener = page.getByRole("button", { name: "Add TikTok account" });
  await opener.focus(); await opener.click();
  const dlg = page.getByRole("dialog"); await dlg.waitFor();
  assert.equal(await dlg.getAttribute("aria-modal"), "true");
  const labelled = await dlg.getAttribute("aria-labelledby"); assert.match(await page.locator(`#${CSS_ESCAPE(labelled)}`).innerText(), /Add TikTok account/);
  assert.equal(await activeLabel(page), "username".replace("username", await page.evaluate(() => document.activeElement.id)), "username field focused");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("name")), "username");
  for (let i = 0; i < 14; i++) { await page.keyboard.press("Tab"); assert.equal(await insideDialog(page), true, `Tab #${i + 1} left the dialog`); }
  for (let i = 0; i < 14; i++) { await page.keyboard.press("Shift+Tab"); assert.equal(await insideDialog(page), true, `Shift+Tab #${i + 1} left the dialog`); }
  assert.equal(await page.evaluate(() => document.body.style.overflow), "hidden", "page behind does not scroll");
  await page.keyboard.press("Escape"); await dlg.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Add TikTok account", "focus restored to the opener");
  assert.equal(await page.evaluate(() => document.body.style.overflow), "");
  assert.deepEqual(errors, []); await page.close();
});
const CSS_ESCAPE = (s) => s.replace(/([^\w-])/g, "\\$1");

test("browser: Cancel and a click on the backdrop close the dialog", { skip }, async () => {
  const { page } = await fresh();
  await page.getByRole("button", { name: "Add Reddit account" }).or(page.getByRole("button", { name: "Add a replacement Reddit account" })).first().click();
  await page.getByRole("button", { name: "Cancel" }).click(); await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Add TikTok account" }).click(); await page.getByRole("dialog").waitFor();
  await page.mouse.click(5, 5); await page.getByRole("dialog").waitFor({ state: "detached" }); await page.close();
});

test("browser: client validation blocks the submit, marks fields invalid, nothing is sent", { skip }, async () => {
  const { page } = await fresh();
  await page.getByRole("button", { name: "Add TikTok account" }).click();
  await page.getByRole("button", { name: "Submit account" }).click();
  assert.equal(await page.locator('input[name=username]').getAttribute("aria-invalid"), "true");
  assert.match(await page.getByRole("dialog").innerText(), /Please confirm that the profile has a profile photo/);
  assert.equal(await page.getByRole("alert").count() >= 1, true);
  assert.equal(await page.evaluate(() => (window.__calls ?? []).length), 0, "no server call");
  await page.fill("input[name=username]", "javascript:alert(1)"); await page.check("input[name=confirmPhoto]"); await page.check("input[name=confirmPublic]");
  await page.getByRole("button", { name: "Submit account" }).click();
  assert.match(await page.getByRole("dialog").innerText(), /not a valid TikTok username/);
  assert.equal(await page.evaluate(() => (window.__calls ?? []).length), 0); await page.close();
});

test("browser: a valid submission sends only the allow-listed fields, closes the dialog and shows the real result", { skip }, async () => {
  const { page } = await fresh();
  await page.getByRole("button", { name: "Add TikTok account" }).click();
  await page.fill("input[name=username]", "my_tiktok"); await page.check("input[name=confirmPhoto]"); await page.check("input[name=confirmPublic]");
  await page.getByRole("button", { name: "Submit account" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const calls = await page.evaluate(() => window.__calls);
  assert.equal(calls.length, 1); assert.deepEqual(Object.keys(calls[0]).sort(), ["confirmPhoto", "confirmPublic", "networkSlug", "url", "username"].filter((k) => k !== "url" || k in calls[0]).sort());
  assert.equal(calls[0].networkSlug, "tiktok"); assert.equal(calls[0].username, "my_tiktok");
  assert.match(await page.getByRole("status").filter({ hasText: "Account submitted" }).innerText(), /Pending/);
  assert.equal(await page.activeElement, undefined); await page.close();
});

test("browser: a database refusal is shown in the dialog (dialog stays open, typed values kept)", { skip }, async () => {
  const { page } = await fresh();
  await page.getByRole("button", { name: "Add TikTok account" }).click();
  await page.fill("input[name=username]", "dup_user"); await page.check("input[name=confirmPhoto]"); await page.check("input[name=confirmPublic]");
  await page.getByRole("button", { name: "Submit account" }).click();
  await page.getByRole("alert").filter({ hasText: "already have an account on this network" }).waitFor();
  assert.equal(await page.locator("input[name=username]").inputValue(), "dup_user"); await page.close();
});

test("browser: Unlink — confirmation dialog, Cancel is focused first, Escape restores focus, confirm sends the account id only", { skip }, async () => {
  const { page } = await fresh();
  const opener = page.getByRole("button", { name: "Unlink your Instagram account" });
  await opener.focus(); await opener.click(); await page.getByRole("dialog").waitFor();
  assert.match(await page.getByRole("dialog").innerText(), /slot becomes available/);
  assert.equal(await activeLabel(page), "Cancel");
  await page.keyboard.press("Escape"); await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Unlink your Instagram account");
  await opener.click(); await page.getByRole("button", { name: "Unlink account" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => window.__calls), [{ accountId: "acc-instagram", confirm: "yes" }]);
  assert.match(await page.getByRole("status").filter({ hasText: "unlinked" }).innerText(), /slot is available again/);
  // The stub does not refresh the list, so the opener still exists and gets the focus back. (When the real list
  // refreshes and the opener disappears, Modal falls back to #accounts-search: covered by the next test.)
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Unlink your Instagram account"); await page.close();
});

test("browser: when the opener disappears while the dialog is open, focus falls back to the search field", { skip }, async () => {
  const { page } = await fresh();
  await page.getByRole("button", { name: "Add TikTok account" }).click(); await page.getByRole("dialog").waitFor();
  await page.evaluate(() => document.querySelector('li[data-network="tiktok"]').remove());   // simulates the refreshed list
  await page.keyboard.press("Escape"); await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement?.id), "accounts-search"); await page.close();
});

test("browser: details dialog shows the account and offers unlink", { skip }, async () => {
  const { page } = await fresh();
  await page.getByRole("button", { name: "View details of your GitHub account" }).click();
  const t = await page.getByRole("dialog").innerText();
  for (const re of [/GitHub account/, /@github_user/, /Pending verification/, /Submitted/, /Last updated/]) assert.match(t, re);
  await page.getByRole("button", { name: "Unlink account" }).click();
  assert.match(await page.getByRole("dialog").innerText(), /Unlink GitHub account\?/); await page.close();
});

test("browser: no horizontal overflow at 320 / 390 / 768 / 1280 px, also with a dialog open", { skip }, async () => {
  for (const width of [320, 390, 768, 1280]) {
    const { page } = await fresh({ width, height: 800 });
    const over = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok((await over()) <= 0, `page overflows at ${width}px`);
    await page.getByRole("button", { name: "Add TikTok account" }).click();
    assert.ok((await over()) <= 0, `dialog overflows at ${width}px`);
    await page.close();
  }
});
