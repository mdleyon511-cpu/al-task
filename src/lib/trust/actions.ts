"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { fail, gate, ok, SIGN_IN, GENERIC, type ActionState } from "@/lib/common/core/flow";
import { sessionDeps, loadAdminPermissions } from "@/lib/phase06/server";
import { validateImage, IMAGE_ERROR_TEXT } from "@/lib/verification/core/image";
import { createServiceClient } from "@/lib/supabase/service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuid = (value: FormDataEntryValue | null): string | null => typeof value === "string" && UUID.test(value) ? value : null;
const str = (value: FormDataEntryValue | null): string => typeof value === "string" ? value.trim() : "";
const bool = (value: FormDataEntryValue | null): boolean => value === "true" || value === "on" || value === "yes";
const isPermission = (permissions: ReadonlySet<string>, permission: string) => permissions.has(permission);

function messageFor(error: { message?: string; code?: string } | null): string {
  const message = String(error?.message ?? "");
  const map: Record<string, string> = {
    appeal_already_open: "An appeal is already open for this item.",
    verification_not_appealable: "Only a rejected verification result can be appealed.",
    restriction_not_appealable: "This restriction is no longer eligible for an appeal.",
    appeal_details_invalid: "Add a subject and an explanation (20–3,000 characters).",
    appeal_rate_limited: "You have reached the appeal limit for this week. Please try again later.",
    appeal_not_open: "This appeal is already closed.",
    appeal_not_found: "This appeal could not be found.",
    evidence_limit_reached: "You can add up to three evidence images to each appeal.",
    duplicate_evidence: "This image has already been added to the appeal.",
    invalid_evidence_path: "The evidence image path is invalid. Please try again.",
    invalid_evidence_metadata: "The evidence image is not valid.",
    cannot_review_own_appeal: "You cannot review your own appeal.",
    reviewer_not_authorised: "Choose an active, authorised reviewer.",
    appeal_assigned_to_another_reviewer: "This appeal is assigned to another reviewer.",
    appeal_already_decided: "This appeal has already been decided.",
    appeal_decision_invalid: "Choose a decision and provide a clear public reason.",
    internal_note_invalid: "Internal notes must be 3–1,500 characters.",
    report_details_invalid: "Describe the concern in at least 20 characters.",
    report_target_not_found: "We could not find an account with that username.",
    cannot_report_self: "You cannot report your own account.",
    report_rate_limited: "You have reached the report limit for today.",
    report_already_open: "You already have an open report about this account.",
    report_decision_invalid: "Choose a valid outcome and add a resolution reason.",
    report_assigned_to_another_reviewer: "This report is assigned to another reviewer.",
    report_already_resolved: "This report has already been resolved.",
    restriction_details_invalid: "Enter a restriction reason and valid details.",
    restriction_duration_invalid: "Temporary restrictions must last from 1 to 90 days.",
    permanent_restriction_requires_emergency_basis: "A permanent restriction needs an authorised emergency or legal basis.",
    permanent_restriction_super_admin_only: "Only a Super Admin can apply a permanent restriction.",
    emergency_basis_required: "Add the documented emergency or legal basis.",
    super_admin_protected: "A Super Admin account cannot be restricted through this workflow.",
    account_already_restricted: "This account already has an active restriction.",
    cannot_restrict_self: "You cannot restrict your own account.",
    cannot_reactivate_self: "You cannot reactivate your own account.",
    restriction_already_lifted: "This restriction has already been lifted.",
    lift_reason_required: "Add a reason for lifting this restriction.",
    review_support_only_for_restricted_accounts: "Support review requests are available to restricted or suspended accounts.",
    support_review_ticket_not_found: "This account-review ticket could not be found.",
    review_request_details_invalid: "Add a subject and describe the issue in at least 20 characters.",
    invalid_panel_role: "Choose a Worker or Advertiser mode that belongs to your account.",
    rate_limited: "Too many requests. Please try again later.",
    not_authenticated: "Your session has expired. Please sign in again."
  };
  for (const [token, text] of Object.entries(map)) {
    if (new RegExp("(^|[^a-z0-9_])" + token + "($|[^a-z0-9_])").test(message)) return text;
  }
  if (error?.code === "42501") return "You do not have permission for this action.";
  return GENERIC;
}

