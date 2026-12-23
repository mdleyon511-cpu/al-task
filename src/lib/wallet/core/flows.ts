// Wallet flows: TRX quote, deposit request, withdrawal request. Pure module, injected deps.
// The browser never changes a balance: every money movement is a database function (idempotent, ledger-backed). Deposits are PENDING until an
// Admin verifies the transaction on the blockchain; this code never claims a payment succeeded.
import { fail, gate, isUuid, mapError, ok, firstRow, GENERIC, type ActionState, type BaseDeps } from "../../common/core/flow.ts";
import { toUnits, formatUsd } from "../../dashboard/core/money.ts";
import { validateWithdrawalAddress } from "./address.ts";
import { centsToDecimalString, previewWithdrawal, validateDepositAmount, validateTxHash, type PaymentMethod } from "./model.ts";

export interface ReadClient {
  from(table: string): { select(cols: string): { eq(col: string, v: string): { maybeSingle(): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }> } } };
}
/** Live rate source (injected). Returns USD per 1 unit of the asset as a decimal string, plus a human-readable source name. */
export interface RateSource { usdPerUnit(asset: string): Promise<{ rate: string; source: string } | null> }
/** Server-only writer for public.exchange_rate_quotes (service role: the only role with INSERT on it). */
export interface QuoteWriter { insert(row: { user_id: string; payment_method_id: string; asset: string; rate_usd: string; rate_source: string; quoted_at: string; expires_at: string; usd_amount: string; required_asset_amount: string }): PromiseLike<{ data: unknown; error: { message?: string } | null }> }
export type WalletDeps = BaseDeps & { read: ReadClient; rates?: RateSource; quotes?: QuoteWriter; now?: () => Date };

export const QUOTE_TTL_MS = 10 * 60_000;
export const WALLET_ERRORS: Readonly<Record<string, string>> = {
  duplicate_deposit_request: "This transaction hash was already submitted.",
  invalid_deposit_amount: "Enter an amount from $5 to $500.",
  payment_method_unavailable: "This payment method is not available right now.",
  quote_amount_mismatch: "The quote does not match this amount. Get a new quote.",
  quote_expired: "The TRX quote expired. Get a new quote and pay the new amount.",
  quote_not_applicable: "This quote cannot be used here. Get a new quote.",
  quote_required: "Get a TRX quote first.",
  amount_does_not_cover_network_fee: "The amount does not cover the network fee.",
  below_minimum_withdrawal: "The amount is below the minimum for this method.",
  invalid_withdrawal_amount: "Enter a valid withdrawal amount.",
  request_id_conflict: "This request was already used. Please reload the page and try again.",
  withdrawal_method_unavailable: "This withdrawal method is not available right now.",
};

async function loadMethod(d: WalletDeps, id: string): Promise<PaymentMethod | null> {
  const r = await d.read.from("payment_methods").select("id,code,asset,blockchain_network,display_name,deposit_address,min_amount,max_amount,network_fee,is_enabled,withdrawal_enabled,withdrawal_min_gross,withdrawal_network_fee").eq("id", id).maybeSingle();
  return r.error ? null : (r.data as PaymentMethod | null);
}

/** units(1e-8 USD) * 1e8 / rate(1e-8) rounded UP at 8 decimals: the sender always covers the USD value. */
export function requiredAssetUnits(usdUnits: bigint, rateUnits: bigint): bigint | null {
  if (rateUnits <= 0n) return null;
  const num = usdUnits * 100_000_000n;
  return (num + rateUnits - 1n) / rateUnits;
}
const fmt8 = (u: bigint) => `${u / 100_000_000n}.${(u % 100_000_000n).toString().padStart(8, "0")}`;

