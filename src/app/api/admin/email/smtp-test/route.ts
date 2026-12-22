import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";
import { loadAdminPermissions } from "@/lib/phase06/server";
import { getSmtpPublicStatus, sendSmtpTestEmail } from "@/lib/email/smtp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function response(message: string, status: number, headers?: HeadersInit) {
  return NextResponse.json(
    { message },
    { status, headers: { "Cache-Control": "no-store, max-age=0", ...headers } },
  );
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("x-al-task-action") !== "smtp-test") {
    return response("This request could not be verified. Refresh the page and try again.", 403);
  }
  try {
    if (new URL(origin).origin !== new URL(request.url).origin) {
      return response("This request could not be verified. Refresh the page and try again.", 403);
    }
  } catch {
    return response("This request could not be verified. Refresh the page and try again.", 403);
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    const user = data.user;
    if (error || !user || !user.email_confirmed_at || !user.email) {
      return response("Sign in with a verified account before running the SMTP test.", 401);
    }
    const permissions = await loadAdminPermissions(supabase, user.id);
    if (!permissions.has("email.smtp_manage")) {
      return response("You do not have permission to run this SMTP test.", 403);
    }
    if (!getSmtpPublicStatus().configured) {
      return response("SMTP settings are incomplete. Review the server environment values first.", 503);
    }
    const { data: claimed, error: claimError } = await supabase.rpc("admin_claim_smtp_test");
    if (claimError) {
      return response("The test could not be started. Confirm the email infrastructure migration is applied.", 503);
    }
    if (claimed !== true) {
      return response("A test was run recently. Please wait five minutes before trying again.", 429, { "Retry-After": "300" });
    }
    await sendSmtpTestEmail(user.email);
    return response("The SMTP server accepted the test email. Check your inbox and spam folder.", 200);
  } catch {
    return response("The SMTP connection or test send failed. Check the provider settings and try again after the cooldown.", 502);
  }
}