export async function submitAccountAppealAction(
  _previous: ActionState<{ appealId: string }>,
  formData: FormData
): Promise<ActionState<{ appealId: string }>> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  if (!base.user.emailConfirmed) return fail("Please confirm your email address first.");
  const limited = await gate(base, "trust-appeal", { max: 5, windowMs: 7 * 24 * 60 * 60 * 1000 });
  if (limited) return limited;

  const type = str(formData.get("appealType"));
  const verificationId = type === "verification" ? uuid(formData.get("verificationRequestId")) : null;
  const restrictionId = type === "restriction" ? uuid(formData.get("restrictionId")) : null;
  const subject = str(formData.get("subject"));
  const message = str(formData.get("message"));
  if (type !== "verification" && type !== "restriction") return fail("Choose a valid appeal type.");
  if (type === "verification" && !verificationId) return fail("Choose a rejected verification result.");
  if (type === "restriction" && !restrictionId) return fail("Choose an active account restriction.");
  if (subject.length < 5 || subject.length > 120) return fail("The subject must be 5–120 characters.");
  if (message.length < 20 || message.length > 3000) return fail("Your explanation must be 20–3,000 characters.");

  try {
    const { data, error } = await supabase.rpc("trust_submit_appeal", {
      p_appeal_type: type,
      p_verification_request_id: verificationId,
      p_restriction_id: restrictionId,
      p_subject: subject,
      p_message: message
    });
    if (error) return fail(messageFor(error));
    const appealId = typeof data === "string" ? data : "";
    if (!UUID.test(appealId)) return fail(GENERIC);
    revalidatePath("/account/appeals");
    revalidatePath("/worker", "layout");
    revalidatePath("/advertiser", "layout");
    return ok("Your appeal has been submitted for human review.", { appealId });
  } catch {
    return fail(GENERIC);
  }
}

export async function addAppealEvidenceAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  if (!base.user.emailConfirmed) return fail("Please confirm your email address first.");
  const limited = await gate(base, "trust-appeal-evidence", { max: 10, windowMs: 60 * 60 * 1000 });
  if (limited) return limited;
  const appealId = uuid(formData.get("appealId"));
  const file = formData.get("evidence");
  if (!appealId) return fail("This appeal could not be found.");
  if (!(file instanceof File) || file.size === 0) return fail("Choose one evidence image.");
  if (file.size > 5 * 1024 * 1024) return fail(IMAGE_ERROR_TEXT.too_large);

  try {
    const checked = validateImage(new Uint8Array(await file.arrayBuffer()));
    if (!checked.ok) return fail(IMAGE_ERROR_TEXT[checked.error]);
    const image = checked.image;
    const objectPath = base.user.id + "/" + appealId + "/" + randomUUID() + "." + image.ext;
    const storage = createServiceClient().storage.from("account-appeals");
    const uploaded = await storage.upload(objectPath, image.bytes, {
      contentType: image.mime,
      upsert: false,
      cacheControl: "private, max-age=0"
    });
    if (uploaded.error) return fail("The evidence image could not be saved. Please try again.");

    const originalName = file.name.replace(/^.*[\\/]/, "").slice(0, 120) || "evidence";
    const result = await supabase.rpc("trust_add_appeal_evidence", {
      p_appeal_id: appealId,
      p_object_path: objectPath,
      p_original_name: originalName,
      p_mime_type: image.mime,
      p_size_bytes: image.size,
      p_sha256: image.sha256
    });
    if (result.error) {
      await storage.remove([objectPath]);
      return fail(messageFor(result.error));
    }
    revalidatePath("/account/appeals/" + appealId);
    revalidatePath("/admin/account-appeals/" + appealId);
    return ok("Additional evidence was added to your appeal.");
  } catch {
    return fail(GENERIC);
  }
}

