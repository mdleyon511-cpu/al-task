import test from "node:test";
import assert from "node:assert/strict";
import { parseCanonicalOrigin, resolveSiteUrl } from "../../src/lib/auth/core/site-url.ts";

const prod = (configured, host) => resolveSiteUrl({ configured, host, nodeEnv: "production" });
const dev = (configured, host) => resolveSiteUrl({ configured, host, nodeEnv: "development" });

test("production: valid https canonical origin accepted (trailing slash and port normalised)", () => {
  assert.deepEqual(prod("https://altask.example"), { ok: true, url: "https://altask.example" });
  assert.deepEqual(prod("https://altask.example/"), { ok: true, url: "https://altask.example" });
  assert.deepEqual(prod("https://altask.example:8443"), { ok: true, url: "https://altask.example:8443" });
});

test("production: missing, http, credentials, paths, queries, fragments, junk all rejected", () => {
  for (const bad of [undefined, null, "", "   ", "http://altask.example", "https://u:p@altask.example", "https://altask.example/app", "https://altask.example?x=1", "https://altask.example#top", "https://altask.example@evil.com", "ftp://altask.example", "javascript:alert(1)", "//altask.example", "altask.example", "https://", "https://alt ask.example", "https://altask.example\\evil.com"]) {
    assert.equal(prod(bad).ok, false, String(bad));
  }
});

test("production never trusts the Host header", () => {
  assert.equal(prod(undefined, "evil.example").ok, false);
  assert.deepEqual(prod("https://altask.example", "evil.example"), { ok: true, url: "https://altask.example" });
  assert.deepEqual(prod("https://altask.example", "localhost:3000"), { ok: true, url: "https://altask.example" });
});

test("development: configured URL wins; loopback host accepted; anything else falls back to localhost:3000", () => {
  assert.deepEqual(dev("http://localhost:3001"), { ok: true, url: "http://localhost:3001" });
  assert.deepEqual(dev(undefined, "localhost:3000"), { ok: true, url: "http://localhost:3000" });
  assert.deepEqual(dev(undefined, "127.0.0.1:4000"), { ok: true, url: "http://127.0.0.1:4000" });
  for (const host of ["evil.example", "localhost.evil.example", "localhost:99999x", "localhost@evil.com", "evil.com/localhost:3000", "", null, undefined]) {
    assert.deepEqual(dev(undefined, host), { ok: true, url: "http://localhost:3000" }, String(host));
  }
  assert.deepEqual(dev("not a url", "evil.example"), { ok: true, url: "http://localhost:3000" });
});

test("arbitrary forwarded protocol/host values cannot produce an origin (inputs are never concatenated blindly)", () => {
  for (const host of ["evil.example:443", "a b", "a/b", "[::1]:3000", "javascript:1"]) {
    const r = dev(undefined, host);
    assert.equal(r.url, "http://localhost:3000", host);
  }
});

test("parseCanonicalOrigin returns only an origin", () => {
  assert.equal(parseCanonicalOrigin("https://a.example/", { httpsOnly: true }), "https://a.example");
  assert.equal(parseCanonicalOrigin("http://localhost:3000", { httpsOnly: false }), "http://localhost:3000");
  assert.equal(parseCanonicalOrigin("http://localhost:3000", { httpsOnly: true }), null);
});
