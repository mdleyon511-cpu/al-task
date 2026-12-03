import { NextResponse, type NextRequest } from "next/server";
import { requireVerifiedUser } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { SIGNED_URL_SECONDS } from "@/lib/admin/core/access";
import { isSupportPath, parseDownload } from "@/lib/support/core/attachments";

const NO_STORE = { "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const deny = (status: number) => new NextResponse(status === 400 ? "Bad request" : "Not found", { status, headers: NO_STORE });

/**
 * Private support attachments (Worker, Advertiser and Admin use this one route). Every request: (1) session confirmed by the Auth server,
 * (2) ids must be UUIDs, (3) the database function (caller's own session) proves ownership or support.view AND that the attachment belongs
 * to the ticket, (4) the returned bucket/path must match the support-attachments shape, (5) only then a 60-second signed URL is issued.
 * A storage path is never accepted from the browser.
 */
export async function GET(req: NextRequest) {
  const { supabase } = await requireVerifiedUser("/");
  const p = parseDownload(req.nextUrl.searchParams.get("ticket"), req.nextUrl.searchParams.get("attachment"));
  if (!p) return deny(400);
  const { data, error } = await supabase.rpc("support_attachment_access", { p_ticket_id: p.ticket, p_attachment_id: p.attachment });
  const a = data as { bucket?: string; path?: string } | null;
  if (error || !a || !isSupportPath(a.bucket, a.path)) return deny(404);
  const signed = await createServiceClient().storage.from(a.bucket!).createSignedUrl(a.path!, SIGNED_URL_SECONDS);
  if (signed.error || !signed.data?.signedUrl) return deny(404);
  return NextResponse.redirect(signed.data.signedUrl, { status: 302, headers: NO_STORE });
}