export async function withdrawAccountAppealAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  const appealId = uuid(formData.get("appealId"));
  if (!appealId) return fail("This appeal could not be found.");
  const { error } = await supabase.rpc("trust_withdraw_appeal", { p_appeal_id: appealId });
  if (error) return fail(messageFor(error));
  revalidatePath("/account/appeals/" + appealId);
  revalidatePath("/account/appeals");
  return ok("Your appeal was withdrawn.");
}

export async function createRestrictedSupportReviewAction(
  _previous: ActionState<{ ticketId: string; ticketNumber: string }>,
  formData: FormData
): Promise<ActionState<{ ticketId: string; ticketNumber: string }>> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  if (!base.user.emailConfirmed) return fail("Please confirm your email address first.");
  const limited = await gate(base, "trust-support-review", { max: 3, windowMs: 24 * 60 * 60 * 1000 });
  if (limited) return limited;

  const panelRole = str(formData.get("panelRole"));
  const subject = str(formData.get("subject"));
  const description = str(formData.get("description"));
  if (panelRole !== "worker" && panelRole !== "advertiser") return fail("Choose Worker or Advertiser mode.");
  if (subject.length < 5 || subject.length > 120) return fail("The subject must be 5–120 characters.");
  if (description.length < 20 || description.length > 3000) return fail("Describe your request in 20–3,000 characters.");

  const { data: roles, error: rolesError } = await supabase.from("user_roles").select("role").eq("user_id", base.user.id);
  if (rolesError || !Array.isArray(roles) || !roles.some((row) => (row as { role?: string }).role === panelRole)) {
    return fail("Choose a mode that belongs to your account.");
  }
  try {
    const { data, error } = await supabase.rpc("trust_create_support_review_ticket", {
      p_ticket_id: randomUUID(),
      p_create_key: randomUUID(),
      p_panel_role: panelRole,
      p_subject: subject,
      p_description: description
    });
    if (error) return fail(messageFor(error));
    const payload = data && typeof data === "object" ? data as { ticket_id?: string; ticket_number?: number } : {};
    if (!payload.ticket_id || !UUID.test(payload.ticket_id)) return fail(GENERIC);
    revalidatePath("/account/appeals");
    return ok("Your account-review request was sent to Support.", {
      ticketId: payload.ticket_id,
      ticketNumber: String(payload.ticket_number ?? "")
    });
  } catch {
    return fail(GENERIC);
  }
}

export async function replyRestrictedSupportReviewAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  if (!base.user.emailConfirmed) return fail("Please confirm your email address first.");
  const ticketId = uuid(formData.get("ticketId"));
  const body = str(formData.get("body"));
  if (!ticketId) return fail("This Support request could not be found.");
  if (body.length < 1 || body.length > 5000) return fail("Your reply must be 1–5,000 characters.");
  const { error } = await supabase.rpc("trust_support_review_reply", {
    p_ticket_id: ticketId,
    p_idem_key: randomUUID(),
    p_body: body
  });
  if (error) return fail(messageFor(error));
  revalidatePath("/account/support-review/" + ticketId);
  return ok("Your reply was sent to Support.");
}

export async function submitAccountReportAction(
  _previous: ActionState<{ reportId: string }>,
  formData: FormData
): Promise<ActionState<{ reportId: string }>> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  if (!base.user.emailConfirmed) return fail("Please confirm your email address first.");
  const limited = await gate(base, "account-report", { max: 5, windowMs: 24 * 60 * 60 * 1000 });
  if (limited) return limited;

  const username = str(formData.get("username")).replace(/^@/, "");
  const category = str(formData.get("category"));
  const details = str(formData.get("details"));
  if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) return fail("Enter the exact AL Task username.");
  if (!["impersonation", "spam", "fraud", "harassment", "other"].includes(category)) return fail("Choose a report category.");
  if (details.length < 20 || details.length > 2000) return fail("Describe the concern in 20–2,000 characters.");

  const { data, error } = await supabase.rpc("trust_submit_account_report", {
    p_target_username: username,
    p_category: category,
    p_details: details
  });
  if (error) return fail(messageFor(error));
  const reportId = typeof data === "string" ? data : "";
  if (!UUID.test(reportId)) return fail(GENERIC);
  revalidatePath("/account/report");
  return ok("Your confidential report was submitted for human review.", { reportId });
}

