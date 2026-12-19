"use server";

import { revalidatePath } from "next/cache";
import { fail, gate, ok, SIGN_IN, GENERIC, type ActionState } from "@/lib/common/core/flow";
import { sessionDeps, loadAdminPermissions } from "@/lib/phase06/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function uuid(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}
function messageFor(error: { message?: string; code?: string } | null): string {
  const message = String(error?.message ?? "");
  const map: Record<string,string> = {
    report_username_invalid: "Enter a valid AL Task username.",
    reported_user_not_found: "We could not find an account with that username.",
    cannot_report_self: "You cannot report your own account.",
    report_category_invalid: "Choose a report category.",
    report_details_invalid: "Please describe the concern in at least 20 characters.",
    report_rate_limited: "You have reached the daily report limit. Please try again later.",
    report_already_submitted: "You have already submitted a report about this account.",
    report_resolution_required: "Add a reason for this review outcome.",
    report_assigned_to_another_reviewer: "This report is assigned to another reviewer.",
    report_closed: "This report has already been closed.",
    not_authorised: "You do not have permission for this action."
  };
  for (const [token, text] of Object.entries(map)) {
    if (new RegExp("(^|[^a-z0-9_])" + token + "($|[^a-z0-9_])").test(message)) return text;
  }
  if (error?.code === "42501") return map.not_authorised;
  return GENERIC;
}

export async function submitAccountReportAction(
  _previous: ActionState<{ reportId: string }>,
  formData: FormData
): Promise<ActionState<{ reportId: string }>> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  if (!base.user.emailConfirmed) return fail("Please confirm your email address first.");
  const limited = gate(base, "account-report", { max: 5, windowMs: 24 * 60 * 60 * 1000 });
  if (limited) return limited;

  const username = formData.get("username");
  const category = formData.get("category");
  const details = formData.get("details");
  if (typeof username !== "string" || username.trim().replace(/^@/, "").length < 3 || username.trim().length > 31) {
    return fail("Enter the exact AL Task username.");
  }
  if (typeof category !== "string" || !["impersonation", "spam", "harassment", "scam", "other"].includes(category)) {
    return fail("Choose a report category.");
  }
  if (typeof details !== "string" || details.trim().length < 20 || details.trim().length > 2000) {
    return fail("Please describe the concern in at least 20 characters.");
  }

  const { data, error } = await supabase.rpc("my_account_report_submit", {
    p_reported_username: username.trim().replace(/^@/, ""),
    p_category: category,
    p_details: details.trim()
  });
  if (error) return fail(messageFor(error));
  const reportId = typeof data === "string" ? data : "";
  if (!UUID.test(reportId)) return fail(GENERIC);
  revalidatePath("/account/report");
  return ok("Your confidential report was submitted for human review.", { reportId });
}

export async function adminAccountReportAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  const reportId = uuid(formData.get("reportId"));
  const kind = formData.get("kind");
  if (!reportId) return fail("This report could not be found.");
  const permissions = await loadAdminPermissions(supabase, base.user.id);
  const limited = gate(base, "account-report-admin", { max: 60, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;

  if (kind === "assign") {
    if (!permissions.has("trust.assign")) return fail("You do not have permission to assign reports.");
    const reviewerId = uuid(formData.get("reviewerId"));
    if (!reviewerId) return fail("Choose an authorised reviewer.");
    const { error } = await supabase.rpc("admin_account_report_assign", {
      p_report_id: reportId,
      p_reviewer_id: reviewerId
    });
    if (error) return fail(messageFor(error));
  } else if (kind === "review") {
    if (!permissions.has("trust.review")) return fail("You do not have permission to review reports.");
    const status = formData.get("status");
    const note = formData.get("resolutionNote");
    if (status !== "in_review" && status !== "actioned" && status !== "dismissed") return fail("Choose a valid review outcome.");
    if (typeof note !== "string" || (status !== "in_review" && note.trim().length < 8) || note.trim().length > 1200) {
      return fail("Add a clear resolution note (at least 8 characters for a final outcome).");
    }
    const { error } = await supabase.rpc("admin_account_report_review", {
      p_report_id: reportId,
      p_status: status,
      p_resolution_note: note.trim()
    });
    if (error) return fail(messageFor(error));
  } else {
    return fail("Unknown report action.");
  }
  revalidatePath("/admin/account-appeals/reports");
  revalidatePath("/admin/account-appeals/reports/" + reportId);
  revalidatePath("/account/report");
  return ok("The account report review was saved.");
}
