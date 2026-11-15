import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { requireVerifiedUser } from "@/lib/auth/session";
import { loadModes, type DbClient } from "./core/data";
import { decideAccess, type Mode } from "./core/modes";

/**
 * The single gate for every dashboard page and layout.
 *  1. Phase 03 requireVerifiedUser(): Auth-server confirmed, e-mail verified, otherwise redirect.
 *  2. The user's modes are read from public.user_roles with the USER's session (RLS: own rows).
 *  3. A user without the requested mode is redirected; nothing from the request is trusted.
 * Wrapped in React cache(), so the layout and the page share one lookup per request.
 * Admin access is never derived here.
 */
export const requireMode = cache(async (mode: Mode, next: string) => {
  const { supabase, user } = await requireVerifiedUser(next);
  // The Supabase client's builder types are structurally larger than the loaders' minimal interface.
  const db = supabase as unknown as DbClient;
  const modes = await loadModes(db, user.id);
  if (modes.status === "error") throw new Error("Could not verify access to this panel.");
  const decision = decideAccess(mode, modes.data);
  if (decision.kind === "redirect") redirect(decision.to);
  return { db, userId: user.id, email: user.email ?? "", modes: modes.data };
});
