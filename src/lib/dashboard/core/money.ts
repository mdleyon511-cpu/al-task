// Exact money handling for the dashboard. Pure module (no framework imports).
// Phase 02 stores money as numeric(20,8). PostgREST may deliver numbers or
// strings, so values are converted to integer "units" (1e-8) with BigInt and
// only formatted for display. No floating point is used for sums.

export const SCALE = 8;
const FACTOR = 10n ** BigInt(SCALE);

/** Parse a DB numeric (number | decimal string) into integer units (1e-8). null = not a valid amount. */
export function toUnits(value: unknown): bigint | null {
  let s: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Math.abs(value) >= 1e21) return null;
    s = value.toFixed(SCALE);
  } else if (typeof value === "string") {
    s = value.trim();
  } else {
    return null;
  }
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(SCALE, "0").slice(0, SCALE);
  const units = BigInt(m[2]) * FACTOR + BigInt(frac);
  return m[1] ? -units : units;
}

export function sumUnits(values: readonly bigint[]): bigint {
  let total = 0n;
  for (const v of values) total += v;
  return total;
}

/**
 * "$1,234.50", "$0.00", "$0.0025". At least 2 and at most 8 decimals; trailing
 * zeros beyond the second decimal are trimmed. Wallet amounts are USD (Phase 02 A-09).
 */
export function formatUsd(units: bigint): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const whole = (abs / FACTOR).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let frac = (abs % FACTOR).toString().padStart(SCALE, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${negative ? "-" : ""}$${whole}.${frac}`;
}

/** "+$0.50" / "-$2.00" for ledger movements. */
export function formatSignedUsd(units: bigint): string {
  return units > 0n ? `+${formatUsd(units)}` : formatUsd(units);
}
