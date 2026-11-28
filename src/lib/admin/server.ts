import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { requireVerifiedUser } from "@/lib/auth/session";
import { loadAdminPermissions } from "@/lib/phase06/server";
import { decideAdminAccess } from "./core/access";
import { sectionBySlug } from "./core/sections";

/**
 * The single gate for every /admin page, layout and route handler.
 *  1. requireVerifiedUser(): Auth-server confirmed + e-mail verified (otherwise /login).
 *  2. Permission codes are read FROM THE DATABASE with the user's own session on every request.
 *  3. No admin role -> 404 (the existence of /admin is not revealed). Admin without the section's permission -> /admin.
 * Layouts are not re-run on client navigation, so each page calls this itself (cache() shares one lookup per request).
 */
export const requireAdmin = cache(async (slug: string | null, next: string) => {
  const { supabase, user } = await requireVerifiedUser(next);
  const permissions = await loadAdminPermissions(supabase, user.id);
  const section = slug ? sectionBySlug(slug) : undefined;
  if (slug === null) {
    if (permissions.size === 0) notFound();
  } else {
    const d = decideAdminAccess(permissions, section);
    if (d.kind === "notfound") notFound();
    if (d.kind === "redirect") redirect(d.to);
  }
  return { supabase, userId: user.id, email: user.email ?? "", permissions, section };
});
