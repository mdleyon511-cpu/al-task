import "server-only";
import { clientIp, limiter } from "@/lib/auth/limiter";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";
import { createServiceClient } from "@/lib/supabase/service";
import type { BaseDeps, RpcClient } from "@/lib/common/core/flow";
import type { EvidenceStorage, ServiceClient } from "@/lib/verification/core/pipeline";
import type { AdminClient } from "@/lib/admin/core/actions";
import type { QuoteWriter, RateSource } from "@/lib/wallet/core/flows";
import { toPermissionSet } from "@/lib/admin/core/access";
import { fetchTrxUsdPrice } from "@/lib/integrations/core/trx-price";

type SB = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Session-based deps. The user id comes from supabase.auth.getUser() (confirmed by the Auth server), never from a form. */
export async function sessionDeps(): Promise<{ supabase: SB; base: BaseDeps }> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  const user = error ? null : data.user;
  // Fail closed when the own-profile status cannot be read. RLS permits the
  // authenticated user to read their own account_status; this is deliberately
  // not part of the shared gate because suspended users must still reach Support.
  let accountActive = false;
  if (user) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("account_status")
      .eq("id", user.id)
      .maybeSingle();
    accountActive = !profileError && profile?.account_status === "active";
  }
  return {
    supabase,
    base: {
      client: supabase as unknown as RpcClient,
      user: user ? { id: user.id, emailConfirmed: !!user.email_confirmed_at, accountActive } : null,
      limiter,
      ip: await clientIp(),
      onError: (e) => console.error("[altask] unexpected failure:", e instanceof Error ? e.message : "unknown"),
    },
  };
}

/** Only these form keys are read (allow-list); anything else a browser adds is ignored. */
export function formToRaw(fd: FormData, keys: readonly string[]): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  for (const k of keys) { const v = fd.get(k); if (typeof v === "string") raw[k] = v; }
  return raw;
}
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export async function readImageField(fd: FormData, key: string): Promise<{ bytes: Uint8Array } | null> {
  const f = fd.get(key);
  if (!(f instanceof File) || f.size === 0 || f.size > MAX_UPLOAD_BYTES) return f instanceof File && f.size > MAX_UPLOAD_BYTES ? { bytes: new Uint8Array(MAX_UPLOAD_BYTES + 1) } : null;
  return { bytes: new Uint8Array(await f.arrayBuffer()) };
}

export function storageFor(bucket: "network-evidence" | "task-proofs" | "deposit-proofs"): EvidenceStorage {
  return {
    async upload(path, bytes, mime) {
      // Service-role Storage bypasses RLS. Re-check the owner immediately before
      // upload so a profile suspension after sessionDeps() cannot reuse stale state.
      const ownerId = path.split("/")[0];
      if (!ownerId) return false;
      const service = createServiceClient();
      const { data: accountIsActive, error: profileError } = await service.rpc(
        "service_is_account_active",
        { p_user_id: ownerId },
      );
      if (profileError || accountIsActive !== true) return false;
      const { error } = await service.storage.from(bucket).upload(path, bytes, { contentType: mime, upsert: false, cacheControl: "private, max-age=0" });
      return !error;
    },
    async remove(path) { await createServiceClient().storage.from(bucket).remove([path]); },
  };
}

export function verifyServiceClient(): ServiceClient {
  const svc = createServiceClient();
  return {
    rpc: (fn, args) => svc.rpc(fn, args) as unknown as ReturnType<ServiceClient["rpc"]>,
    requestRow: (id) => svc.rpc("service_get_verification_request", { p_request_id: id }) as unknown as ReturnType<ServiceClient["requestRow"]>,
    insertAttempt: (row) => svc.rpc("service_record_verification_attempt", {
      p_request_id: row.request_id,
      p_screenshot_path: row.screenshot_path,
      p_result: row.result,
      p_failure_reason: row.failure_reason ?? null,
    }) as unknown as ReturnType<ServiceClient["insertAttempt"]>,
  };
}

export function quoteWriter(): QuoteWriter {
  return { insert: (row) => createServiceClient().from("exchange_rate_quotes").insert(row).select("id") as unknown as ReturnType<QuoteWriter["insert"]> };
}

/**
 * Live TRX/USD price. Source: CoinGecko public API (no key). Nothing is hardcoded: if the request fails or the answer is not a positive
 * number, no quote is created. The owner may replace this source (see docs/KNOWN_LIMITATIONS_AND_OWNER_DECISIONS.md).
 */
export const rateSource: RateSource = {
  async usdPerUnit(asset) {
    if (asset !== "TRX") return null;
    return fetchTrxUsdPrice({
      timeoutMs: 3_500,
      onFailure: (failure) => console.warn("[altask:integration]", {
        provider: "coingecko", operation: "trx-usd-price", outcome: "failed",
        failureCode: failure.failureCode, attempts: failure.attempt,
      }),
    });
  },
};

/** Admin client over the USER's session (RLS + SECURITY DEFINER checks apply). Updates report how many rows changed. */
export function adminClientFrom(supabase: SB): AdminClient {
  return {
    rpc: (fn, args) => supabase.rpc(fn, args) as unknown as ReturnType<AdminClient["rpc"]>,
    async update(table, keyCol, key, patch) {
      const { data, error } = await supabase.from(table).update(patch).eq(keyCol, key).select(keyCol);
      return { count: Array.isArray(data) ? data.length : 0, error };
    },
    async insert(table, row) { const { error } = await supabase.from(table).insert(row); return { error }; },
  };
}

/** Permission codes of the signed-in user, read from the database on every call (RLS: own admin_user_roles rows). */
export async function loadAdminPermissions(supabase: SB, userId: string): Promise<Set<string>> {
  const { data, error } = await supabase.from("admin_user_roles").select("admin_roles(admin_role_permissions(admin_permissions(code)))").eq("user_id", userId);
  if (error) return new Set();
  return toPermissionSet(data);
}
