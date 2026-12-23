import test from "node:test";
import assert from "node:assert/strict";
import { blueskyAdapter, githubAdapter, telegramAdapter, youtubeAdapter, parseTelegram, parseGithub, sameIdentity, ADAPTERS } from "../../src/lib/verification/core/adapters.ts";
import { generateCode, hashCode, codeMatchesHash } from "../../src/lib/verification/core/code.ts";

const code = generateCode(); const has = (t) => codeMatchesHash(t, hashCode(code));
const ctxOf = (status, body, calls = []) => ({ fetch: async (url, init) => { calls.push({ url, init }); if (status === "throw") throw new Error("boom"); return { status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) }; }, env: {}, wait: async () => {} });
const bsky = (o = {}) => ({ did: "did:plc:abcdefghijklmnopqrstuvwx", handle: "sam.bsky.social", description: `hi ${code}`, avatar: "https://a", postsCount: 4, ...o });

test("bluesky: verified / code missing / 404 / 500 / network error / redirect refused", async () => {
  const calls = [];
  const ok = await blueskyAdapter({ identifier: "sam.bsky.social", hasCode: has }, ctxOf(200, bsky(), calls));
  assert.equal(ok.outcome, "verified"); assert.equal(ok.facts.publicPostCount, 4); assert.equal(ok.facts.photoPresent, true);
  assert.match(calls[0].url, /^https:\/\/public\.api\.bsky\.app\/xrpc\/app\.bsky\.actor\.getProfile\?actor=sam\.bsky\.social$/);
  assert.equal(calls[0].init.redirect, "error"); assert.ok(!("authorization" in calls[0].init.headers) && !("cookie" in calls[0].init.headers));
  assert.deepEqual((await blueskyAdapter({ identifier: "sam.bsky.social", hasCode: has }, ctxOf(200, bsky({ description: "nothing" })))).reason, "code_not_in_bio");
  assert.equal((await blueskyAdapter({ identifier: "sam.bsky.social", hasCode: has }, ctxOf(400, "{}"))).reason, "profile_not_found");
  assert.equal((await blueskyAdapter({ identifier: "sam.bsky.social", hasCode: has }, ctxOf(500, ""))).outcome, "unavailable");
  assert.equal((await blueskyAdapter({ identifier: "sam.bsky.social", hasCode: has }, ctxOf("throw", ""))).outcome, "unavailable");
  assert.equal((await blueskyAdapter({ identifier: "sam.bsky.social", hasCode: has }, ctxOf(200, "<html>"))).outcome, "unavailable");
});
test("bluesky: did:plc identifiers accepted, junk never reaches fetch (no SSRF / injection)", async () => {
  const calls = [];
  const r = await blueskyAdapter({ identifier: "did:plc:abcdefghijklmnopqrstuvwx", hasCode: has }, ctxOf(200, bsky(), calls));
  assert.equal(r.outcome, "verified");
  for (const bad of ["http://evil.test", "a.b/../../x", "sam.bsky.social&x=1", "did:plc:short", "", "../etc", "sam bsky"]) {
    const c = []; const o = await blueskyAdapter({ identifier: bad, hasCode: has }, ctxOf(200, bsky(), c));
    assert.equal(c.length, 0, bad); assert.equal(o.outcome, "mismatch");
  }
});
test("github: verified, identicon avatar is not a photo, 404, rate limit -> unavailable, token only in header", async () => {
  const gh = (o = {}) => ({ login: "octo-cat", type: "User", bio: `x ${code}`, avatar_url: "https://avatars.githubusercontent.com/u/123?v=4", public_repos: 3, ...o });
  const calls = [];
  const ctx = { ...ctxOf(200, gh(), calls), env: { GITHUB_TOKEN: "t0k" } };
  const r = await githubAdapter({ identifier: "octo-cat", hasCode: has }, ctx);
  assert.equal(r.outcome, "verified"); assert.equal(r.facts.publicPostCount, 3);
  assert.equal(calls[0].url, "https://api.github.com/users/octo-cat"); assert.equal(calls[0].init.headers.authorization, "Bearer t0k");
  assert.equal(parseGithub(JSON.stringify(gh({ avatar_url: "https://github.com/identicons/octo-cat.png" }))).photoPresent, false);
  assert.equal((await githubAdapter({ identifier: "octo-cat", hasCode: has }, ctxOf(404, "{}"))).reason, "profile_not_found");
  assert.equal((await githubAdapter({ identifier: "octo-cat", hasCode: has }, ctxOf(403, "{}"))).outcome, "unavailable");
  const c2 = []; await githubAdapter({ identifier: "-bad-", hasCode: has }, ctxOf(200, gh(), c2)); assert.equal(c2.length, 0);
});
const tgHtml = (bio, handle = "sam_dev", photo = true) => `<div class="tgme_page_photo">${photo ? '<img class="tgme_page_photo_image" src="https://cdn1.telesco.pe/file/x.jpg">' : ""}</div><div class="tgme_page_title"><span dir="auto">Sam</span></div><div class="tgme_page_extra">@${handle}</div><div class="tgme_page_description">${bio}</div>`;
test("telegram: parses the public page; unknown layout -> unavailable; entities decoded", async () => {
  const r = await telegramAdapter({ identifier: "@sam_dev", hasCode: has }, ctxOf(200, tgHtml(`bio<br>${code} &amp; more`)));
  assert.equal(r.outcome, "verified"); assert.equal(r.facts.observedIdentifier, "sam_dev");
  assert.equal((await telegramAdapter({ identifier: "sam_dev", hasCode: has }, ctxOf(200, "<html>login wall</html>"))).outcome, "unavailable");
  assert.equal((await telegramAdapter({ identifier: "sam_dev", hasCode: has }, ctxOf(200, tgHtml("no code")))).reason, "code_not_in_bio");
  assert.equal(parseTelegram(tgHtml("x", "sam_dev", false)).photoPresent, false);
  assert.equal((await telegramAdapter({ identifier: "ab", hasCode: has }, ctxOf(200, tgHtml("x")))).outcome, "mismatch");
});
test("youtube: needs a server key; with a key parses channels.list", async () => {
  assert.deepEqual(await youtubeAdapter({ identifier: "sam", hasCode: has }, ctxOf(200, {})), { outcome: "unavailable", reason: "not_configured" });
  const body = { items: [{ snippet: { customUrl: "@sam", description: `c ${code}`, thumbnails: { default: {} } }, statistics: { videoCount: "7" } }] };
  const calls = [];
  const r = await youtubeAdapter({ identifier: "sam", hasCode: has }, { ...ctxOf(200, body, calls), env: { YOUTUBE_API_KEY: "k" } });
  assert.equal(r.outcome, "verified"); assert.equal(r.facts.publicPostCount, 7); assert.match(calls[0].url, /forHandle=%40sam/);
  assert.equal((await youtubeAdapter({ identifier: "sam", hasCode: has }, { ...ctxOf(200, { items: [] }), env: { YOUTUBE_API_KEY: "k" } })).reason, "profile_not_found");
});
test("identity comparison and adapter registry", () => {
  assert.ok(sameIdentity("bluesky", "Sam.Bsky.Social", "sam.bsky.social"));
  assert.ok(sameIdentity("telegram", "sam_dev", "@Sam_Dev"));
  assert.ok(!sameIdentity("github", "octo", "octocat"));
  assert.ok(!sameIdentity("github", "octo", ""));
  assert.deepEqual(Object.keys(ADAPTERS).sort(), ["bluesky", "github", "youtube"]);
});

