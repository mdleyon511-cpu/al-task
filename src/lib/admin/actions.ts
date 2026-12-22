"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/common/core/flow";
import { fail, GENERIC } from "@/lib/common/core/flow";
import { adminClientFrom, loadAdminPermissions, sessionDeps } from "@/lib/phase06/server";
import { actionById, runAdminAction } from "@/lib/admin/core/actions";

/**
 * The ONLY entry point for Admin mutations. The browser sends an action id, a row key and field values; everything else
 * (who the Admin is, what they may do) is resolved here on the server from the database, on every call.
 */
export async function adminAction(_prev: ActionState<unknown>, fd: FormData): Promise<ActionState<unknown>> {
  try {
    const { supabase, base } = await sessionDeps();
    if (!base.user) return fail("Your session has expired. Please sign in again.");
    const id = fd.get("actionId");
    const def = typeof id === "string" ? actionById(id) : undefined;
    // Confirmation is an explicit server-validated acknowledgement, not only a browser checkbox.
    if (def?.confirm && fd.get("confirm_action") !== "confirmed") {
      return fail("Please confirm this sensitive action before continuing.");
    }
    const values: Record<string, unknown> = {};
    // Allow-list: only the fields this action declares are read.
    for (const f of def?.fields ?? []) { const v = fd.get(f.name); if (typeof v === "string") values[f.name] = v; }
    const permissions = await loadAdminPermissions(supabase, base.user.id);
    const r = await runAdminAction(
      { ...base, client: adminClientFrom(supabase), permissions },
      { actionId: id, rowId: fd.get("rowId"), requestId: fd.get("requestId"), values },
    );
    if (r.status === "success") revalidatePath("/admin", "layout");
    return r;
  } catch { return fail(GENERIC); }
}
