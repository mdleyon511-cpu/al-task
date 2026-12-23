"use server";

import { revalidatePath } from "next/cache";
import { fail, gate, ok, SIGN_IN, GENERIC, type ActionState } from "@/lib/common/core/flow";
import { sessionDeps, loadAdminPermissions } from "@/lib/phase06/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuid = (value: FormDataEntryValue | null): string | null => typeof value === "string" && UUID.test(value) ? value : null;
const str = (value: FormDataEntryValue | null): string => typeof value === "string" ? value.trim() : "";

function messageFor(error: { message?: string; code?: string } | null): string {
  const message = String(error?.message ?? "");
  const map: Record<string, string> = {
    report_details_invalid: "Describe the concern in at least 20 characters.",
    report_target_not_found: "We could not find an account with that username.",
    cannot_report_self: "You cannot report your own account.",
    report_rate_limited: "You have reached the report limit for today.",
    report_already_open: "You already have an open report about this account.",
    report_decision_invalid: "Choose a valid outcome and add a clear resolution reason.",
    report_assigned_to_another_reviewer: "This report is assigned to another reviewer.",
    report_already_resolved: "This report has already been resolved.",
    cannot_review_related_report: "A reviewer cannot decide a report involving their own account.",
    internal_note_too_long: "The internal note is too long.",
    not_authenticated: "Your session has expired. Please sign in again."
  };
  for (const [token, text] of Object.entries(map)) {
    if (new RegExp("(^|[^a-z0-9_])" + token + "($|[^a-z0-9_])").test(message)) return text;
  }
  if (error?.code === "42501") return "You do not have permission for this action.";
  return GENERIC;
}

export async function adminAccountReportAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  const reportId = uuid(formData.get("reportId"));
  const kind = str(formData.get("kind"));
  if (!reportId) return fail("This report could not be found.");
  const permissions = await loadAdminPermissions(supabase, base.user.id);
  const limited = await gate(base, "account-report-admin", { max: 60, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;

  try {
    if (kind === "assign") {
      if (!permissions.has("trust_reports.review")) return fail("You do not have permission to assign reports.");
      const reviewerId = uuid(formData.get("reviewerId"));
      if (!reviewerId) return fail("Choose an authorised reviewer.");
      const { error } = await supabase.rpc("trust_assign_report", { p_report_id: reportId, p_reviewer_id: reviewerId });
      if (error) return fail(messageFor(error));
    } else if (kind === "review") {
      if (!permissions.has("trust_reports.review")) return fail("You do not have permission to resolve reports.");
      const decision = str(formData.get("decision"));
      const resolution = str(formData.get("resolutionNote"));
      const internalNote = str(formData.get("internalNote"));
      if (decision !== "dismissed" && decision !== "action_taken") return fail("Choose a valid report outcome.");
      if (resolution.length < 10 || resolution.length > 500) return fail("The resolution reason must be 10–500 characters.");
      if (internalNote.length > 1500) return fail("The internal note is too long.");
      const { error } = await supabase.rpc("trust_resolve_report", {
        p_report_id: reportId,
        p_decision: decision,
        p_resolution_note: resolution,
        p_internal_note: internalNote || null
      });
      if (error) return fail(messageFor(error));
    } else {
      return fail("Unknown report action.");
    }
  } catch {
    return fail(GENERIC);
  }
  revalidatePath("/admin/account-appeals/reports");
  revalidatePath("/admin/account-appeals/reports/" + reportId);
  revalidatePath("/account/report");
  return ok("The report review was saved. Report volume never changes account status automatically.");
}
