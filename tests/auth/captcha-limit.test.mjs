import test from "node:test";
import assert from "node:assert/strict";
import { createLimiter } from "../../src/lib/auth/core/rate-limit.ts";
import { limitCaptchaIssue, CAPTCHA_ISSUE_LIMIT, CAPTCHA_ISSUE_WINDOW_MS } from "../../src/lib/auth/core/captcha-limit.ts";

// Limiter wrapper that records every key it is asked to count.
function spyLimiter() {
  const inner = createLimiter();
  const keys = [];
  return { keys, hit: (k, ...rest) => (keys.push(k), inner.hit(k, ...rest)) };
}

test("null IP (no trusted header): never limited, no shared bucket is created", async () => {
  const l = spyLimiter();
  for (let i = 0; i < 500; i++) assert.equal((await limitCaptchaIssue(l, null)).ok, true);
  assert.deepEqual(l.keys, []); // the limiter was never consulted -> no "captcha:null" key
});

test("undefined / empty IP behave like null (never create captcha:undefined / captcha:)", async () => {
  const l = spyLimiter();
  for (const ip of [undefined, "", null]) for (let i = 0; i < 100; i++) assert.equal((await limitCaptchaIssue(l, ip)).ok, true);
  assert.deepEqual(l.keys, []);
});

test("trusted IP: allowed up to the limit, then blocked with Retry-After", async () => {
  const l = createLimiter();
  const now = 1_000_000;
  for (let i = 0; i < CAPTCHA_ISSUE_LIMIT; i++) assert.equal((await limitCaptchaIssue(l, "203.0.113.7", now)).ok, true, `hit ${i}`);
  const blocked = await limitCaptchaIssue(l, "203.0.113.7", now);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterSec >= 1);
  assert.ok(blocked.retryAfterSec <= CAPTCHA_ISSUE_WINDOW_MS / 1000);
});

test("trusted IP: one visitor being blocked does not block another visitor", async () => {
  const l = createLimiter();
  const now = 2_000_000;
  for (let i = 0; i <= CAPTCHA_ISSUE_LIMIT; i++) await limitCaptchaIssue(l, "198.51.100.1", now);
  assert.equal((await limitCaptchaIssue(l, "198.51.100.1", now)).ok, false);
  assert.equal((await limitCaptchaIssue(l, "198.51.100.2", now)).ok, true);
  assert.equal((await limitCaptchaIssue(l, null, now)).ok, true); // visitors without a trusted IP are unaffected too
});

test("trusted IP: the window expires and the visitor is allowed again", async () => {
  const l = createLimiter();
  const t0 = 3_000_000;
  for (let i = 0; i <= CAPTCHA_ISSUE_LIMIT; i++) await limitCaptchaIssue(l, "192.0.2.9", t0);
  assert.equal((await limitCaptchaIssue(l, "192.0.2.9", t0 + 1000)).ok, false);
  assert.equal((await limitCaptchaIssue(l, "192.0.2.9", t0 + CAPTCHA_ISSUE_WINDOW_MS + 1)).ok, true);
});

test("trusted-IP key is namespaced per IP", async () => {
  const l = spyLimiter();
  await limitCaptchaIssue(l, "192.0.2.50");
  assert.deepEqual(l.keys, ["captcha:192.0.2.50"]);
});