export async function requestQuoteFlow(d: WalletDeps, raw: { methodId?: unknown; amount?: unknown }): Promise<ActionState<{ quoteId: string; asset: string; requiredAmount: string; rate: string; source: string; expiresAt: string }>> {
  const b = await gate(d, "wallet-quote", { max: 10, windowMs: 10 * 60_000 }); if (b) return b;
  if (!isUuid(raw.methodId)) return fail("Choose a payment method.");
  if (!d.rates || !d.quotes) return fail("Live TRX pricing is not available right now. Please use USDT or try later.");
  try {
    const m = await loadMethod(d, raw.methodId);
    if (!m || !m.is_enabled || m.asset !== "TRX") return fail(WALLET_ERRORS.payment_method_unavailable);
    const amt = validateDepositAmount(raw.amount, m);
    if (!amt.ok) return fail(amt.error, { amount: amt.error });
    const live = await d.rates.usdPerUnit("TRX");
    const rateUnits = live ? toUnits(live.rate) : null;
    if (!live || rateUnits === null || rateUnits <= 0n) return fail("We could not get a live TRX price right now. Please try again in a minute.");
    const usdUnits = amt.cents * 1_000_000n;
    const need = requiredAssetUnits(usdUnits, rateUnits);
    if (need === null) return fail(GENERIC);
    const now = (d.now ?? (() => new Date()))();
    const expires = new Date(now.getTime() + QUOTE_TTL_MS);
    const w = await d.quotes.insert({ user_id: d.user!.id, payment_method_id: m.id, asset: "TRX", rate_usd: fmt8(rateUnits), rate_source: live.source.slice(0, 80), quoted_at: now.toISOString(), expires_at: expires.toISOString(), usd_amount: centsToDecimalString(amt.cents), required_asset_amount: fmt8(need) });
    const row = firstRow<{ id?: string }>(w.data);
    if (w.error || !row?.id) return fail(GENERIC);
    return ok("Quote recorded. Send exactly this amount before it expires.", { quoteId: row.id, asset: "TRX", requiredAmount: fmt8(need), rate: fmt8(rateUnits), source: live.source, expiresAt: expires.toISOString() });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export async function addFundsFlow(d: WalletDeps, raw: { methodId?: unknown; amount?: unknown; txHash?: unknown; quoteId?: unknown; note?: unknown }): Promise<ActionState<{ requestId: string }>> {
  const b = await gate(d, "wallet-deposit", { max: 10, windowMs: 10 * 60_000 }); if (b) return b;
  if (!isUuid(raw.methodId)) return fail("Choose a payment method.");
  try {
    const m = await loadMethod(d, raw.methodId);
    if (!m || !m.is_enabled || !m.deposit_address) return fail(WALLET_ERRORS.payment_method_unavailable);
    const amt = validateDepositAmount(raw.amount, m);
    if (!amt.ok) return fail(amt.error, { amount: amt.error });
    const h = validateTxHash(raw.txHash, m.code);
    if (!h.ok) return fail(h.error, { txHash: h.error });
    const needsQuote = m.asset === "TRX";
    if (needsQuote && !isUuid(raw.quoteId)) return fail(WALLET_ERRORS.quote_required, { quote: "Get a TRX quote first." });
    const note = typeof raw.note === "string" ? raw.note.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 300) : "";
    const r = await d.client.rpc("create_deposit_request", { p_payment_method_id: m.id, p_amount_usd: centsToDecimalString(amt.cents), p_tx_hash: h.hash, p_quote_id: needsQuote ? raw.quoteId : null, p_screenshot_path: null, p_note: note || null });
    if (r.error) return fail(mapError(r.error, WALLET_ERRORS));
    return ok("Deposit request sent. Your balance is credited only after an Admin verifies the payment.", { requestId: String(r.data) });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export async function withdrawFlow(d: WalletDeps, raw: { methodId?: unknown; amount?: unknown; address?: unknown; requestId?: unknown }): Promise<ActionState<{ requestId: string; net: string }>> {
  const b = await gate(d, "wallet-withdraw", { max: 6, windowMs: 10 * 60_000 }); if (b) return b;
  if (!isUuid(raw.methodId)) return fail("Choose a withdrawal method.");
  if (!isUuid(raw.requestId)) return fail("Please reload the page and try again.");
  try {
    const m = await loadMethod(d, raw.methodId);
    if (!m || !m.withdrawal_enabled) return fail(WALLET_ERRORS.withdrawal_method_unavailable);
    const prev = previewWithdrawal(m, raw.amount);
    if (!prev.ok) return fail(prev.error, { amount: prev.error });
    const a = validateWithdrawalAddress(raw.address, m.code);
    if (!a.ok) return fail(a.error, { address: a.error });
    const r = await d.client.rpc("request_withdrawal", { p_payment_method_id: m.id, p_amount_gross: centsToDecimalString(prev.value.gross / 1_000_000n), p_destination_address: a.address, p_request_id: raw.requestId });
    if (r.error) return fail(mapError(r.error, WALLET_ERRORS));
    return ok(`Withdrawal requested. You will receive ${formatUsd(prev.value.net)} after the network fee, paid manually by an Admin.`, { requestId: String(r.data), net: formatUsd(prev.value.net) });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