export async function adminTrustAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  const kind = str(formData.get("kind"));
  const appealId = uuid(formData.get("appealId"));
  const reportId = uuid(formData.get("reportId"));
  const permissions = await loadAdminPermissions(supabase, base.user.id);
  const limited = await gate(base, "trust-admin-action", { max: 60, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;

  try {
    if (kind === "assign-appeal") {
      if (!appealId || !isPermission(permissions, "trust_appeals.review")) return fail("You do not have permission to assign appeals.");
      const reviewerId = uuid(formData.get("reviewerId"));
      if (!reviewerId) return fail("Choose an authorised reviewer.");
      const { error } = await supabase.rpc("trust_assign_appeal", { p_appeal_id: appealId, p_reviewer_id: reviewerId });
      if (error) return fail(messageFor(error));
      revalidatePath("/admin/account-appeals");
      revalidatePath("/admin/account-appeals/" + appealId);
      return ok("Reviewer assigned.");
    }
    if (kind === "note-appeal") {
      if (!appealId || !isPermission(permissions, "trust_appeals.review")) return fail("You do not have permission to add internal notes.");
      const body = str(formData.get("body"));
      const { error } = await supabase.rpc("trust_admin_add_appeal_note", { p_appeal_id: appealId, p_body: body });
      if (error) return fail(messageFor(error));
      revalidatePath("/admin/account-appeals/" + appealId);
      return ok("Internal note saved.");
    }
    if (kind === "decide-appeal") {
      if (!appealId || !isPermission(permissions, "trust_appeals.review")) return fail("You do not have permission to decide appeals.");
      const decision = str(formData.get("decision"));
      const publicReason = str(formData.get("publicReason"));
      const internalNote = str(formData.get("internalNote"));
      if (decision !== "approve" && decision !== "reject") return fail("Choose approve or reject.");
      if (publicReason.length < 10 || publicReason.length > 500) return fail("The decision reason must be 10–500 characters.");
      if (internalNote.length > 1500) return fail("The internal note is too long.");
      const { error } = await supabase.rpc("trust_decide_appeal", {
        p_appeal_id: appealId,
        p_decision: decision,
        p_public_reason: publicReason,
        p_internal_note: internalNote || null
      });
      if (error) return fail(messageFor(error));
      revalidatePath("/admin/account-appeals");
      revalidatePath("/admin/account-appeals/" + appealId);
      revalidatePath("/account/appeals");
      revalidatePath("/worker", "layout");
      revalidatePath("/advertiser", "layout");
      return ok("The appeal decision was saved and audited.");
    }
    if (kind === "assign-report") {
      if (!reportId || !isPermission(permissions, "trust_reports.review")) return fail("You do not have permission to assign reports.");
      const reviewerId = uuid(formData.get("reviewerId"));
      if (!reviewerId) return fail("Choose an authorised reviewer.");
      const { error } = await supabase.rpc("trust_assign_report", { p_report_id: reportId, p_reviewer_id: reviewerId });
      if (error) return fail(messageFor(error));
      revalidatePath("/admin/account-appeals/reports");
      revalidatePath("/admin/account-appeals/reports/" + reportId);
      return ok("Reviewer assigned.");
    }
    if (kind === "note-report") {
      if (!reportId || !isPermission(permissions, "trust_reports.review")) return fail("You do not have permission to add report notes.");
      const body = str(formData.get("body"));
      const { error } = await supabase.rpc("trust_admin_add_report_note", { p_report_id: reportId, p_body: body });
      if (error) return fail(messageFor(error));
      revalidatePath("/admin/account-appeals/reports/" + reportId);
      return ok("Internal note saved.");
    }
    if (kind === "resolve-report") {
      if (!reportId || !isPermission(permissions, "trust_reports.review")) return fail("You do not have permission to resolve reports.");
      const decision = str(formData.get("decision"));
      const resolution = str(formData.get("resolution"));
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
      revalidatePath("/admin/account-appeals/reports");
      revalidatePath("/admin/account-appeals/reports/" + reportId);
      revalidatePath("/account/report");
      return ok("The report outcome was saved. The target account status was not changed.");
    }
    if (kind === "restrict-account") {
      if (!isPermission(permissions, "trust_accounts.restrict")) return fail("You do not have permission to restrict accounts.");
      const username = str(formData.get("username")).replace(/^@/, "");
      const level = str(formData.get("level"));
      const publicReason = str(formData.get("publicReason"));
      const internalReason = str(formData.get("internalReason"));
      const permanent = bool(formData.get("permanent"));
      const emergency = bool(formData.get("emergency"));
      const emergencyBasis = str(formData.get("emergencyBasis"));
      const durationText = str(formData.get("durationDays"));
      const duration = permanent ? null : Number(durationText);
      if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) return fail("Enter a valid AL Task username.");
      if (level !== "restricted" && level !== "suspended") return fail("Choose a valid restriction level.");
      if (publicReason.length < 10 || publicReason.length > 500) return fail("The public reason must be 10–500 characters.");
      if (internalReason.length > 1000) return fail("The internal reason must be 1,000 characters or fewer.");
      if (!permanent && (!Number.isInteger(duration) || duration! < 1 || duration! > 90)) return fail("Choose a duration between 1 and 90 days.");
      if (permanent && (!emergency || emergencyBasis.length < 20 || emergencyBasis.length > 500)) return fail("Permanent restriction needs a documented emergency or legal basis.");
      if (!emergency && emergencyBasis) return fail("Remove the emergency basis or confirm the emergency exception.");
      const { data: profile, error: lookupError } = await supabase.from("profiles").select("id,account_status").eq("username", username).maybeSingle();
      if (lookupError || !profile || typeof profile !== "object" || !("id" in profile)) return fail("We could not find that AL Task account.");
      const { error } = await supabase.rpc("trust_restrict_account", {
        p_user_id: String(profile.id),
        p_level: level,
        p_public_reason: publicReason,
        p_internal_reason: internalReason,
        p_duration_days: duration,
        p_is_permanent: permanent,
        p_is_emergency: emergency,
        p_emergency_basis: emergency ? emergencyBasis : null
      });
      if (error) return fail(messageFor(error));
      revalidatePath("/admin/account-appeals/restrictions");
      revalidatePath("/account/appeals");
      revalidatePath("/worker", "layout");
      revalidatePath("/advertiser", "layout");
      return ok("The account restriction was recorded and audited.");
    }
    if (kind === "lift-restriction") {
      if (!isPermission(permissions, "trust_accounts.restrict")) return fail("You do not have permission to lift restrictions.");
      const restrictionId = uuid(formData.get("restrictionId"));
      const reason = str(formData.get("reason"));
      if (!restrictionId) return fail("Choose a valid restriction.");
      const { error } = await supabase.rpc("trust_lift_restriction", { p_restriction_id: restrictionId, p_reason: reason });
      if (error) return fail(messageFor(error));
      revalidatePath("/admin/account-appeals/restrictions");
      revalidatePath("/account/appeals");
      revalidatePath("/worker", "layout");
      revalidatePath("/advertiser", "layout");
      return ok("The restriction was lifted. Other active restrictions remain in force.");
    }
    return fail("Unknown review action.");
  } catch {
    return fail(GENERIC);
  }
}
