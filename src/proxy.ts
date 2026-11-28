// Next.js 16 Proxy (replaces middleware.ts). Session refresh + first-line
// navigation checks only. Real authorisation stays next to the data
// (requireUser() in pages, user checks in Server Actions, RLS in the database).
import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/auth/supabase-proxy";

const PROTECTED = ["/account", "/profile", "/worker", "/advertiser", "/admin"];
const AUTH_ONLY = ["/login", "/signup", "/forgot-password"];

const matches = (path: string, bases: string[]) =>
  bases.some((b) => path === b || path.startsWith(b + "/"));

export async function proxy(request: NextRequest) {
  const { response, claims } = await updateSession(request);
  const { pathname, search } = request.nextUrl;

  const redirect = (to: string) => {
    const url = request.nextUrl.clone();
    const [path, query] = to.split("?");
    url.pathname = path;
    url.search = query ? `?${query}` : "";
    const res = NextResponse.redirect(url);
    // Keep any refreshed session cookies on the redirect response.
    for (const c of response.cookies.getAll()) res.cookies.set(c);
    return res;
  };

  if (!claims && matches(pathname, PROTECTED)) {
    return redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
  }
  if (claims && matches(pathname, AUTH_ONLY)) {
    return redirect("/account");
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
