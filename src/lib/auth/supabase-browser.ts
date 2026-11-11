import { createBrowserClient } from "@supabase/ssr";
import { authCookieOptions, getSupabaseEnv } from "./env";

/** Browser client. Not used by the Phase 03 forms (they use Server Actions) but
 *  provided for later phases that need realtime/client reads. */
export function createSupabaseBrowserClient() {
  const { url, key } = getSupabaseEnv();
  return createBrowserClient(url, key, { cookieOptions: authCookieOptions });
}
