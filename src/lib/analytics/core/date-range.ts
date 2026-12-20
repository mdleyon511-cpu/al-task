/**
 * Shared date-range validation for reporting APIs.
 *
 * Date inputs are calendar dates (YYYY-MM-DD), interpreted at UTC midnight.
 * The returned range is half-open: [startInclusive, endExclusive). This keeps
 * the requested final day inclusive while allowing indexed timestamp queries
 * without applying a date function to the database column.
 */
const DAY_MS = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export type AnalyticsDateRange = {
  from: string;
  to: string;
  startInclusive: string;
  endExclusive: string;
};

export type AnalyticsDateRangeResult =
  | { ok: true; value: AnalyticsDateRange }
  | {
      ok: false;
      field: "from" | "to";
      reason: "invalid_date" | "before_from";
    };

function parseUtcDate(value: unknown): number | null {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) return null;
  if (Number(value.slice(0, 4)) < 1) return null;

  const timestamp = Date.parse(value + "T00:00:00.000Z");
  if (!Number.isFinite(timestamp)) return null;

  // Date.parse may normalize some impossible calendar dates. Require an exact
  // round trip so inputs such as 2026-02-30 are rejected.
  return new Date(timestamp).toISOString().slice(0, 10) === value
    ? timestamp
    : null;
}

/**
 * Validate an inclusive calendar range and return UTC timestamp boundaries
 * suitable for gte(startInclusive) and lt(endExclusive).
 *
 * No implicit default or maximum range is applied; callers own those product
 * decisions and can share this strict parser without hidden policy.
 */
export function parseAnalyticsDateRange(
  from: unknown,
  to: unknown,
): AnalyticsDateRangeResult {
  const fromMs = parseUtcDate(from);
  if (fromMs === null) return { ok: false, field: "from", reason: "invalid_date" };

  const toMs = parseUtcDate(to);
  if (toMs === null) return { ok: false, field: "to", reason: "invalid_date" };

  if (fromMs > toMs) return { ok: false, field: "to", reason: "before_from" };

  return {
    ok: true,
    value: {
      from: from as string,
      to: to as string,
      startInclusive: new Date(fromMs).toISOString(),
      endExclusive: new Date(toMs + DAY_MS).toISOString(),
    },
  };
}
