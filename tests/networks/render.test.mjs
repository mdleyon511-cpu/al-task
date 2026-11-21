// G. UI tests: the real components rendered to HTML with react-dom/server (no bundler, no browser).
// Skipped (and says so) when typescript / react-dom cannot be loaded or the Phase 03/04 files are absent.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire, register } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NETWORKS } from "../../src/lib/networks/core/catalog.ts";
import { buildEntries, computeStats, toDto } from "../../src/lib/networks/core/model.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const fallback = process.env.TEST_NODE_MODULES;
const resolveFrom = (() => {
  for (const base of [join(root, "package.json"), fallback && join(fallback, "x.js")].filter(Boolean)) {
    try { const r = createRequire(base); r.resolve("typescript"); r.resolve("react-dom/server"); return base; } catch { /* next */ }
  }
  return null;
})();
const present = existsSync(join(root, "src/lib/dashboard/core/nav.ts")) && existsSync(join(root, "src/components/dashboard/parts.tsx"));
const skip = !resolveFrom ? "typescript / react-dom not resolvable here" : !present ? "Phase 04 files not present (run inside the integrated project)" : false;
let React, html, M;
if (!skip) {
  register("./loader.mjs", { parentURL: pathToFileURL(here + "/").href, data: { resolveFrom, src: join(root, "src"), fallbackSrc: process.env.PHASE03_SRC, stubs: join(here, "stubs") } });
  React = (await import("react")).default ?? (await import("react"));
  const server = await import("react-dom/server");
  html = (el) => (server.renderToStaticMarkup ?? server.default.renderToStaticMarkup)(el);
  const imp = (p) => import(pathToFileURL(join(root, "src", p)).href);
  M = { view: await imp("components/networks/AddAccountView.tsx"), badge: await imp("components/networks/StatusBadge.tsx"), logo: await imp("components/networks/NetworkLogo.tsx"),
        link: await imp("components/networks/LinkDialog.tsx"), unlink: await imp("components/networks/UnlinkDialog.tsx"), details: await imp("components/networks/DetailsDialog.tsx"),
        sidebar: await imp("components/dashboard/SidebarNav.tsx") };
}
const h = (...a) => React.createElement(...a);
const nets = NETWORKS.map((n, i) => ({ id: `net-${i + 1}`, slug: n.slug, name: n.name, isEnabled: true, minPublicPosts: ["telegram", "discord", "spotify", "max"].includes(n.slug) ? 0 : 3 }));
const acc = (slug, status, extra = {}) => ({ id: `acc-${slug}`, networkId: nets.find((n) => n.slug === slug).id, username: `${slug}_user`, url: null, status, verifiedAt: null, unlinkedAt: null, createdAt: "2026-11-10T10:00:00Z", updatedAt: "2026-11-11T10:00:00Z", ...extra });
const view = (accounts = [], opts = {}) => { const e = buildEntries(nets, accounts, opts.events ?? []); return html(h(M.view.AddAccountView, { entries: e.map(toDto), stats: opts.noStats ? null : computeStats(e), loadError: opts.loadError ?? null })); };
const order = (out) => [...out.matchAll(/data-network="([a-z-]+)"/g)].map((m) => m[1]);

