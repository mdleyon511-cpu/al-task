// Unified wallet: Add Funds + Withdraw rules. Pure module. Amounts are whole USD cents-free integers in the UI (the database allows 2 decimals).
// NO payment address, rate or fee is hardcoded here: methods come from public.payment_methods (Admin-managed), TRX rates from a recorded quote.
import { toUnits } from "../../dashboard/core/money.ts";

export const DEPOSIT_MIN = 5;
export const DEPOSIT_MAX = 500;
export const QUICK_AMOUNTS: readonly number[] = [5, 10, 50, 100, 250, 500];
export const REJECTION_PENALTY_USD = 1;
export const TX_HASH_MAX = 200;

export type PaymentMethod = {
  id: string; code: string; asset: string; blockchain_network: string; display_name: string; deposit_address: string | null;
  min_amount: unknown; max_amount: unknown; network_fee: unknown; is_enabled: boolean; withdrawal_enabled: boolean; withdrawal_min_gross: unknown; withdrawal_network_fee: unknown;
};

/** USD amount with at most 2 decimals -> integer cents. null when invalid. */
export function parseUsdCents(raw: unknown): bigint | null {
  const s = typeof raw === "string" ? raw.trim().replace(/^\$/, "") : typeof raw === "number" && Number.isFinite(raw) ? String(raw) : "";
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
}
export const centsToDecimalString = (c: bigint): string => `${c / 100n}.${(c % 100n).toString().padStart(2, "0")}`;

export function validateDepositAmount(raw: unknown, method?: Pick<PaymentMethod, "min_amount" | "max_amount">): { ok: true; cents: bigint } | { ok: false; error: string } {
  const c = parseUsdCents(raw);
  if (c === null) return { ok: false, error: "Enter a valid amount in USD." };
  let min = BigInt(DEPOSIT_MIN) * 100n, max = BigInt(DEPOSIT_MAX) * 100n;
  // A payment method may narrow the window, never widen it beyond the approved $5-$500.
  const mn = method ? toUnits(method.min_amount) : null, mx = method ? toUnits(method.max_amount) : null;
  if (mn !== null && mn / 1_000_000n > min) min = mn / 1_000_000n;
  if (mx !== null && mx / 1_000_000n < max) max = mx / 1_000_000n;
  if (c < min || c > max) return { ok: false, error: `Enter an amount from $${min / 100n} to $${max / 100n}.` };
  return { ok: true, cents: c };
}

/** Transaction hash shape check (a sanity check, not proof of payment: the Admin verifies on the blockchain). */
export function validateTxHash(raw: unknown, methodCode: string): { ok: true; hash: string } | { ok: false; error: string } {
  const h = typeof raw === "string" ? raw.trim() : "";
  if (!h) return { ok: false, error: "Enter the transaction hash of your payment." };
  if (h.length > TX_HASH_MAX || /[^A-Za-z0-9x]/.test(h)) return { ok: false, error: "The transaction hash may contain only letters and numbers." };
  if (methodCode === "usdt_bep20" && !/^0x[0-9a-fA-F]{64}$/.test(h)) return { ok: false, error: "A BNB Smart Chain transaction hash starts with 0x and has 64 hexadecimal characters." };
  if ((methodCode === "usdt_trc20" || methodCode === "trx_tron") && !/^[0-9a-fA-F]{64}$/.test(h)) return { ok: false, error: "A TRON transaction hash has 64 hexadecimal characters." };
  return { ok: true, hash: h };
}

export type WithdrawalPreview = { gross: bigint; fee: bigint; net: bigint };
/** Gross - network fee = net. All in cents-of-a-cent units (1e-8) so fees like 0.4 are exact. Platform fee is $0. */
export function previewWithdrawal(method: Pick<PaymentMethod, "withdrawal_min_gross" | "withdrawal_network_fee">, raw: unknown): { ok: true; value: WithdrawalPreview } | { ok: false; error: string } {
  const cents = parseUsdCents(raw);
  if (cents === null || cents === 0n) return { ok: false, error: "Enter a valid amount in USD." };
  const gross = cents * 1_000_000n;
  const min = toUnits(method.withdrawal_min_gross), fee = toUnits(method.withdrawal_network_fee);
  if (min === null || fee === null) return { ok: false, error: "This withdrawal method is not ready." };
  if (gross < min) return { ok: false, error: `The minimum withdrawal is $${min / 100_000_000n}.` };
  if (gross <= fee) return { ok: false, error: "The amount does not cover the network fee." };
  return { ok: true, value: { gross, fee, net: gross - fee } };
}

export const DEPOSIT_STATUS_LABEL: Record<string, string> = { pending: "Pending review", approved: "Approved", rejected: "Rejected" };
export const WITHDRAWAL_STATUS_LABEL: Record<string, string> = { pending: "Pending", completed: "Paid", rejected: "Rejected" };
