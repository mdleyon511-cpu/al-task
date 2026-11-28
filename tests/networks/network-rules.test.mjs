// N. Per-network username / profile-URL rules, checked against the official pages recorded in catalog.ts (`rules.source`).
import test from "node:test";
import assert from "node:assert/strict";
import { NETWORKS, getNetwork } from "../../src/lib/networks/core/catalog.ts";
import { validateSubmission } from "../../src/lib/networks/core/validation.ts";

const base = { networkSlug: "instagram", username: "", url: "", confirmPhoto: true, confirmPublic: true };
const run = (slug, o) => validateSubmission({ ...base, networkSlug: slug, ...o });
const okUser = (slug, u) => assert.equal(run(slug, { username: u }).ok, true, `${slug} username ${u}: ${JSON.stringify(run(slug, { username: u }).errors)}`);
const noUser = (slug, u) => assert.equal(run(slug, { username: u }).ok, false, `${slug} username ${u} should be refused`);
const okUrl = (slug, u) => assert.equal(run(slug, { url: u }).ok, true, `${slug} url ${u}: ${JSON.stringify(run(slug, { url: u }).errors)}`);
const noUrl = (slug, u) => assert.equal(run(slug, { url: u }).ok, false, `${slug} url ${u} should be refused`);

test("N1 every network documents how well its rules are verified; verified ones cite an https source", () => {
  assert.equal(NETWORKS.length, 20);
  for (const n of NETWORKS) {
    assert.ok(["verified", "partial", "unverified"].includes(n.rules.status), n.slug);
    assert.ok(n.rules.note.length > 20, n.slug);
    if (n.rules.status !== "unverified") assert.ok(n.rules.source?.length && n.rules.source.every((s) => /^https:\/\//.test(s)), n.slug + " needs a source");
  }
  const verified = NETWORKS.filter((n) => n.rules.status === "verified").map((n) => n.slug).sort();
  assert.deepEqual(verified, ["bluesky", "discord", "pinterest", "snapchat", "telegram", "x-twitter", "youtube"]);
});
test("N2 YouTube (official: 3-30 chars, Unicode letters/numbers, _ - . and middle dot not at start/end)", () => {
  for (const u of ["abc", "yourchannel", "a.b-c_d", "tech·tips", "a".repeat(30), "한", "チャンネル", "канал2026"]) okUser("youtube", u);
  for (const u of ["ab", ".abc", "abc.", "-abc", "abc_", "a".repeat(31), "has space", "a/b"]) noUser("youtube", u);
  okUrl("youtube", "https://www.youtube.com/@yourchannel");
  okUrl("youtube", "https://youtube.com/channel/UC0L1uV8pgO4pCAIBNGxxy5w");
  okUrl("youtube", "https://www.youtube.com/c/legacyname");
  okUrl("youtube", "https://www.youtube.com/@%ED%95%9C"); // percent-encoded Hangul handle as the browser shows it
  okUrl("youtube", "https://m.youtube.com/@yourchannel");
  noUrl("youtube", "https://www.youtube.com/channel/UCtooshort");
  noUrl("youtube", "https://www.youtube.com/watch?v=abcdefghijk");
  noUrl("youtube", "https://youtube.com.evil.example/@yourchannel");
  noUrl("youtube", "https://notyoutube.com/@yourchannel");
});
test("N3 YouTube: Unicode username and the matching encoded link refer to the same account; a different one does not", () => {
  assert.equal(run("youtube", { username: "한", url: "https://www.youtube.com/@%ED%95%9C" }).ok, true);
  assert.equal(run("youtube", { username: "한", url: "https://www.youtube.com/@한" }).ok, true);
  assert.equal(run("youtube", { username: "other", url: "https://www.youtube.com/@%ED%95%9C" }).ok, false);
});
test("N4 X (official: at most 15 chars; letters, numbers, underscore; no minimum stated)", () => {
  for (const u of ["a", "ab", "abc", "user_name1", "a".repeat(15)]) okUser("x-twitter", u);
  for (const u of ["a".repeat(16), "bad-name", "bad.name", "bad name"]) noUser("x-twitter", u);
  okUrl("x-twitter", "https://x.com/user_name1"); okUrl("x-twitter", "https://twitter.com/user_name1"); okUrl("x-twitter", "https://mobile.twitter.com/user_name1");
  noUrl("x-twitter", "https://x.com.evil.example/user_name1"); noUrl("x-twitter", "https://x.com/user_name1/status/123"); noUrl("x-twitter", "https://x.com/home/extra");
});
test("N5 Telegram (official: 5-32 chars, A-z 0-9 underscore; no first-character rule documented)", () => {
  for (const u of ["abcde", "Abc_de", "12345", "_abcd", "a".repeat(32)]) okUser("telegram", u);
  for (const u of ["abcd", "a".repeat(33), "abc-de", "abc.de", "abc de"]) noUser("telegram", u);
  okUrl("telegram", "https://t.me/durov_x1"); okUrl("telegram", "https://telegram.me/durov_x1");
  noUrl("telegram", "https://t.me/abcd"); noUrl("telegram", "https://t.me/joinchat/AAAA"); noUrl("telegram", "https://t.me.evil.example/durov_x1");
});
test("N6 Discord (official: 2-32 chars, a-z 0-9 _ . ; no two periods in a row; case-insensitive); no profile link", () => {
  for (const u of ["ab", "a.b", "a_b", "Name_1", "a".repeat(32), ".a.b."]) okUser("discord", u);
  for (const u of ["a", "a..b", "a".repeat(33), "bad-name", "bad name", "bad#1234"]) noUser("discord", u);
  const r = run("discord", { url: "https://discord.com/users/123" }); assert.equal(r.ok, false); assert.ok(r.errors.url);
});
test("N7 Snapchat (official: 3-15 chars, Latin letters/numbers/-/_/., starts with a letter, ends with a letter or number)", () => {
  for (const u of ["abc", "a_b-c.d1", "a".repeat(15), "Name123"]) okUser("snapchat", u);
  for (const u of ["ab", "a".repeat(16), "1abc", "_abc", "abc_", "abc.", "abc-", "ab c", "ab!c"]) noUser("snapchat", u);
  okUrl("snapchat", "https://www.snapchat.com/add/some_user1"); noUrl("snapchat", "https://www.snapchat.com/add/1bad"); noUrl("snapchat", "https://snapchat.com.evil.example/add/some_user1");
});
test("N8 Pinterest (official: 3-30 chars, letters/numbers/underscores, not only numbers)", () => {
  for (const u of ["abc", "a1_", "a".repeat(30), "1a2"]) okUser("pinterest", u);
  for (const u of ["ab", "a".repeat(31), "12345", "bad-name", "bad name", "bad.name"]) noUser("pinterest", u);
  okUrl("pinterest", "https://www.pinterest.com/some_user"); okUrl("pinterest", "https://br.pinterest.com/some_user"); noUrl("pinterest", "https://www.pinterest.com/12345");
});
test("N9 Bluesky (AT Protocol handle syntax)", () => {
  for (const u of ["name.bsky.social", "a.b", "my-name.example.com", "Name.BSKY.social", "a".repeat(63) + ".com"]) okUser("bluesky", u);
  for (const u of ["nodot", "-a.com", "a-.com", "a..com", ".a.com", "a.com.", "name.123", "a." + "b".repeat(64), "name.bsky social", "x".repeat(250) + ".com"]) noUser("bluesky", u);
  okUrl("bluesky", "https://bsky.app/profile/name.bsky.social"); noUrl("bluesky", "https://bsky.app/profile/nodot"); noUrl("bluesky", "https://bsky.app.evil.example/profile/name.bsky.social");
  noUrl("bluesky", "https://bsky.app/profile/name.bsky.social/post/abc");
});
test("N10 GitHub (docs: alphanumerics and single hyphens, not at start/end, max 39)", () => {
  for (const u of ["a", "a-b", "abc123", "a-b-c", "a".repeat(39)]) okUser("github", u);
  for (const u of ["-a", "a-", "a--b", "a".repeat(40), "a_b", "a.b", "a b"]) noUser("github", u);
  okUrl("github", "https://github.com/octo-cat"); noUrl("github", "https://github.com/octo-cat/repo"); noUrl("github", "https://github.io/octo-cat"); noUrl("github", "https://gist.github.com.evil.example/octo-cat");
});
test("N11 SoundCloud (official charset: numbers, letters, underscores, hyphens; no length rule documented)", () => {
  for (const u of ["a", "ab", "my-artist_1", "My-Artist", "a".repeat(100)]) okUser("soundcloud", u);
  for (const u of ["a.b", "a b", "a".repeat(101), "a/b"]) noUser("soundcloud", u);
  okUrl("soundcloud", "https://soundcloud.com/my-artist_1"); noUrl("soundcloud", "https://soundcloud.com/my-artist/sets/x");
});
test("N12 unverified rules stay permissive on length (no invented minimums) but strict on hosts and URL shape", () => {
  for (const [slug, u] of [["instagram", "a"], ["tiktok", "a"], ["reddit", "ab"], ["facebook", "a.b"], ["vk", "id1"], ["likee", "a"], ["max", "ab"], ["quora", "A"], ["spotify", "wizzler"], ["linkedin", "ab"], ["threads", "a"]]) okUser(slug, u);
  for (const n of NETWORKS.filter((x) => x.hosts.length)) {
    const host = n.hosts[0];
    const ex = n.urlPlaceholder;
    noUrl(n.slug, ex.replace(/^https:\/\/[^/]+/, `https://${host}.evil.example`));
    noUrl(n.slug, ex.replace(/^https:\/\/[^/]+/, `https://evil-${host}`));
    noUrl(n.slug, ex.replace(/^https:/, "ftp:"));
    noUrl(n.slug, ex.replace(/^https:\/\//, "https://user:pw@"));
  }
});
test("N13 the existing look-alike / scheme protections still hold for every network (also http:// is allowed, javascript: is not)", () => {
  for (const n of NETWORKS.filter((x) => x.hosts.length)) {
    assert.equal(run(n.slug, { url: n.urlPlaceholder.replace(/^https:/, "http:") }).ok, true, n.slug + " http");
    noUrl(n.slug, "javascript:alert(1)"); noUrl(n.slug, "data:text/html,x");
  }
});
test("N14 Facebook profile.php?id=<digits> links are accepted on facebook.com (Phase 06); malformed ones are refused", () => {
  okUrl("facebook", "https://www.facebook.com/profile.php?id=100012345678901");
  okUrl("facebook", "https://m.facebook.com/profile.php?id=100012345678901&ref=x");
  for (const bad of ["https://www.facebook.com/profile.php", "https://www.facebook.com/profile.php?id=abc", "https://www.facebook.com/profile.php?id=12", "https://www.facebook.com/profile.php?id=123456&id=654321", "https://fb.com/profile.php?id=100012345678901", "https://www.facebook.com/profile.php?name=x"]) noUrl("facebook", bad);
  assert.equal(run("facebook", { url: "https://www.facebook.com/profile.php?id=100012345678901" }).ok, true);
  okUrl("facebook", "https://www.facebook.com/some.name"); okUrl("facebook", "https://m.facebook.com/some.name"); okUrl("facebook", "https://fb.com/some.name");
});
test("N14b Bluesky did:plc: identifiers are accepted in links and as username; look-alikes are refused", () => {
  const did = "did:plc:abcdefghijklmnopqrstuvwx";
  okUrl("bluesky", `https://bsky.app/profile/${did}`); okUser("bluesky", did);
  okUrl("bluesky", "https://bsky.app/profile/name.bsky.social");
  for (const bad of ["did:plc:short", "did:plc:ABCDEFGHIJKLMNOPQRSTUVWX", "did:web:example.com", "did:plc:abcdefghijklmnopqrstuvwx1"]) { noUser("bluesky", bad); noUrl("bluesky", `https://bsky.app/profile/${bad}`); }
});
test("N14c YouTube: Unicode handles and percent-encoded links give the same identity; malformed escapes are refused", () => {
  const u = run("youtube", { username: "عربي" }); assert.equal(u.ok, true);
  okUrl("youtube", "https://www.youtube.com/@%D8%B9%D8%B1%D8%A8%D9%8A");
  assert.equal(run("youtube", { username: "عربي", url: "https://www.youtube.com/@%D8%B9%D8%B1%D8%A8%D9%8A" }).ok, true);
  noUrl("youtube", "https://www.youtube.com/@%ZZ"); noUrl("youtube", "https://www.youtube.com/@%2F");
});
test("N15 every network has exactly one catalog entry per slug in the approved order, and Discord has no link", () => {
  assert.deepEqual(NETWORKS.map((n) => n.slug), ["instagram", "youtube", "threads", "x-twitter", "linkedin", "github", "tiktok", "telegram", "reddit", "soundcloud", "discord", "quora", "spotify", "facebook", "snapchat", "pinterest", "likee", "vk", "bluesky", "max"]);
  assert.equal(getNetwork("discord").hosts.length, 0);
});

// ---- Round 3 (owner-reproduced URL-only false positives) ------------------------------------------------------------------
import { strictDecode } from "../../src/lib/networks/core/validation.ts";
import { GITHUB_RESERVED_ROUTES } from "../../src/lib/networks/core/catalog.ts";

test("U1 Bluesky: URL-only links must satisfy the verified handle rule too (owner cases)", () => {
  for (const u of ["https://bsky.app/profile/-bad.bsky.social", "https://bsky.app/profile/good-.bsky.social", "https://bsky.app/profile/good.123abc"]) noUrl("bluesky", u);
  for (const u of ["https://bsky.app/profile/good.bsky.social", "https://bsky.app/profile/my-name.example.com", "https://bsky.app/profile/Name.BSKY.social"]) okUrl("bluesky", u);
  noUrl("bluesky", "https://bsky.app/profile/a..bsky.social"); noUrl("bluesky", "https://bsky.app/profile/.a.bsky.social");
});
test("U2 YouTube: URL-only @handle follows the verified handle rule (owner cases); Unicode still works", () => {
  for (const u of ["https://youtube.com/@ab", "https://youtube.com/@.handle", "https://youtube.com/@handle.", "https://youtube.com/@-handle", "https://youtube.com/@handle_", "https://youtube.com/@" + "a".repeat(31)]) noUrl("youtube", u);
  for (const u of ["https://youtube.com/@abc", "https://youtube.com/@a.b-c_d", "https://youtube.com/@%ED%95%9C", "https://youtube.com/@한글채널", "https://youtube.com/@%D0%BA%D0%B0%D0%BD%D0%B0%D0%BB2026"]) okUrl("youtube", u);
});
test("U3 YouTube: each path type has its own rule (a channel id is not a handle; legacy names have no handle rule)", () => {
  okUrl("youtube", "https://www.youtube.com/channel/UC0L1uV8pgO4pCAIBNGxxy5w");
  okUrl("youtube", "https://www.youtube.com/channel/UC-_abcdefghijklmnopqrs-");   // valid channel id that the HANDLE rule would refuse (starts with a hyphen/underscore run, ends with a hyphen)
  noUser("youtube", "UC-_abcdefghijklmnopqrs-");                                  // ...which proves the two path types are judged by different rules
  noUrl("youtube", "https://www.youtube.com/channel/UC0L1uV8pgO4pCAIBNGxxy5");    // 23
  noUrl("youtube", "https://www.youtube.com/channel/XX0L1uV8pgO4pCAIBNGxxy5w");   // wrong prefix
  okUrl("youtube", "https://www.youtube.com/c/ab");                               // legacy short name: no documented handle minimum
  okUrl("youtube", "https://www.youtube.com/user/SomeLegacyName");
  noUrl("youtube", "https://www.youtube.com/c/");
  noUrl("youtube", "https://www.youtube.com/c/bad%ZZ");
});
test("U4 malformed percent-encoding is REJECTED everywhere, never passed through (owner cases)", () => {
  for (const u of ["https://www.linkedin.com/in/foo%ZZ", "https://www.quora.com/profile/foo%ZZ", "https://open.spotify.com/user/foo%ZZ"]) {
    const r = run(u.includes("linkedin") ? "linkedin" : u.includes("quora") ? "quora" : "spotify", { url: u });
    assert.equal(r.ok, false, u); assert.match(r.errors.url, /percent-encoded/i, u);
  }
  noUrl("linkedin", "https://www.linkedin.com/in/foo%"); noUrl("linkedin", "https://www.linkedin.com/in/foo%4"); noUrl("youtube", "https://youtube.com/@%FF%FE");
  noUrl("linkedin", "https://www.linkedin.com/in/foo%00bar"); noUrl("quora", "https://www.quora.com/profile/a%20b"); noUrl("quora", "https://www.quora.com/profile/a%2Fb");
  okUrl("linkedin", "https://www.linkedin.com/in/jos%C3%A9-garc%C3%ADa"); okUrl("quora", "https://www.quora.com/profile/Jane-Doe-12"); okUrl("spotify", "https://open.spotify.com/user/wizzler");
});
test("U5 malformed percent-encoding is rejected when typed as a username too (username-only is consistent with URL-only)", () => {
  for (const [slug, u] of [["linkedin", "foo%ZZ"], ["quora", "foo%ZZ"], ["spotify", "foo%ZZ"], ["linkedin", "foo%"], ["linkedin", "a%20b"]]) {
    const r = run(slug, { username: u }); assert.equal(r.ok, false, slug + " " + u);
  }
  okUser("linkedin", "jos%C3%A9");
});
test("U6 strictDecode: exact behaviour", () => {
  assert.equal(strictDecode("abc"), "abc"); assert.equal(strictDecode("%ED%95%9C"), "한"); assert.equal(strictDecode("%ed%95%9c"), "한");
  for (const bad of ["%ZZ", "%", "%4", "a%", "%FF", "%C3", "%00", "%0A", "%20", "%2F", "%5C", "a%2Fb"]) assert.equal(strictDecode(bad), null, bad);
});
test("U7 username and link of the SAME account agree in every encoding; different accounts do not", () => {
  assert.equal(run("linkedin", { username: "jos%C3%A9", url: "https://www.linkedin.com/in/jos%C3%A9" }).ok, true);
  assert.equal(run("linkedin", { username: "josé".replace("é", "%C3%A9"), url: "https://www.linkedin.com/in/other" }).ok, false);
  assert.equal(run("bluesky", { username: "good.bsky.social", url: "https://bsky.app/profile/GOOD.bsky.social" }).ok, true);
  assert.equal(run("bluesky", { username: "good.bsky.social", url: "https://bsky.app/profile/other.bsky.social" }).ok, false);
  assert.equal(run("youtube", { username: "handle", url: "https://youtube.com/@handle" }).ok, true);
});
test("U8 GitHub: application routes are not profiles (exact cases), real and legacy-style accounts still are", () => {
  for (const r of ["settings", "login", "signup", "logout", "join", "about", "pricing", "explore", "notifications", "marketplace", "sponsors", "orgs", "features", "new", "search", "topics", "trending", "security", "pulls", "issues"]) {
    noUrl("github", "https://github.com/" + r); noUrl("github", "https://github.com/" + r.toUpperCase()); noUser("github", r);
  }
  for (const r of GITHUB_RESERVED_ROUTES) assert.equal(r, r.toLowerCase());
  for (const u of ["torvalds", "octocat", "a", "a-b", "settings-fan", "login1", "my-signup", "setting"]) { okUrl("github", "https://github.com/" + u); okUser("github", u); }
  // a legacy account whose name the NEW username rule would refuse is still accepted by LINK (compatibility)
  okUrl("github", "https://github.com/legacy--name");
  okUrl("github", "https://github.com/-legacy");
});
test("U9 networks with unverified rules keep their permissive link shape (no invented identifier restriction)", () => {
  okUrl("instagram", "https://instagram.com/a"); okUrl("tiktok", "https://www.tiktok.com/@a"); okUrl("reddit", "https://www.reddit.com/u/ab"); okUrl("vk", "https://vk.com/id1"); okUrl("max", "https://max.ru/ab");
});
