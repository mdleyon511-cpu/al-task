import test from "node:test";
import assert from "node:assert/strict";
import { generateCode, hashCode, canonicalCode, isWellFormedCode, expiryFrom, codeMatchesHash, sameHash, CODE_CHARS } from "../../src/lib/verification/core/code.ts";
import { validateImage, MAX_BYTES } from "../../src/lib/verification/core/image.ts";
import { findCode, findUsername, matchScreenshot } from "../../src/lib/verification/core/ocr.ts";
import { CAPABILITIES, capabilityFor } from "../../src/lib/verification/core/capability.ts";
import { startVerificationFlow, submitScreenshotFlow } from "../../src/lib/verification/core/pipeline.ts";
import { png, jpeg, webp, sha } from "./helpers.mjs";

test("code: well formed, 80 bits, unique over 20,000 draws, no look-alike characters", () => {
  const seen = new Set();
  for (let i = 0; i < 20000; i++) { const c = generateCode(); assert.ok(isWellFormedCode(c), c); assert.doesNotMatch(c.slice(3), /[ILOU]/); seen.add(c); }
  assert.equal(seen.size, 20000);
  assert.equal(CODE_CHARS * 5, 80);
});
test("code: uniform over the alphabet (chi-square sanity)", () => {
  const counts = {}; let n = 0;
  for (let i = 0; i < 5000; i++) for (const ch of generateCode().slice(3).replace(/-/g, "")) { counts[ch] = (counts[ch] ?? 0) + 1; n++; }
  const exp = n / 32; const chi = Object.values(counts).reduce((s, c) => s + (c - exp) ** 2 / exp, 0);
  assert.equal(Object.keys(counts).length, 32);
  assert.ok(chi < 80, `chi2=${chi}`); // df=31, p~1e-6 bound
});
test("code: short random source is refused; deterministic with injected bytes", () => {
  assert.throws(() => generateCode(() => new Uint8Array(3)));
  assert.equal(generateCode(() => new Uint8Array(16)), "AL-0000-0000-0000-0000");
});
test("code: hash is SHA-256 hex, stable across formatting and OCR confusables", () => {
  const c = "AL-7K2M-9QXD-4H8R-VTN3";
  assert.match(hashCode(c), /^[0-9a-f]{64}$/);
  assert.equal(hashCode(c), hashCode("al 7k2m 9qxd 4h8r vtn3"));
  assert.equal(canonicalCode("AL-0O1I"), canonicalCode("al-001l"));
  assert.ok(sameHash(hashCode(c), hashCode(c)));
  assert.ok(!sameHash(hashCode(c), hashCode("AL-7K2M-9QXD-4H8R-VTN4")));
  assert.ok(!sameHash("a", "ab"));
});
test("code: found by HASH inside free text, wrapped, mixed case; absent code and near misses are not found", () => {
  const c = generateCode(); const h = hashCode(c);
  assert.ok(codeMatchesHash(`Hi I am Sam | verify ${c} | thanks`, h));
  assert.ok(codeMatchesHash(`verify ${c.toLowerCase().replace(/-/g, " ")}`, h));
  assert.ok(codeMatchesHash(`${c.slice(0, 12)}\n${c.slice(12)}`, h));
  assert.ok(!codeMatchesHash("just a bio with AL-AAAA-BBBB-CCCC-DDDD", h));
  assert.ok(!codeMatchesHash(c.slice(0, -1), h));
  assert.ok(!codeMatchesHash("", h));
});
test("code: expiry bounds", () => {
  const now = new Date("2026-11-25T00:00:00Z");
  assert.equal(expiryFrom(now).toISOString(), "2026-11-26T00:00:00.000Z");
  for (const bad of [0, 1000, 8 * 24 * 3600e3, NaN]) assert.throws(() => expiryFrom(now, bad));
});

