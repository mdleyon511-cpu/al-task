import test from "node:test";
import assert from "node:assert/strict";
import { COINGECKO_TRX_USD_URL, fetchTrxUsdPrice } from "../../src/lib/integrations/core/trx-price.ts";

const ok = (value) => ({ ok: true, status: 200, json: async () => ({ tron: { usd: value } }) });
const http = (status) => ({ ok: false, status, json: async () => ({}) });

test("approved TRX adapter pins its HTTPS endpoint and sends only a read-only GET", async () => {
  let seen;
  const price = await fetchTrxUsdPrice({ fetcher: async (url, init) => { seen = { url, init }; return ok(0.123456789); } });
  assert.equal(COINGECKO_TRX_USD_URL, "https://api.coingecko.com/api/v3/simple/price?ids=tron&vs_currencies=usd");
  assert.equal(seen.url, COINGECKO_TRX_USD_URL);
  assert.equal(seen.init.method, "GET");
  assert.equal(seen.init.redirect, "error");
  assert.equal(seen.init.cache, "no-store");
  assert.equal(seen.init.headers.accept, "application/json");
  assert.equal("body" in seen.init, false);
  assert.equal("authorization" in seen.init.headers, false);
  assert.deepEqual(price, { rate: "0.12345679", source: "coingecko.com simple/price" });
});

test("temporary HTTP failures retry once, while permanent HTTP failures do not retry", async () => {
  let calls = 0;
  const transient = await fetchTrxUsdPrice({ fetcher: async () => (++calls === 1 ? http(503) : ok(0.25)), wait: async () => {} });
  assert.equal(calls, 2);
  assert.equal(transient.rate, "0.25000000");
  calls = 0;
  const permanent = await fetchTrxUsdPrice({ fetcher: async () => { calls += 1; return http(401); }, wait: async () => {} });
  assert.equal(calls, 1);
  assert.equal(permanent, null);
});

test("network failure retries once and emits only a safe code after the two-attempt ceiling", async () => {
  let calls = 0;
  const failures = [];
  const result = await fetchTrxUsdPrice({
    fetcher: async () => { calls += 1; throw new Error("secret response https://private.example/?token=abc"); },
    wait: async () => {},
    onFailure: (failure) => failures.push(failure),
  });
  assert.equal(result, null);
  assert.equal(calls, 2);
  assert.deepEqual(failures, [{ failureCode: "network_error", attempt: 2 }]);
  assert.equal(JSON.stringify(failures).includes("token=abc"), false);
});

test("timeout aborts and reports the fixed timeout code", async () => {
  let calls = 0;
  const failures = [];
  const result = await fetchTrxUsdPrice({
    timeoutMs: 1_000,
    fetcher: async (_url, init) => {
      calls += 1;
      await new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
      throw new Error("unreachable");
    },
    wait: async () => {},
    onFailure: (failure) => failures.push(failure),
  });
  assert.equal(result, null);
  assert.equal(calls, 2);
  assert.deepEqual(failures, [{ failureCode: "timeout", attempt: 2 }]);
});

test("malformed or implausible price responses are rejected without retry", async () => {
  for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1_000, "0.2", null]) {
    let calls = 0;
    const failures = [];
    const result = await fetchTrxUsdPrice({
      fetcher: async () => { calls += 1; return ok(value); },
      onFailure: (failure) => failures.push(failure),
      wait: async () => {},
    });
    assert.equal(result, null);
    assert.equal(calls, 1);
    assert.deepEqual(failures, [{ failureCode: "invalid_response", attempt: 1 }]);
  }
});

test("diagnostic callback failure cannot break a valid quote", async () => {
  const price = await fetchTrxUsdPrice({ fetcher: async () => ok(1.25), onFailure: () => { throw new Error("diagnostic failure"); } });
  assert.equal(price.rate, "1.25000000");
});