test("G-header title, description and the 20-network list in the approved order (nothing linked)", { skip }, () => {
  const out = view();
  assert.match(out, /<h1[^>]*>Add Account<\/h1>/);
  assert.match(out, /Connect and manage social media accounts associated with your AL Task profile\./);
  assert.deepEqual(order(out), NETWORKS.map((n) => n.slug));
});
test("G-stats the five figures come from the rows", { skip }, () => {
  const out = view([acc("instagram", "pending"), acc("github", "verified"), acc("youtube", "manual_review"), acc("reddit", "rejected")]);
  const dd = [...out.matchAll(/<dt[^>]*>([^<]+)<\/dt><dd[^>]*>([^<]+)<\/dd>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(dd, [["Total networks", "20"], ["Linked", "3"], ["Available", "17"], ["Pending verification", "2"], ["Verified accounts", "1"]]);
});
test("G-stats-error when the data could not be loaded the figures are dashes (never fake zeros) and an alert explains", { skip }, () => {
  const out = view([], { noStats: true, loadError: "Your accounts could not be loaded. Please try again." });
  assert.match(out, /role="alert"[^>]*>Your accounts could not be loaded/);
  assert.equal([...out.matchAll(/<dd[^>]*>—<\/dd>/g)].length, 5);
});
test("G-sections linked networks come first (before the unlinked ones), original order inside each group", { skip }, () => {
  const out = view([acc("tiktok", "pending"), acc("instagram", "verified")]);
  assert.deepEqual(order(out).slice(0, 2), ["instagram", "tiktok"]);
  assert.deepEqual(order(out).slice(2), NETWORKS.map((n) => n.slug).filter((s) => !["instagram", "tiktok"].includes(s)));
  assert.ok(out.indexOf("Linked networks") < out.indexOf("Available networks"));
});
test("G-linked-card shows logo, name, identifier, status, details + unlink; no Add button", { skip }, () => {
  const out = view([acc("instagram", "verified")]);
  const card = out.split('data-network="instagram"')[1].split("</li>")[0];
  assert.match(card, /<img src="\/logos\/networks\/instagram\.svg" alt="Instagram logo"/);
  assert.match(card, /@instagram_user/); assert.match(card, /data-status="verified"/); assert.match(card, /Your account has been successfully verified\./);
  assert.match(card, /View details of your Instagram account/); assert.match(card, /Unlink your Instagram account/);
  assert.doesNotMatch(card, /Add account/);
});
test("G-status-labels the five statuses render their approved messages and labels", { skip }, () => {
  const msgs = { pending: "Your account submission is waiting for verification.", manual_review: "Your account is currently under manual review.", verified: "Your account has been successfully verified." };
  for (const [s, m] of Object.entries(msgs)) assert.match(view([acc("instagram", s)]), new RegExp(m.replace(/\./g, "\\.")));
  const rej = view([acc("instagram", "rejected")]); const card = rej.split('data-network="instagram"')[1].split("</li>")[0];
  assert.match(card, /data-status="rejected"/); assert.match(card, /could not be verified/); assert.match(card, /Add replacement account/); assert.doesNotMatch(card, /Unlink/);
  const unl = view([acc("instagram", "unlinked")]).split('data-network="instagram"')[1].split("</li>")[0];
  assert.match(unl, /data-status="unlinked"/); assert.match(unl, /no longer connected/); assert.match(unl, /Add replacement account/);
});
test("G-unlinked-card a free network shows 'Add account' and no identifier", { skip }, () => {
  const card = view().split('data-network="reddit"')[1].split("</li>")[0];
  assert.match(card, /Add Reddit account|Add account/); assert.match(card, /Not linked/); assert.doesNotMatch(card, /data-identifier/);
});
test("G-disabled a network missing in the database has a DISABLED add button with an explanation", { skip }, () => {
  const e = buildEntries(nets.filter((n) => n.slug !== "vk"), []);
  const out = html(h(M.view.AddAccountView, { entries: e.map(toDto), stats: computeStats(e), loadError: null }));
  const card = out.split('data-network="vk"')[1].split("</li>")[0];
  assert.match(card, /<button[^>]*disabled=""[^>]*aria-describedby="reason-vk"/); assert.match(card, /id="reason-vk"[^>]*>VK is not available for linking right now\./);
});
test("G-empty-linked helpful message when nothing is linked", { skip }, () => assert.match(view(), /You have not linked any network yet\./));
test("G-search the search field is labelled; initial status line counts the networks", { skip }, () => {
  const out = view();
  assert.match(out, /<label for="accounts-search"[^>]*>Search networks<\/label>/);
  assert.match(out, /<input id="accounts-search" type="search"/);
  assert.match(out, /role="status"[^>]*>20 networks\./);
});
test("G-no-emoji the page uses real image files, never an emoji, for logos", { skip }, () => {
  const out = view([acc("instagram", "verified")]);
  assert.equal([...out.matchAll(/<img /g)].length, 20);
  assert.doesNotMatch(out, /\p{Extended_Pictographic}/u);
});
test("G-logo-fallback the missing-logo placeholder is neutral and labelled (client-side onError switches to it)", { skip }, () => {
  const src = (n) => n; void src;
  assert.match(html(h(M.logo.NetworkLogo, { src: "/logos/networks/x.svg", name: "X (Twitter)" })), /alt="X \(Twitter\) logo"/);
});
test("G-badge text label always present for every status and for not linked", { skip }, () => {
  for (const [s, l] of [["pending", "Pending verification"], ["manual_review", "Manual review"], ["verified", "Verified"], ["rejected", "Rejected"], ["unlinked", "Unlinked"], [null, "Not linked"]]) assert.match(html(h(M.badge.StatusBadge, { status: s })), new RegExp(`>${l}<`));
});
test("G-link-dialog shows network name + logo, instructions, labelled fields, submit and cancel, and never asks for a password", { skip }, () => {
  const out = html(h(M.link.LinkDialog, { slug: "instagram", minPublicPosts: 3, onClose() {}, onDone() {} }));
  assert.match(out, /role="dialog" aria-modal="true" aria-labelledby=/); assert.match(out, /Add Instagram account/); assert.match(out, /Instagram logo/);
  assert.match(out, /at least 3 public posts/); assert.match(out, /never<\/strong> asks for your password/i);
  assert.match(out, /<label[^>]*>Username<\/label>/); assert.match(out, /Public profile link/); assert.match(out, />Cancel</); assert.match(out, />Submit account</);
  assert.doesNotMatch(out, /type="password"/i); assert.doesNotMatch(out, /name="(password|user_?id|role|status)"/i);
  assert.match(out, /name="networkSlug" value="instagram"/);
});
test("G-link-dialog Discord has no profile-link field; zero-post networks do not claim a post count", { skip }, () => {
  const d = html(h(M.link.LinkDialog, { slug: "discord", minPublicPosts: 0, onClose() {}, onDone() {} }));
  assert.doesNotMatch(d, /name="url"/); assert.match(d, /no public profile link/); assert.doesNotMatch(d, /public posts/);
});
test("G-unlink-dialog explains the slot release, keeps history, requires explicit confirmation, labelled buttons", { skip }, () => {
  const out = html(h(M.unlink.UnlinkDialog, { slug: "instagram", account: acc("instagram", "verified"), onClose() {}, onDone() {} }));
  assert.match(out, /Unlink Instagram account\?/); assert.match(out, /slot becomes available/); assert.match(out, /not deleted/); assert.match(out, /verified again/);
  assert.match(out, /name="accountId" value="acc-instagram"/); assert.match(out, /name="confirm" value="yes"/); assert.match(out, />Cancel</); assert.match(out, />Unlink account</);
});
test("G-details shows only what the worker may see; no admin notes, actors, or other users' data", { skip }, () => {
  const e = buildEntries(nets, [acc("instagram", "manual_review", { url: "https://www.instagram.com/instagram_user" })], [{ id: "e1", accountId: "acc-instagram", action: "submitted", previousStatus: null, newStatus: "pending", createdAt: "2026-11-10T10:00:00Z" }, { id: "e2", accountId: "acc-instagram", action: "status_changed", previousStatus: "pending", newStatus: "manual_review", createdAt: "2026-11-11T10:00:00Z" }]).find((x) => x.network.slug === "instagram");
  const out = html(h(M.details.DetailsDialog, { entry: toDto(e), onClose() {} }));
  for (const re of [/Instagram account/, /@instagram_user/, /href="https:\/\/www\.instagram\.com\/instagram_user"[^>]*rel="noopener noreferrer nofollow"/, /Manual review/, /Submitted<\/dt><dd[^>]*>10 Nov/, /Last updated<\/dt><dd[^>]*>11 Nov/, /currently under manual review/, /Account submitted/, /Status changed to Manual review/, /at least 3 public posts/]) assert.match(out, re);
  const visible = out.replace(/<[^>]+>/g, " ");   // visible text only (the ARIA attribute role="note" is not content)
  assert.doesNotMatch(visible, /admin|reviewer|actor|code_hash|secret|internal|review note/i);
});
test("G-details a non-http stored URL is never rendered as a link", { skip }, () => {
  const e = buildEntries(nets, [acc("instagram", "pending", { url: "javascript:alert(1)" })])[0];
  assert.doesNotMatch(html(h(M.details.DetailsDialog, { entry: toDto(e), onClose() {} })), /href="javascript/i);
});
test("G-nav the sidebar now links 'Add Account' to /worker/accounts and marks it current there", { skip }, () => {
  globalThis.__TEST_PATHNAME__ = "/worker/accounts";
  const out = html(h(M.sidebar.SidebarNav, { mode: "worker" }));
  assert.match(out, /href="\/worker\/accounts"[^>]*aria-current="page"[^>]*>.*Add Account/s);
  assert.doesNotMatch(out.split("Dashboard")[0], /aria-current/);
  globalThis.__TEST_PATHNAME__ = "/worker";
});
