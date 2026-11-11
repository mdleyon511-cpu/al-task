import test from "node:test";
import assert from "node:assert/strict";
import { createChallenge, verifyChallenge, createConsumedStore, __peekAnswerForTests, CAPTCHA_TTL_MS } from "../../src/lib/auth/core/captcha.ts";
import { SECRET } from "./helpers.mjs";

test("question contains no answer; sealed token is opaque", () => {
  const c = createChallenge(SECRET);
  const ans = __peekAnswerForTests(SECRET, c.sealed);
  assert.match(c.question, /^\d+ [+\-×] \d+ = \?$/);
  assert.throws(() => JSON.parse(Buffer.from(c.sealed, "base64url").toString("utf8"))); // ciphertext, not plain JSON
  assert.ok(typeof ans === "number");
  assert.ok(!Buffer.from(c.sealed, "base64url").toString("utf8").includes("ans"));
});

test("valid answer passes", () => {
  const c = createChallenge(SECRET);
  const r = verifyChallenge(SECRET, c.sealed, String(__peekAnswerForTests(SECRET, c.sealed)), createConsumedStore());
  assert.deepEqual(r, { ok: true });
});

test("wrong answer fails and still consumes the challenge", () => {
  const store = createConsumedStore();
  const c = createChallenge(SECRET);
  const ans = __peekAnswerForTests(SECRET, c.sealed);
  assert.equal(verifyChallenge(SECRET, c.sealed, String(ans + 1), store).reason, "wrong");
  assert.equal(verifyChallenge(SECRET, c.sealed, String(ans), store).reason, "replayed"); // no brute force
});

test("replay of a solved challenge is rejected", () => {
  const store = createConsumedStore();
  const c = createChallenge(SECRET);
  const a = String(__peekAnswerForTests(SECRET, c.sealed));
  assert.equal(verifyChallenge(SECRET, c.sealed, a, store).ok, true);
  assert.equal(verifyChallenge(SECRET, c.sealed, a, store).reason, "replayed");
});

test("expired challenge rejected", () => {
  const now = Date.now();
  const c = createChallenge(SECRET, now);
  const a = String(__peekAnswerForTests(SECRET, c.sealed));
  assert.equal(verifyChallenge(SECRET, c.sealed, a, createConsumedStore(), now + CAPTCHA_TTL_MS + 1).reason, "expired");
  assert.equal(verifyChallenge(SECRET, c.sealed, a, createConsumedStore(), now + CAPTCHA_TTL_MS - 1000).ok, true);
});

test("missing / tampered / other-secret tokens rejected", () => {
  const store = createConsumedStore();
  const c = createChallenge(SECRET);
  assert.equal(verifyChallenge(SECRET, undefined, "1", store).reason, "missing");
  assert.equal(verifyChallenge(SECRET, c.sealed.slice(0, -4) + "AAAA", "1", store).reason, "malformed");
  assert.equal(verifyChallenge("another-secret-another-secret-another-1", c.sealed, "1", store).reason, "malformed");
  assert.equal(verifyChallenge(SECRET, "garbage", "1", store).reason, "malformed");
});

test("non-numeric / oversize answers fail", () => {
  for (const bad of ["", "abc", "1e3", "99999", "1 2", null, undefined, 5]) {
    const c = createChallenge(SECRET);
    assert.equal(verifyChallenge(SECRET, c.sealed, bad, createConsumedStore()).ok, false, String(bad));
  }
});

test("short or missing secret is refused", () => {
  assert.throws(() => createChallenge("short"));
  assert.throws(() => createChallenge(""));
});

test("answers are never negative and cover all operators", () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const c = createChallenge(SECRET);
    seen.add(c.question.split(" ")[1]);
    assert.ok(__peekAnswerForTests(SECRET, c.sealed) >= 0);
  }
  assert.equal(seen.size, 3);
});

test("store capacity: unexpired nonces are never evicted; full store fails closed", () => {
  const store = createConsumedStore(3);
  const now = Date.now();
  const cs = Array.from({ length: 3 }, () => createChallenge(SECRET, now));
  for (const c of cs) {
    const a = String(__peekAnswerForTests(SECRET, c.sealed));
    assert.equal(verifyChallenge(SECRET, c.sealed, a, store, now).ok, true);
  }
  // 4th challenge: store is full of LIVE entries -> must not be accepted, even with the right answer
  const extra = createChallenge(SECRET, now);
  const ea = String(__peekAnswerForTests(SECRET, extra.sealed));
  assert.equal(verifyChallenge(SECRET, extra.sealed, ea, store, now).reason, "unavailable");
  // and the oldest consumed nonce was NOT evicted to make room: replay is still blocked
  const first = cs[0];
  assert.equal(verifyChallenge(SECRET, first.sealed, String(__peekAnswerForTests(SECRET, first.sealed)), store, now).reason, "replayed");
});

test("store capacity: expired entries are purged to make room", () => {
  const store = createConsumedStore(2);
  const t0 = Date.now();
  for (let i = 0; i < 2; i++) {
    const c = createChallenge(SECRET, t0);
    assert.equal(verifyChallenge(SECRET, c.sealed, String(__peekAnswerForTests(SECRET, c.sealed)), store, t0).ok, true);
  }
  const later = t0 + CAPTCHA_TTL_MS + 1000;
  const c = createChallenge(SECRET, later);
  assert.equal(verifyChallenge(SECRET, c.sealed, String(__peekAnswerForTests(SECRET, c.sealed)), store, later).ok, true);
});

test("store add() reports false when full and records nothing", () => {
  const store = createConsumedStore(1);
  const now = Date.now();
  assert.equal(store.add("a", now + 60000, now), true);
  assert.equal(store.add("b", now + 60000, now), false);
  assert.equal(store.has("b", now), false);
  assert.equal(store.has("a", now), true);
});

test("every attempt that reaches the answer check consumes the challenge (wrong, malformed, empty)", () => {
  for (const bad of ["999", "abc", ""]) {
    const store = createConsumedStore();
    const c = createChallenge(SECRET);
    const good = String(__peekAnswerForTests(SECRET, c.sealed));
    assert.equal(verifyChallenge(SECRET, c.sealed, bad, store).ok, false);
    assert.equal(verifyChallenge(SECRET, c.sealed, good, store).reason, "replayed", bad);
  }
});

test("brute-force: many guesses on one challenge allow at most one attempt", () => {
  const store = createConsumedStore();
  const c = createChallenge(SECRET);
  const attempts = [];
  for (let g = 0; g < 200; g++) attempts.push(verifyChallenge(SECRET, c.sealed, String(g), store).reason);
  assert.equal(attempts.filter((r) => r === "wrong" || r === undefined).length <= 1, true);
  assert.equal(attempts.filter((r) => r === "replayed").length >= 199, true);
});
