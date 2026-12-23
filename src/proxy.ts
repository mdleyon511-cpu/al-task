// Next.js 16 Proxy: session refresh, first-line navigation checks, and public maintenance gating.
// Authorisation for data/actions remains server-side and in Postgres RLS/RPCs.
import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/auth/supabase-proxy";

const PROTECTED = ["/account", "/profile", "/worker", "/advertiser", "/admin"];
const AUTH_ONLY = ["/login", "/signup", "/forgot-password", "/confirm-signup", "/recover-password"];
const MAINTENANCE_BYPASS = [
  "/admin", "/login", "/signup", "/forgot-password", "/reset-password",
  "/resend-confirmation", "/confirm-signup", "/recover-password", "/auth", "/maintenance", "/api/cron", "/api/captcha",
];

const matches = (path: string, bases: string[]) =>
  bases.some((b) => path === b || path.startsWith(b + "/"));

export async function proxy(request: NextRequest) {
  const { response, claims, supabase } = await updateSession(request);
  const { pathname, search } = request.nextUrl;

  const redirect = (to: string) => {
    const url = request.nextUrl.clone();
    const [path, query] = to.split("?");
    url.pathname = path;
    url.search = query ? `?${query}` : "";
    const res = NextResponse.redirect(url);
    for (const c of response.cookies.getAll()) res.cookies.set(c);
    return res;
  };

  if (!claims && matches(pathname, PROTECTED)) {
    return redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
  }
  if (claims && matches(pathname, AUTH_ONLY)) {
    return redirect("/account");
  }

  if (!matches(pathname, MAINTENANCE_BYPASS)) {
    try {
      const { data, error } = await supabase
        .from("site_settings")
        .select("value")
        .eq("key", "site.maintenance")
        .eq("is_public", true)
        .maybeSingle();
      const value = data?.value && typeof data.value === "object"
        ? data.value as Record<string, unknown>
        : null;

      if (!error && value?.enabled === true) {
        const message = typeof value.message === "string"
          ? value.message
          : "The service is temporarily unavailable.";
        if (pathname.startsWith("/api/")) {
          return NextResponse.json(
            { error: "maintenance_mode", message },
            { status: 503, headers: { "Retry-After": "300", "Cache-Control": "no-store" } },
          );
        }
        return redirect("/maintenance");
      }
    } catch {
      // Fail open if the settings API is temporarily unavailable; RLS remains the authority.
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
