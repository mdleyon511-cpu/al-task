import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Service-role client. SERVER ONLY (the "server-only" import makes the build fail if a client component imports this file).
 * It is used for exactly three things: private evidence uploads, the verification-pipeline functions that only the service role
 * may execute, and recording TRX quotes. The key comes from SUPABASE_SERVICE_ROLE_KEY (never NEXT_PUBLIC_*, never committed).
 * The service role is least-privilege in this schema (see supabase/migrations): it cannot call wallet or admin functions.
 */
let cached: SupabaseClient | null = null;
export function createServiceClient(): SupabaseClient {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured on the server.");
  cached = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return cached;
}
export const serviceConfigured = (): boolean => !!process.env.SUPABASE_SERVICE_ROLE_KEY && !!process.env.NEXT_PUBLIC_SUPABASE_URL;
