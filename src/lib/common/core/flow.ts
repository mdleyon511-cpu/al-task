// Shared building blocks for the Phase 06 flows (tasks, campaigns, wallet, admin). Pure module.
// Rules: the user id comes only from the verified session; limits are applied before any database call; the database
// message is never shown, it is mapped to a fixed sentence (unknown -> generic).
export type DbError = { message?: string; code?: string } | null;
export type QueryResult = { data: unknown; error: DbError };
export interface RpcClient { rpc(fn: string, args: Record<string, unknown>): PromiseLike<QueryResult> }
export type Limiter = { hit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } | Promise<{ ok: boolean; retryAfterSec: number }> };
export type FlowUser = { id: string; emailConfirmed: boolean; accountActive?: boolean } | null;
export type BaseDeps = { client: RpcClient; user: FlowUser; limiter: Limiter; ip: string | null; onError?: (e: unknown) => void; uuid?: () => string };

export type ActionState<T = undefined> =
  | { status: "idle" }
  | { status: "success"; message: string; stamp: number; data?: T }
  | { status: "error"; message: string; fieldErrors?: Record<string, string>; stamp: number };
export const IDLE: { status: "idle" } = { status: "idle" };

export const GENERIC = "Something went wrong. Please try again.";
export const SIGN_IN = "Your session has expired. Please sign in again.";
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

export const fail = (message: string, fieldErrors?: Record<string, string>): ActionState<never> => ({ status: "error", message, fieldErrors, stamp: Date.now() });
export const ok = <T>(message: string, data?: T): ActionState<T> => ({ status: "success", message, data, stamp: Date.now() });

export async function gate(d: Pick<BaseDeps, "user" | "limiter" | "ip">, key: string, lim: { max: number; windowMs: number }): Promise<ActionState<never> | null> {
  if (!d.user) return fail(SIGN_IN);
  if (!d.user.emailConfirmed) return fail("Please confirm your e-mail address first.");
  const r = await d.limiter.hit(`${key}:${d.user.id}`, lim.max, lim.windowMs);
  if (!r.ok) return fail(`Too many attempts. Please wait ${r.retryAfterSec} seconds and try again.`);
  if (d.ip) {
    const r2 = await d.limiter.hit(`${key}-ip:${d.ip}`, lim.max * 5, lim.windowMs);
    if (!r2.ok) return fail(`Too many attempts. Please wait ${r2.retryAfterSec} seconds and try again.`);
  }
  return null;
}

/** Whole-token match: "account_not_active" must not match inside "network_account_not_active". */
export function mapError(e: DbError | undefined, table: Readonly<Record<string, string>>): string {
  const m = String(e?.message ?? "");
  for (const [token, text] of Object.entries(table)) {
    if (new RegExp(`(^|[^a-z0-9_])${token}($|[^a-z0-9_])`).test(m)) return text;
  }
  if (/(^|[^a-z0-9_])not_authenticated($|[^a-z0-9_])/.test(m)) return SIGN_IN;
  if (/(^|[^a-z0-9_])account_not_active($|[^a-z0-9_])/.test(m)) return "Your AL Task account cannot do this right now.";
  if (/(^|[^a-z0-9_])insufficient_(balance|funds)($|[^a-z0-9_])/.test(m)) return "Your wallet balance is too low for this. Add funds first.";
  if (e?.code === "42501") return "You are not allowed to do this.";
  return GENERIC;
}

/** First row of a PostgREST result (table functions return arrays). */
export const firstRow = <T>(data: unknown): T | null => (Array.isArray(data) ? ((data[0] as T) ?? null) : ((data as T) ?? null));
