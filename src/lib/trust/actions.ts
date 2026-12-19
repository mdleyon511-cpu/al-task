"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { fail, gate, ok, SIGN_IN, GENERIC, type ActionState } from "@/lib/common/core/flow";
import { sessionDeps, loadAdminPermissions } from "@/lib/phase06/server";
import { validateImage, IMAGE_ERROR_TEXT } from "@/lib/verification/core/image";
import { createServiceClient } from "@/lib/supabase/service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function messageFor(error: { message?: string; code?: string } | null): string {
  const message = String(error?.message ?? "");
  const map: Record<string, string> = {
    appeal_already_open: "There is already an open appeal for this item.",
    appeal_source_not_eligible: "This verification result is not eligible for an appeal.",
    account_not_restricted: "Your account is not currently restricted.",
    appeal_reason_invalid: "Please explain your appeal in at least 20 characters.",
    appeal_rate_limited: "You have reached the appeal limit. Please try again later.",
    appeal_closed: "This appeal is closed and can no longer be changed.",
    appeal_not_found: "This appeal could not be found.",
    evidence_limit_reached: "You can add up to five evidence images to each appeal.",
    appeal_verification_evidence_required: "Record fresh verification evidence before approving this appeal.",
    reviewer_not_authorised: "Choose an authorised trust reviewer.",
    appeal_assigned_to_another_reviewer: "This appeal is assigned to another reviewer.",
    public_message_required: "Add a clear message for the user.",
    decision_reason_required: "A decision reason is required.",
    emergency_restriction_required: "Suspension is allowed only for a documented emergency or legal exception.",
    not_authorised: "You do not have permission for this action."
  };
  for (const [token, text] of Object.entries(map)) {
    if (new RegExp("(^|[^a-z0-9_])" + token + "($|[^a-z0-9_])").test(message)) return text;
  }
  if (error?.code === "42501") return map.not_authorised;
  return GENERIC;
}

function readUuid(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

export async function submitAccountAppealAction(
  _previous: ActionState<{ appealId: string }>,
  formData: FormData
): Promise<ActionState<{ appealId: string }>> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  if (!base.user.emailConfirmed) return fail("Please confirm your email address first.");
  const limited = gate(base, "trust-appeal", { max: 3, windowMs: 24 * 60 * 60 * 1000 });
  if (limited) return limited;

  const type = formData.get("appealType");
  const reason = formData.get("reason");
  if (type !== "network_verification" && type !== "account_restriction") return fail("Choose a valid appeal type.");
  if (typeof reason !== "string" || reason.trim().length < 20 || reason.trim().length > 4000) {
    return fail("Please explain what happened in at least 20 characters.");
  }
  const requestId = type === "network_verification" ? readUuid(formData.get("verificationRequestId")) : null;
  if (type === "network_verification" && !requestId) return fail("This verification request is not valid.");

  const { data, error } = await supabase.rpc("my_account_appeal_submit", {
    p_appeal_type: type,
    p_verification_request_id: requestId,
    p_reason: reason.trim()
  });
  if (error) return fail(messageFor(error));
  const appealId = typeof data === "string" ? data : "";
  if (!UUID.test(appealId)) return fail(GENERIC);
  revalidatePath("/account/appeals");
  revalidatePath("/worker", "layout");
  revalidatePath("/advertiser", "layout");
  return ok("Your appeal has been submitted for human review.", { appealId });
}

export async function addAppealEvidenceAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  if (!base.user.emailConfirmed) return fail("Please confirm your email address first.");
  const appealId = readUuid(formData.get("appealId"));
  const file = formData.get("evidence");
  if (!appealId) return fail("This appeal could not be found.");
  if (!(file instanceof File) || file.size === 0) return fail("Choose one evidence image.");
  if (file.size > 5 * 1024 * 1024) return fail(IMAGE_ERROR_TEXT.too_large);

  const checked = validateImage(new Uint8Array(await file.arrayBuffer()));
  if (!checked.ok) return fail(IMAGE_ERROR_TEXT[checked.error]);
  const image = checked.image;
  const storagePath = base.user.id + "/" + appealId + "/" + randomUUID() + "." + image.ext;
  const storage = createServiceClient().storage.from("account-appeal-evidence");
  const uploaded = await storage.upload(storagePath, image.bytes, {
    contentType: image.mime,
    upsert: false,
    cacheControl: "private, max-age=0"
  });
  if (uploaded.error) return fail("The evidence image could not be saved. Please try again.");

  const result = await supabase.rpc("my_account_appeal_evidence_add", {
    p_appeal_id: appealId,
    p_storage_path: storagePath,
    p_original_name: file.name.slice(0, 120),
    p_mime_type: image.mime,
    p_size_bytes: image.size,
    p_sha256: image.sha256
  });
  if (result.error) {
    await storage.remove([storagePath]);
    return fail(messageFor(result.error));
  }
  revalidatePath("/account/appeals/" + appealId);
  return ok("Additional evidence was added to your appeal.");
}