test("official network adapters retry transient failures once without logging recovered errors", async () => {
  let calls = 0;
  const failures = [];
  const ctx = {
    ...ctxOf(200, bsky()),
    wait: async () => {},
    onFailure: (failure) => failures.push(failure),
    fetch: async () => {
      calls += 1;
      if (calls === 1) return { status: 503, text: async () => "temporary failure" };
      return { status: 200, text: async () => JSON.stringify(bsky()) };
    },
  };
  const result = await blueskyAdapter({ identifier: "sam.bsky.social", hasCode: has }, ctx);
  assert.equal(result.outcome, "verified");
  assert.equal(calls, 2);
  assert.deepEqual(failures, []);
});

test("verification adapter retry exhaustion emits only a fixed provider code and attempt count", async () => {
  const failures = [];
  let calls = 0;
  const ctx = {
    ...ctxOf(500, "secret response"),
    wait: async () => {},
    onFailure: (failure) => failures.push(failure),
    fetch: async () => { calls += 1; return { status: 503, text: async () => "private response body" }; },
  };
  const result = await blueskyAdapter({ identifier: "sam.bsky.social", hasCode: has }, ctx);
  assert.equal(result.outcome, "unavailable");
  assert.equal(calls, 2);
  assert.deepEqual(failures, [{ provider: "bluesky", failureCode: "http_retry_exhausted", attempt: 2 }]);
});

test("rate-limit and forbidden API responses are not retried and produce fixed safe diagnostics", async () => {
  for (const status of [403, 429]) {
    let calls = 0;
    const failures = [];
    const ctx = {
      ...ctxOf(status, "{}"),
      onFailure: (failure) => failures.push(failure),
      fetch: async () => { calls += 1; return { status, text: async () => "private provider message" }; },
    };
    const result = await githubAdapter({ identifier: "octo-cat", hasCode: has }, ctx);
    assert.equal(result.outcome, "unavailable");
    assert.equal(calls, 1);
    assert.deepEqual(failures, [{ provider: "github", failureCode: "http_rejected", attempt: 1 }]);
  }
});