test("image: valid PNG/JPEG/WebP accepted with correct dimensions and sha of sanitised bytes", () => {
  for (const [bytes, mime, ext] of [[png(320, 240), "image/png", "png"], [jpeg(640, 480), "image/jpeg", "jpg"], [webp(500, 400), "image/webp", "webp"]]) {
    const r = validateImage(bytes); assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.image.mime, mime); assert.equal(r.image.ext, ext); assert.equal(r.image.sha256, sha(r.image.bytes));
  }
  const r = validateImage(png(320, 240)); assert.deepEqual([r.image.width, r.image.height], [320, 240]);
});
test("image: rejects empty, oversized, wrong type (even with a .png-looking name), corrupt, tiny, huge, animated", () => {
  assert.equal(validateImage(new Uint8Array(0)).error, "empty");
  assert.equal(validateImage(new Uint8Array(MAX_BYTES + 1)).error, "too_large");
  assert.equal(validateImage(new TextEncoder().encode("<html><script>alert(1)</script>")).error, "unsupported_type");
  assert.equal(validateImage(new TextEncoder().encode("GIF89a....")).error, "unsupported_type");
  assert.equal(validateImage(new TextEncoder().encode("%PDF-1.7")).error, "unsupported_type");
  assert.equal(validateImage(png(300, 300).subarray(0, 60)).error, "corrupt");
  assert.equal(validateImage(jpeg(300, 300).subarray(0, 30)).error, "corrupt");
  assert.equal(validateImage(png(100, 300)).error, "too_small");
  assert.equal(validateImage(jpeg(300, 150)).error, "too_small");
  assert.equal(validateImage(png(8001, 300)).error, "too_big_dimensions");
  const a = webp(300, 300); a[20] |= 2; // VP8X-less file: flag ignored; build VP8X animated below
  const vp8x = Buffer.alloc(18); vp8x.write("VP8X", 0); vp8x.writeUInt32LE(10, 4); vp8x[8] = 0x02; vp8x.writeUIntLE(299, 12, 3); vp8x.writeUIntLE(299, 15, 3);
  const body = Buffer.concat([Buffer.from("WEBP"), vp8x]); const hdr = Buffer.alloc(8); hdr.write("RIFF"); hdr.writeUInt32LE(body.length, 4);
  assert.equal(validateImage(new Uint8Array(Buffer.concat([hdr, body, Buffer.alloc(12)]))).error, "animated");
});
test("image: PNG text chunks and trailing payload are stripped, JPEG EXIF is stripped", () => {
  const p = validateImage(png(300, 300, { text: true, trailing: true })); assert.ok(p.ok);
  const s = Buffer.from(p.image.bytes).toString("latin1");
  assert.ok(!s.includes("tEXt") && !s.includes("secret-gps") && !s.includes("<?php"));
  assert.ok(validateImage(Buffer.from(p.image.bytes)).ok, "sanitised output is still a valid PNG");
  const j = validateImage(jpeg(300, 300, { exif: true })); assert.ok(j.ok);
  assert.ok(!Buffer.from(j.image.bytes).toString("latin1").includes("GPS"));
  assert.ok(Buffer.from(j.image.bytes).toString("latin1").includes("JFIF"));
});
test("image: identical content -> identical hash; one changed pixel -> different hash", () => {
  assert.equal(validateImage(png(300, 300, { salt: 1 })).image.sha256, validateImage(png(300, 300, { salt: 1 })).image.sha256);
  assert.notEqual(validateImage(png(300, 300, { salt: 1 })).image.sha256, validateImage(png(300, 300, { salt: 2 })).image.sha256);
  // Metadata differences do not create a "new" screenshot.
  assert.equal(validateImage(png(300, 300, { text: true })).image.sha256, validateImage(png(300, 300)).image.sha256);
});

