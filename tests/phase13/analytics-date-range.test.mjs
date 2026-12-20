import test from "node:test";
import assert from "node:assert/strict";
import { parseAnalyticsDateRange } from "../../src/lib/analytics/core/date-range.ts";

test("valid single-day range becomes a half-open UTC interval", () => {
  const result = parseAnalyticsDateRange("2026-12-20", "2026-12-20");
  assert.deepEqual(result, {
    ok: true,
    value: {
      from: "2026-12-20",
      to: "2026-12-20",
      startInclusive: "2026-12-20T00:00:00.000Z",
      endExclusive: "2026-12-21T00:00:00.000Z",
    },
  });
});

test("inclusive multi-day range ends at midnight after the requested final day", () => {
  const result = parseAnalyticsDateRange("2026-12-01", "2026-12-31");
  assert.equal(result.ok, true);
  assert.equal(result.value.startInclusive, "2026-12-01T00:00:00.000Z");
  assert.equal(result.value.endExclusive, "2027-01-01T00:00:00.000Z");
});

test("valid leap day is accepted", () => {
  const result = parseAnalyticsDateRange("2024-02-29", "2024-02-29");
  assert.equal(result.ok, true);
  assert.equal(result.value.endExclusive, "2024-03-01T00:00:00.000Z");
});

test("non-leap February 29 is rejected", () => {
  assert.deepEqual(parseAnalyticsDateRange("2025-02-29", "2025-03-01"), {
    ok: false,
    field: "from",
    reason: "invalid_date",
  });
});

test("impossible calendar dates are rejected instead of normalized", () => {
  assert.deepEqual(parseAnalyticsDateRange("2026-02-30", "2026-03-01"), {
    ok: false,
    field: "from",
    reason: "invalid_date",
  });
  assert.deepEqual(parseAnalyticsDateRange("2026-02-01", "2026-04-31"), {
    ok: false,
    field: "to",
    reason: "invalid_date",
  });
});

test("empty, malformed and non-string inputs are rejected", () => {
  for (const input of [null, undefined, "", 20261201, "2026-1-01", "12/01/2026"]) {
    assert.equal(parseAnalyticsDateRange(input, "2026-12-20").ok, false);
    assert.equal(parseAnalyticsDateRange("2026-12-01", input).ok, false);
  }
});

test("a range ending before it starts is rejected", () => {
  assert.deepEqual(parseAnalyticsDateRange("2026-12-21", "2026-12-20"), {
    ok: false,
    field: "to",
    reason: "before_from",
  });
});

test("calendar date values are not shifted by the runtime local timezone", () => {
  const result = parseAnalyticsDateRange("2000-01-01", "2000-01-02");
  assert.equal(result.ok, true);
  assert.equal(result.value.startInclusive, "2000-01-01T00:00:00.000Z");
  assert.equal(result.value.endExclusive, "2000-01-03T00:00:00.000Z");
});

test("year zero is rejected", () => {
  assert.equal(parseAnalyticsDateRange("0000-01-01", "0000-01-01").ok, false);
});