export async function withdrawAccountAppealAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  const appealId = readUuid(formData.get("appealId"));
  if (!appealId) return fail("This appeal could not be found.");
  const { error } = await supabase.rpc("my_account_appeal_withdraw", { p_appeal_id: appealId });
  if (error) return fail(messageFor(error));
  revalidatePath("/account/appeals/" + appealId);
  revalidatePath("/account/appeals");
  return ok("Your appeal was withdrawn.");
}

export async function adminTrustAction(
  _previous: ActionState,
  formData: FormData
): Promise<ActionState> {
  const { supabase, base } = await sessionDeps();
  if (!base.user) return fail(SIGN_IN);
  const appealId = readUuid(formData.get("appealId"));
  const kind = formData.get("kind");
  if (!appealId) return fail("This appeal could not be found.");

  const permissions = await loadAdminPermissions(supabase, base.user.id);
  const actionMap: Record<string, { permission: string; fn: string }> = {
    assign: { permission: "trust.assign", fn: "admin_account_appeal_assign" },
    note: { permission: "trust.review", fn: "admin_account_appeal_note_add" },
    status: { permission: "trust.review", fn: "admin_account_appeal_set_status" },
    verification_evidence: { permission: "verification.review", fn: "admin_account_appeal_record_verification_evidence" },
    decide: { permission: "trust.review", fn: "admin_account_appeal_decide" }
  };
  const config = typeof kind === "string" ? actionMap[kind] : undefined;
  if (!config || !permissions.has(config.permission)) return fail("You do not have permission for this review action.");

  const args: Record<string, unknown> = { p_appeal_id: appealId };
  if (kind === "assign") {
    const reviewerId = readUuid(formData.get("reviewerId"));
    if (!reviewerId) return fail("Choose an authorised reviewer.");
    args.p_reviewer_id = reviewerId;
  } else if (kind === "note") {
    const note = formData.get("note");
    if (typeof note !== "string" || note.trim().length < 3 || note.trim().length > 2000) return fail("Internal notes must be 3–2,000 characters.");
    args.p_note = note.trim();
  } else if (kind === "status") {
    const status = formData.get("status");
    const publicMessage = formData.get("publicMessage");
    if (status !== "in_review" && status !== "waiting_for_user") return fail("Choose a valid appeal status.");
    args.p_status = status;
    args.p_public_message = typeof publicMessage === "string" ? publicMessage.trim() : "";
  } else if (kind === "verification_evidence") {
    const observed = formData.get("observedIdentifier");
    const posts = Number(formData.get("publicPostCount"));
    if (typeof observed !== "string" || observed.trim().length < 1 || observed.trim().length > 200) return fail("Enter the identifier you actually reviewed.");
    if (!Number.isInteger(posts) || posts < 0 || posts > 10000000) return fail("Enter a valid public post count.");
    args.p_profile_photo_present = formData.get("photoPresent") === "yes";
    args.p_profile_is_public = formData.get("profilePublic") === "yes";
    args.p_public_post_count = posts;
    args.p_observed_identifier = observed.trim();
  } else if (kind === "decide") {
    const decision = formData.get("decision");
    const reason = formData.get("decisionReason");
    if (decision !== "approved" && decision !== "rejected") return fail("Choose approve or reject.");
    if (typeof reason !== "string" || reason.trim().length < 8 || reason.trim().length > 1200) return fail("Enter a clear decision reason.");
    args.p_decision = decision;
    args.p_decision_reason = reason.trim();
  }

  const { error } = await supabase.rpc(config.fn, args);
  if (error) return fail(messageFor(error));
  revalidatePath("/admin/account-appeals");
  revalidatePath("/admin/account-appeals/" + appealId);
  revalidatePath("/account/appeals");
  revalidatePath("/worker", "layout");
  revalidatePath("/advertiser", "layout");
  return ok(kind === "decide" ? "The appeal decision was saved and audited." : "The review update was saved.");
}
