import { NextResponse, type NextRequest } from "next/server";
import { requireVerifiedUser } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { decideEvidence, SIGNED_URL_SECONDS } from "@/lib/admin/core/access";
import { loadAdminPermissions } from "@/lib/phase06/server";

const NO_STORE = { "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const deny = (status: number) => new NextResponse(status === 400 ? "Bad request" : "Not found", { status, headers: NO_STORE });

/**
 * Private evidence. Every request: (1) session confirmed by the Auth server, (2) permissions read from the database,
 * (3) bucket/path validated against an allow-list, (4) the path must be REGISTERED in the evidence table when read with the
 * caller's own session (RLS), (5) only then a 60-second signed URL is issued with the service role. No public URLs exist.
 */
export async function GET(req: NextRequest) {
  const { supabase, user } = await requireVerifiedUser("/admin");
  const permissions = await loadAdminPermissions(supabase, user.id);
  const d = decideEvidence({ bucket: req.nextUrl.searchParams.get("bucket"), path: req.nextUrl.searchParams.get("path"), permissions, sessionUserId: user.id });
  if (!d.ok) return deny(d.status);
  const db = supabase as unknown as { from(t: string): any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { data, error } = await db.from(d.table).select("id").eq(d.column, d.path).limit(1);
  if (error || !Array.isArray(data) || data.length !== 1) return deny(404);
  const signed = await createServiceClient().storage.from(d.bucket).createSignedUrl(d.path, SIGNED_URL_SECONDS);
  if (signed.error || !signed.data?.signedUrl) return deny(404);
  return NextResponse.redirect(signed.data.signedUrl, { status: 302, headers: NO_STORE });
}
