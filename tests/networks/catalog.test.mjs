// A. Network catalog tests.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NETWORKS, NETWORK_COUNT, getNetwork, searchNetworks, supportsProfileUrl } from "../../src/lib/networks/core/catalog.ts";

const here = dirname(fileURLToPath(import.meta.url));
const APPROVED = ["Instagram", "YouTube", "Threads", "X (Twitter)", "LinkedIn", "GitHub", "TikTok", "Telegram", "Reddit", "SoundCloud", "Discord", "Quora", "Spotify", "Facebook", "Snapchat", "Pinterest", "Likee", "VK", "Bluesky", "MAX"];
const items = NETWORKS.map((network) => ({ network }));
const names = (list) => list.map((i) => i.network.name);

test("A1 exactly 20 networks", () => { assert.equal(NETWORKS.length, 20); assert.equal(NETWORK_COUNT, 20); });
test("A2 names are the approved ones, in the approved order", () => assert.deepEqual(NETWORKS.map((n) => n.name), APPROVED));
test("A3 no duplicate names or slugs; slugs are lowercase kebab-case", () => {
  assert.equal(new Set(NETWORKS.map((n) => n.name)).size, 20);
  assert.equal(new Set(NETWORKS.map((n) => n.slug)).size, 20);
  for (const n of NETWORKS) assert.match(n.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});
test("A4 every network has a username rule, a hint, a placeholder, a logo path under /logos/networks", () => {
  for (const n of NETWORKS) {
    assert.ok(n.username instanceof RegExp && n.usernameHint && n.usernamePlaceholder, n.slug);
    assert.equal(n.logo, `/logos/networks/${n.slug}.svg`);
    if (supportsProfileUrl(n)) assert.ok(n.paths.length > 0 && n.urlPlaceholder.startsWith("https://"), n.slug);
    else assert.equal(n.paths.length, 0);
  }
});
test("A5 the catalog matches the Phase 02 seed (names, slugs, order) when the seed is present", { skip: !existsSync(join(here, "../../supabase/seed.sql")) && !process.env.PHASE02_SEED }, () => {
  const sql = readFileSync(process.env.PHASE02_SEED ?? join(here, "../../supabase/seed.sql"), "utf8");
  const rows = [...sql.matchAll(/\('([^']+)',\s*'([^']+)',\s*(\d+),\s*\d+\)/g)].map((m) => ({ name: m[1], slug: m[2], order: Number(m[3]) }));
  assert.equal(rows.length, 20);
  assert.deepEqual(rows.sort((a, b) => a.order - b.order).map((r) => [r.name, r.slug]), NETWORKS.map((n) => [n.name, n.slug]));
});
test("A6 lookup: known slug found, unknown / non-string rejected", () => {
  assert.equal(getNetwork("instagram")?.name, "Instagram");
  for (const bad of ["facebook2", "", "INSTAGRAM", "__proto__", "constructor", null, undefined, 5, {}, ["instagram"]]) assert.equal(getNetwork(bad), undefined, String(bad));
});
test("A7 search is case-insensitive and trims", () => {
  for (const q of ["instagram", "INSTAGRAM", "  InStAgRaM  "]) assert.deepEqual(names(searchNetworks(items, q)), ["Instagram"]);
  assert.deepEqual(names(searchNetworks(items, "YOUTUBE")), ["YouTube"]);
  assert.deepEqual(names(searchNetworks(items, "tiktok")), ["TikTok"]);
  assert.deepEqual(names(searchNetworks(items, "reddit")), ["Reddit"]);
});
test("A8 'X' finds X (Twitter) and not MAX; aliases work", () => {
  assert.deepEqual(names(searchNetworks(items, "x")), ["X (Twitter)"]);
  assert.deepEqual(names(searchNetworks(items, "twitter")), ["X (Twitter)"]);
  assert.deepEqual(names(searchNetworks(items, "X/Twitter")), ["X (Twitter)"]);
});
test("A9 partial match keeps catalog order; empty query returns all 20; no match returns []", () => {
  assert.deepEqual(names(searchNetworks(items, "tube")), ["YouTube"]);
  const ia = names(searchNetworks(items, "in"));
  assert.deepEqual(ia, APPROVED.filter((n) => ia.includes(n)), "order kept");
  assert.equal(searchNetworks(items, "").length, 20);
  assert.equal(searchNetworks(items, "   ").length, 20);
  assert.deepEqual(searchNetworks(items, "zzzz-no-such-network"), []);
  assert.deepEqual(searchNetworks(items, "(.*)"), [], "regex characters are literal, never a pattern");
});
