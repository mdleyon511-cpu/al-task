// Link / unlink flows. Pure module: the Server Actions only wire the real Supabase client, limiter and session in.
// Security rules enforced here:
//   * the user id ALWAYS comes from the verified session (`user`), never from the form;
//   * the form is read through an allow-list (networkSlug, username, url, two confirmations, accountId);
//     a submitted user id / role / status is ignored by construction;
//   * input is validated again on the server; the database then enforces the slot rule and ownership atomically;
//   * raw database messages are never returned: they are mapped to fixed, safe sentences.
import { validateSubmission, asBool, type FieldErrors } from "./validation.ts";

export type QueryResult = { data: unknown; error: { message?: string; code?: string } | null };
export interface NetClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<QueryResult>;
  from(table: string): {
    select(columns: string): { eq(col: string, val: string): { maybeSingle(): PromiseLike<QueryResult> } };
  };
}
export type Limiter = { hit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } | Promise<{ ok: boolean; retryAfterSec: number }> };
export type FlowUser = { id: string; emailConfirmed: boolean } | null;
export type Deps = { client: NetClient; user: FlowUser; limiter: Limiter; ip: string | null };

export type ActionState =
  | { status: "idle" }
  | { status: "success"; message: string; stamp: number; accountId?: string }
  | { status: "error"; message: string; fieldErrors?: FieldErrors; values?: { username: string; url: string }; stamp: number };
export const IDLE: ActionState = { status: "idle" };

const GENERIC = "Something went wrong. Please try again.";
const SIGN_IN = "Your session has expired. Please sign in again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LINK_LIMIT = { max: 10, windowMs: 10 * 60_000 };
export const UNLINK_LIMIT = { max: 20, windowMs: 10 * 60_000 };

/** Database error -> safe sentence. Unknown errors become the generic sentence (no internals leak). */
export function mapDbError(err: { message?: string; code?: string } | null | undefined): string {
  const m = String(err?.message ?? "");
  // Whole-token match: "account_not_active" must not match inside "network_account_not_active".
  const has = (token: string) => new RegExp(`(^|[^a-z0-9_])${token}($|[^a-z0-9_])`).test(m);
  if (has("network_slot_already_used")) return "You already have an account on this network. Unlink it first, or wait for its review, before adding another one.";
  if (has("network_account_already_linked")) return "This account is already linked to an AL Task user. Each social account can be used only once.";
  if (has("account_conditions_not_confirmed")) return "Please confirm that the profile has a profile photo and is public.";
  if (has("username_and_url_mismatch")) return "The username and the profile link belong to different accounts.";
  if (has("network_unavailable")) return "This network is not available right now.";
  if (has("account_not_active")) return "Your AL Task account cannot add accounts right now.";
  if (has("network_account_not_found")) return "This account was not found.";
  if (has("network_account_not_active")) return "This account is not linked any more.";
  if (err?.code === "23514") return "Some of the information was not accepted. Please check it and try again.";
  return GENERIC;
}

const err = (message: string, extra: Partial<Extract<ActionState, { status: "error" }>> = {}): ActionState => ({ status: "error", message, stamp: Date.now(), ...extra });

async function gate(d: Deps, key: string, lim: { max: number; windowMs: number }): Promise<ActionState | null> {
  if (!d.user) return err(SIGN_IN);
  if (!d.user.emailConfirmed) return err("Please confirm your e-mail address first.");
  const r = await d.limiter.hit(`${key}:${d.user.id}`, lim.max, lim.windowMs);
  if (!r.ok) return err(`Too many attempts. Please wait ${r.retryAfterSec} seconds and try again.`);
  if (d.ip) {
    const r2 = await d.limiter.hit(`${key}-ip:${d.ip}`, lim.max * 5, lim.windowMs);
    if (!r2.ok) return err(`Too many attempts. Please wait ${r2.retryAfterSec} seconds and try again.`);
  }
  return null;
}

const text = (raw: Record<string, unknown>, k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : "");

export async function linkAccountFlow(d: Deps, raw: Record<string, unknown>): Promise<ActionState> {
  const blocked = await gate(d, "net-link", LINK_LIMIT);
  if (blocked) return blocked;
  const values = { username: text(raw, "username"), url: text(raw, "url") };
  const v = validateSubmission({ networkSlug: text(raw, "networkSlug"), ...values, confirmPhoto: asBool(raw.confirmPhoto), confirmPublic: asBool(raw.confirmPublic) });
  if (!v.ok) return err("Please correct the highlighted fields.", { fieldErrors: v.errors, values });
  try {
    // The network id is looked up server-side from the slug; an id sent by the browser is never used.
    const net = await d.client.from("networks").select("id,is_enabled").eq("slug", v.network.slug).maybeSingle();
    const row = net.data as { id?: unknown; is_enabled?: unknown } | null;
    if (net.error || !row || typeof row.id !== "string" || row.is_enabled !== true) {
      return err(net.error ? GENERIC : "This network is not available right now.", { values });
    }
    const res = await d.client.rpc("submit_network_account", {
      p_network_id: row.id, p_account_username: v.username, p_account_url: v.url,
      p_declared_profile_photo: true, p_declared_profile_public: true,
    });
    if (res.error) return err(mapDbError(res.error), { values });
    if (typeof res.data !== "string" || !UUID.test(res.data)) return err(GENERIC, { values });
    return { status: "success", message: `${v.network.name} account submitted. Its status is Pending until it is verified.`, stamp: Date.now(), accountId: res.data };
  } catch {
    return err(GENERIC, { values });
  }
}

export async function unlinkAccountFlow(d: Deps, raw: Record<string, unknown>): Promise<ActionState> {
  const blocked = await gate(d, "net-unlink", UNLINK_LIMIT);
  if (blocked) return blocked;
  const id = text(raw, "accountId");
  if (!UUID.test(id)) return err("This account was not found.");
  if (raw.confirm !== "yes") return err("Please confirm that you want to unlink this account.");
  try {
    // Ownership is checked by the database function (it only finds rows of auth.uid()).
    const res = await d.client.rpc("unlink_network_account", { p_account_id: id });
    if (res.error) return err(mapDbError(res.error));
    return { status: "success", message: "Account unlinked. The network slot is available again.", stamp: Date.now(), accountId: id };
  } catch {
    return err(GENERIC);
  }
}