test("ocr: code and username matching", () => {
  const c = "AL-7K2M-9QXD-4H8R-VTN3";
  assert.ok(findCode(`bio: AL 7K2M 9QXD\n4H8R VTN3`, c));
  assert.ok(!findCode("nothing here", c));
  assert.ok(findUsername("Profile of @Sam.Dev  followers 10", "sam.dev"));
  assert.ok(!findUsername("samuel.devlin", "sam.dev"));
  assert.ok(!findUsername("xsam.dev", "sam.dev"));
  assert.ok(!findUsername("anything", "a"));
});
test("ocr: engine absent/throws -> unavailable; low confidence -> unclear; good -> ok", async () => {
  const code = "AL-7K2M-9QXD-4H8R-VTN3"; const has = (t) => findCode(t, code); const b = new Uint8Array(1);
  assert.equal((await matchScreenshot(null, b, "image/png", has, "sam")).status, "unavailable");
  assert.equal((await matchScreenshot({ recognize: async () => { throw new Error("x"); } }, b, "image/png", has, "sam")).status, "unavailable");
  assert.equal((await matchScreenshot({ recognize: async () => ({ text: "AL7K2M9QXD4H8RVTN3 sam", confidence: 10 }) }, b, "image/png", has, "sam")).status, "unclear");
  const ok = await matchScreenshot({ recognize: async () => ({ text: "sam\nAL-7K2M-9QXD-4H8R-VTN3", confidence: 91.4 }) }, b, "image/png", has, "sam");
  assert.deepEqual([ok.status, ok.codeFound, ok.usernameFound, ok.confidence], ["ok", true, true, 91]);
});

test("inactive account: verification code and screenshot flows stop before service-role or Storage calls", async () => {
  let limiterCalls = 0;
  let serviceCalls = 0;
  let clientCalls = 0;
  let uploads = 0;
  const deps = {
    user: { id: "11111111-1111-4111-8111-111111111111", emailConfirmed: true, accountActive: false },
    limiter: { hit: async () => { limiterCalls++; return { ok: true, retryAfterSec: 0 }; } },
    ip: null,
    client: {
      rpc: async () => { clientCalls++; throw new Error("inactive account reached session RPC"); },
      from: () => { clientCalls++; throw new Error("inactive account reached session table read"); },
    },
    service: {
      rpc: async () => { serviceCalls++; throw new Error("inactive account reached service RPC"); },
      requestRow: async () => { serviceCalls++; throw new Error("inactive account reached service request read"); },
      insertAttempt: async () => { serviceCalls++; throw new Error("inactive account reached service attempt write"); },
    },
    storage: {
      upload: async () => { uploads++; return true; },
      remove: async () => {},
    },
    ocr: null,
    adapterCtx: { fetch: async () => { throw new Error("inactive account reached external adapter"); }, env: {} },
  };

  const code = await startVerificationFlow(deps, { accountId: "22222222-2222-4222-8222-222222222222" });
  assert.equal(code.status, "error");
  assert.match(code.message, /account cannot do this right now/i);

  const screenshot = await submitScreenshotFlow(deps, {
    accountId: "22222222-2222-4222-8222-222222222222",
    file: { bytes: new Uint8Array([1, 2, 3]) },
  });
  assert.equal(screenshot.status, "error");
  assert.match(screenshot.message, /account cannot do this right now/i);

  assert.equal(limiterCalls, 0, "inactive account is rejected before rate-limit/session work");
  assert.equal(clientCalls, 0, "inactive account must not call user-session RPC/table access");
  assert.equal(serviceCalls, 0, "inactive account must not call service-role verification RPCs");
  assert.equal(uploads, 0, "inactive account must not upload verification evidence");
});

test("capability matrix: exactly the 20 approved networks in the approved order", () => {
  assert.deepEqual(CAPABILITIES.map((c) => c.slug), ["instagram", "youtube", "threads", "x-twitter", "linkedin", "github", "tiktok", "telegram", "reddit", "soundcloud", "discord", "quora", "spotify", "facebook", "snapchat", "pinterest", "likee", "vk", "bluesky", "max"]);
  for (const c of CAPABILITIES) assert.equal(c.mode === "manual", c.adapter === null, c.slug);
  assert.equal(capabilityFor("bluesky").mode, "automatic");
  assert.equal(capabilityFor("instagram").mode, "manual");
  assert.equal(CAPABILITIES.filter((c) => c.mode !== "manual").length, 3);
  assert.equal(capabilityFor("telegram").mode, "manual");
  assert.equal(capabilityFor("telegram").adapter, null);
});
