import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { confirmFlow } from "@/lib/auth/core/flows";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";

// Email confirmation / password recovery callback (token_hash or PKCE code).
// Session cookies are written by the server client; the redirect target is
// validated (safeNextPath) so this endpoint cannot be used as an open redirect.
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  let target: string;
  try {
    const client = await createSupabaseServerClient();
    const result = await confirmFlow(client, {
      token_hash: p.get("token_hash"),
      type: p.get("type"),
      code: p.get("code"),
      next: p.get("next"),
    });
    target = result.ok ? result.redirectTo : `/auth/error?reason=${result.reason}`;
  } catch {
    target = "/auth/error?reason=invalid";
  }
  redirect(target);
}
