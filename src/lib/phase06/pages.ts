import "server-only";
import { requireMode } from "@/lib/dashboard/access";
import { formatUsd, toUnits } from "@/lib/dashboard/core/money";

/** Loose query surface for read-only page loaders (RLS / security-definer RPCs enforce access; errors are surfaced, never swallowed). */
export type Loose = {
  from(t: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: any; error: { message: string } | null }>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

export async function modeCtx(mode: "worker" | "advertiser", path: string) {
  const { db, userId } = await requireMode(mode, path);
  return { db: db as unknown as Loose, userId };
}

export function money(v: unknown): string {
  const u = toUnits(v);
  return u === null ? "—" : formatUsd(u);
}
export const dt = (v: unknown): string => (typeof v === "string" && v ? new Date(v).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC" : "—");

export async function walletOf(db: Loose, userId: string) {
  const { data, error } = await db.from("wallets").select("available_balance,reserved_balance").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Could not load your wallet.");
  return data as { available_balance: unknown; reserved_balance: unknown } | null;
}

export async function enabledMethods(db: Loose, purpose: "deposit" | "withdraw") {
  let q = db.from("payment_methods").select("id,code,asset,display_name,deposit_address,min_amount,max_amount,withdrawal_min_gross,withdrawal_network_fee").order("sort_order");
  q = purpose === "deposit" ? q.eq("is_enabled", true) : q.eq("withdrawal_enabled", true);
  const { data, error } = await q;
  if (error) throw new Error("Could not load payment methods.");
  return (data ?? []) as Array<Record<string, unknown>>;
}
