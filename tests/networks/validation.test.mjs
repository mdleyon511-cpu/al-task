// B. Account-linking validation tests (client + server share this module).
import test from "node:test";
import assert from "node:assert/strict";
import { NETWORKS } from "../../src/lib/networks/core/catalog.ts";
import { normalizeIdentifier, validateSubmission } from "../../src/lib/networks/core/validation.ts";

const base = { networkSlug: "instagram", username: "", url: "", confirmPhoto: true, confirmPublic: true };
const v = (o) => validateSubmission({ ...base, ...o });
const bad = (o, field) => { const r = v(o); assert.equal(r.ok, false, JSON.stringify(o)); if (field) assert.ok(r.errors[field], `${field} error for ${JSON.stringify(o)}`); return r; };

test("B1 every network accepts its own placeholder username", () => {
  for (const n of NETWORKS) { const r = v({ networkSlug: n.slug, username: n.usernamePlaceholder }); assert.equal(r.ok, true, `${n.slug}: ${JSON.stringify(r.errors)}`); assert.equal(r.username, n.usernamePlaceholder); }
});
test("B2 every network with a public profile link accepts its own example URL (and with a matching username)", () => {
  for (const n of NETWORKS.filter((x) => x.hosts.length)) {
    const r = v({ networkSlug: n.slug, url: n.urlPlaceholder });
    assert.equal(r.ok, true, `${n.slug}: ${JSON.stringify(r.errors)}`);
    assert.equal(r.url, n.urlPlaceholder);
    assert.equal(v({ networkSlug: n.slug, url: n.urlPlaceholder, username: n.usernamePlaceholder }).ok, true, n.slug + " + username");
  }
});
test("B3 required fields: nothing entered, unknown network, missing confirmations", () => {
  bad({}, "username");
  assert.equal(validateSubmission({ ...base, networkSlug: "myspace", username: "abc" }).errors.network !== undefined, true);
  bad({ username: "ok_name", confirmPhoto: false }, "confirm");
  bad({ username: "ok_name", confirmPublic: false }, "confirm");
});
test("B4 username format, '@' prefix, spaces, length, control characters", () => {
  assert.deepEqual([v({ username: "@ok_name" }).ok, v({ username: "@ok_name" }).username], [true, "ok_name"]);
  bad({ username: "has space" }, "username");
  bad({ username: "a".repeat(31) }, "username");
  bad({ username: "x".repeat(101) }, "username");
  bad({ username: "bad\u0000name" }, "username");
  bad({ username: "bad\nname" }, "username");
  bad({ networkSlug: "x-twitter", username: "sixteen_chars_xx_" }, "username");
  bad({ networkSlug: "bluesky", username: "nodothandle" }, "username");
  assert.equal(v({ networkSlug: "bluesky", username: "name.bsky.social" }).ok, true);
  bad({ networkSlug: "telegram", username: "abcd" }, "username");
});
test("B5 dangerous and non-http URL schemes are refused", () => {
  for (const u of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>1</script>", "file:///etc/passwd", "ftp://instagram.com/x", "vbscript:x", "//instagram.com/x", "instagram.com/name", "mailto:a@b.c", "blob:https://instagram.com/x"]) bad({ url: u }, "url");
});
test("B6 domain must belong to the selected network (no look-alikes, no userinfo, no port, no IP)", () => {
  for (const u of ["https://evil.com/name", "https://instagram.com.evil.com/name", "https://evilinstagram.com/name", "https://instagram.evil.com/name", "https://facebook.com/name", "https://user:pw@instagram.com/name", "https://instagram.com:8443/name", "https://127.0.0.1/name", "https://[::1]/name", "https://instagram.com@evil.com/name", "https://xn--instagram-9ya.com/name"]) bad({ url: u }, "url");
  assert.equal(v({ url: "https://www.instagram.com/name" }).ok, true);
  assert.equal(v({ url: "http://instagram.com/name" }).ok, true, "http is allowed (https preferred)");
  assert.equal(v({ url: "https://m.instagram.com/name/" }).ok, true, "subdomain + trailing slash");
  assert.equal(v({ networkSlug: "x-twitter", url: "https://twitter.com/name" }).ok, true, "second host of a network");
});
test("B7 the URL must point at a profile and agree with the identity the database derives", () => {
  for (const u of ["https://instagram.com/", "https://instagram.com/name/reels", "https://instagram.com/p/ABC123", "https://instagram.com/name/extra/segments"]) bad({ url: u }, "url");
  assert.equal(v({ url: "https://instagram.com/name?utm=1#top" }).ok, true, "query and fragment are ignored by the database, so they are harmless");
  assert.equal(validateSubmission({ ...base, networkSlug: "youtube", url: "https://www.youtube.com/@my.channel" }).ok, true);
  assert.equal(validateSubmission({ ...base, networkSlug: "youtube", url: "https://www.youtube.com/watch?v=abc" }).ok, false);
});
test("B8 URL hygiene: spaces, control characters, length", () => {
  bad({ url: "https://instagram.com/na me" }, "url");
  bad({ url: "https://instagram.com/name\u0007" }, "url");
  bad({ url: "https://instagram.com/" + "a".repeat(2100) }, "url");
});
test("B9 username and URL must describe the same account", () => {
  bad({ username: "alice", url: "https://instagram.com/bob" }, "url");
  assert.equal(v({ username: "ALICE", url: "https://instagram.com/alice" }).ok, true, "case-insensitive");
  assert.equal(v({ networkSlug: "tiktok", username: "alice", url: "https://tiktok.com/@alice" }).ok, true);
});
test("B10 a network without a public profile link refuses a URL (Discord)", () => {
  bad({ networkSlug: "discord", url: "https://discord.com/users/1" }, "url");
  assert.equal(v({ networkSlug: "discord", username: "alice_1" }).ok, true);
});
test("B11 only the validated values are returned (nothing else is passed on)", () => {
  const r = v({ username: "@name", url: "https://instagram.com/name", extra: "x", role: "admin", userId: "u" });
  assert.deepEqual(Object.keys(r).sort(), ["network", "ok", "url", "username"]);
});
test("B12 normalizeIdentifier mirrors the database function (fixed vectors taken from PostgreSQL)", () => {
  const vectors = [["https://www.Instagram.com/Alice/?x=1#f", "alice"], ["@Alice", "alice"], ["  Bob  ", "bob"], ["https://t.me/abc_def", "abc_def"], ["https://reddit.com/user/Foo/", "foo"], ["@@x", "x"], ["", null], ["https://", null], ["a/b/c", "c"], ["HTTP://WWW.X.COM/@Y", "y"]];
  for (const [input, want] of vectors) assert.equal(normalizeIdentifier(input), want, input);
});
