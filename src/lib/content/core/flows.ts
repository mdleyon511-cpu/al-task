// Guides & Rules flows. Pure module, injected deps (same pattern as the notification and support flows).
// Identity comes only from the verified session (deps.user); the form never supplies a user id, role or permission.
// Admin permission is enforced by the database functions; the flows shape input, validate early and map errors to fixed sentences.
import { fail, gate, isUuid, mapError, ok, GENERIC, type ActionState, type BaseDeps } from "../../common/core/flow.ts";
import {
  isAudience, isKind, parseUtcDateTime, validateCategoryDescription, validateCategoryName, validateChangeNote, validateChangeReason, validateChangeSummary, validateGuideContent, validateGuideSummary,
  validateGuideTitle, validateRuleContent, validateRuleTitle, validateSlug, validateSortOrder,
} from "./model.ts";

export const CONTENT_ERRORS: Readonly<Record<string, string>> = {
  guide_not_found: "This guide was not found.",
  guide_archived: "An archived guide cannot be changed. Restore it first.",
  guide_not_archived: "Only an archived guide can be restored.",
  guide_changed: "The guide was changed by someone else. Reload and try again.",
  guide_version_immutable: "A published version can never be changed.",
  version_not_found: "This version was not found.",
  no_draft: "There is no draft to publish.",
  draft_exists: "A draft already exists. Publish or discard it first.",
  cannot_discard_first_draft: "The first draft of a guide cannot be discarded. Archive the guide instead.",
  category_not_published: "Publish the category first, or choose another category.",
  category_not_found: "This category was not found.",
  category_taken: "A category with this slug already exists.",
  slug_taken: "This slug is already used.",
  invalid_slug: "Use lowercase letters, digits and single hyphens only.",
  invalid_title: "Check the title length.",
  invalid_summary: "Check the summary length.",
  invalid_content: "Check the content length.",
  invalid_change_note: "The change note is too long.",
  invalid_change_summary: "Describe what changed (3–500 characters).",
  invalid_change_reason: "Enter a change reason of 8–500 characters using plain text.",
  invalid_category: "Choose a valid category.",
  invalid_audience: "Choose a valid audience.",
  invalid_kind: "Choose a valid type.",
  invalid_name: "Enter a name of 2–80 characters.",
  invalid_description: "The description is too long or not allowed.",
  invalid_sort_order: "Enter a whole number for the order.",
  invalid_filter: "That filter is not available.",
  unsafe_content: "The text contains HTML or a link type that is not allowed. Use plain text and Markdown only.",
  rule_not_found: "This rule was not found.",
  rule_version_not_found: "This rule version was not found.",
  rule_version_not_publishable: "This rule version cannot be published or discarded in its current state.",
  rule_version_immutable: "A published rule version can never be changed.",
  rule_version_superseded: "This version has been replaced by a newer one. Read and acknowledge the current version instead.",
  rule_changed: "The draft was changed by someone else. Reload and try again.",
  rule_inactive: "This rule set is not active.",
  effective_in_past: "The effective date cannot be in the past.",
  effective_too_far: "The effective date must be within one year.",
  effective_before_previous: "The effective date cannot be earlier than the previous published version.",
  no_changes: "Nothing changed compared with the previous published version.",
  account_not_active: "Your AL Task account cannot do this right now.",
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const flag = (v: unknown) => v === "on" || v === "true" || v === "1";
const optId = (v: unknown) => (v === undefined || v === null || v === "" ? null : v);
const optRev = (v: unknown) => { if (v === undefined || v === null || v === "") return null; const n = Number.parseInt(String(v), 10); return Number.isInteger(n) && n >= 0 ? n : null; };
const FIX = "Please fix the highlighted fields.";

// ---------------------------------------------------------------- user: acknowledgement
/** The user acknowledges ONE exact version id. The database refuses unpublished, unknown and superseded versions and never duplicates a row. */
export async function acknowledgeRuleFlow(d: BaseDeps, raw: { versionId?: unknown }): Promise<ActionState<{ acknowledgedAt: string | null; already: boolean }>> {
  const b = await gate(d, "rule-ack", { max: 30, windowMs: 60_000 }); if (b) return b;
  if (!isUuid(raw.versionId)) return fail("This rule version was not found.");
  try {
    const r = await d.client.rpc("my_acknowledge_rule", { p_version_id: raw.versionId });
    if (r.error) return fail(mapError(r.error, CONTENT_ERRORS));
    const j = obj(r.data);
    const already = j.alreadyAcknowledged === true;
    return ok(already ? "You had already acknowledged this version." : "Thank you. Your acknowledgement was recorded.", { acknowledgedAt: typeof j.acknowledgedAt === "string" ? j.acknowledgedAt : null, already });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

// ---------------------------------------------------------------- admin: guides
export async function saveGuideFlow(d: BaseDeps, raw: Record<string, unknown>): Promise<ActionState<{ id: string }>> {
  const b = await gate(d, "guide-save", { max: 60, windowMs: 60_000 }); if (b) return b;
  const id = optId(raw.id);
  if (id !== null && !isUuid(id)) return fail("This guide was not found.");
  const kind = raw.kind === undefined || raw.kind === "" ? "guide" : raw.kind;
  const fe: Record<string, string> = {};
  if (!isKind(kind)) fe.kind = "Choose a valid type.";
  const audience = raw.audience === undefined || raw.audience === "" ? "all" : raw.audience;
  if (!isAudience(audience)) fe.audience = "Choose a valid audience.";
  if (!isUuid(raw.categoryId)) fe.categoryId = "Choose a category.";
  const title = validateGuideTitle(raw.title); if (!title.ok) fe.title = title.error;
  const slug = validateSlug(raw.slug); if (!slug.ok && id === null) fe.slug = slug.error;
  const summary = isKind(kind) ? validateGuideSummary(raw.summary, kind) : { ok: true as const, value: "" }; if (!summary.ok) fe.summary = summary.error;
  const content = validateGuideContent(raw.content); if (!content.ok) fe.content = content.error;
  const note = validateChangeNote(raw.changeNote); if (!note.ok) fe.changeNote = note.error;
  if (Object.keys(fe).length || !title.ok || !summary.ok || !content.ok || !note.ok) return fail(FIX, fe);
  try {
    const r = await d.client.rpc("admin_guide_save", {
      p_id: id, p_category_id: raw.categoryId, p_title: title.value, p_slug: slug.ok ? slug.value : (typeof raw.slug === "string" ? raw.slug.trim().toLowerCase() : null),
      p_summary: summary.value, p_kind: kind, p_audience: audience, p_content: content.value, p_change_note: note.value, p_expected_revision: optRev(raw.revision),
    });
    if (r.error) return fail(mapError(r.error, CONTENT_ERRORS));
    return ok("Draft saved. It is not visible to users until you publish it.", { id: String(obj(r.data).id ?? id ?? "") });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export const GUIDE_ACTIONS = ["publish", "discard", "archive", "restore", "restore_version"] as const;
export type GuideActionKind = (typeof GUIDE_ACTIONS)[number];
const GUIDE_OK: Record<GuideActionKind, string> = {
  publish: "Published. Users now see the new version.", discard: "The draft was discarded. The published version is unchanged.", archive: "The guide was archived and is hidden from users.",
  restore: "The guide was restored as a draft. Publish it again to show it to users.", restore_version: "A new draft was created from that version.",
};
/** Destructive or visibility-changing actions need the explicit confirmation checkbox (`confirm`), checked again here and never trusted from the browser alone. */
export async function guideActionFlow(d: BaseDeps, raw: { kind?: unknown; id?: unknown; versionId?: unknown; revision?: unknown; confirm?: unknown }): Promise<ActionState<undefined>> {
  const b = await gate(d, "guide-act", { max: 60, windowMs: 60_000 }); if (b) return b;
  if (typeof raw.kind !== "string" || !(GUIDE_ACTIONS as readonly string[]).includes(raw.kind)) return fail(GENERIC);
  if (!isUuid(raw.id)) return fail("This guide was not found.");
  const kind = raw.kind as GuideActionKind;
  if ((kind === "publish" || kind === "archive" || kind === "discard") && !flag(raw.confirm)) return fail("Please tick the confirmation box first.", { confirm: "Confirmation is required." });
  try {
    let r;
    if (kind === "publish") r = await d.client.rpc("admin_guide_publish", { p_id: raw.id, p_expected_revision: optRev(raw.revision) });
    else if (kind === "discard") r = await d.client.rpc("admin_guide_discard_draft", { p_id: raw.id });
    else if (kind === "archive") r = await d.client.rpc("admin_guide_archive", { p_id: raw.id });
    else if (kind === "restore") r = await d.client.rpc("admin_guide_restore", { p_id: raw.id });
    else { if (!isUuid(raw.versionId)) return fail("This version was not found."); r = await d.client.rpc("admin_guide_restore_version", { p_id: raw.id, p_version_id: raw.versionId }); }
    return r.error ? fail(mapError(r.error, CONTENT_ERRORS)) : ok(GUIDE_OK[kind]);
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export async function saveCategoryFlow(d: BaseDeps, raw: Record<string, unknown>): Promise<ActionState<undefined>> {
  const b = await gate(d, "cat-save", { max: 30, windowMs: 60_000 }); if (b) return b;
  const id = optId(raw.id);
  if (id !== null && !isUuid(id)) return fail("This category was not found.");
  const name = validateCategoryName(raw.name), slug = validateSlug(raw.slug), desc = validateCategoryDescription(raw.description), order = validateSortOrder(raw.sortOrder);
  if (!name.ok || !slug.ok || !desc.ok || !order.ok) {
    return fail(FIX, { ...(name.ok ? {} : { name: name.error }), ...(slug.ok ? {} : { slug: slug.error }), ...(desc.ok ? {} : { description: desc.error }), ...(order.ok ? {} : { sortOrder: order.error }) });
  }
  try {
    const r = await d.client.rpc("admin_guide_category_save", { p_id: id, p_name: name.value, p_slug: slug.value, p_description: desc.value || null, p_sort_order: order.value, p_published: flag(raw.published) });
    return r.error ? fail(mapError(r.error, CONTENT_ERRORS)) : ok("The category was saved.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

// ---------------------------------------------------------------- admin: rules
export async function saveRuleFlow(d: BaseDeps, raw: Record<string, unknown>): Promise<ActionState<{ ruleId: string; versionId: string }>> {
  const b = await gate(d, "rule-save", { max: 40, windowMs: 60_000 }); if (b) return b;
  const ruleId = optId(raw.ruleId);
  if (ruleId !== null && !isUuid(ruleId)) return fail("This rule was not found.");
  const fe: Record<string, string> = {};
  const title = validateRuleTitle(raw.title); if (!title.ok) fe.title = title.error;
  const content = validateRuleContent(raw.content); if (!content.ok) fe.content = content.error;
  const sum = validateChangeSummary(raw.changeSummary, false); if (!sum.ok) fe.changeSummary = sum.error;
  const reason = validateChangeReason(raw.changeReason); if (!reason.ok) fe.changeReason = reason.error;
  const slug = validateSlug(raw.slug); if (ruleId === null && !slug.ok) fe.slug = slug.error;
  const eff = parseUtcDateTime(raw.effectiveAt); if (!eff.ok) fe.effectiveAt = eff.error;
  if (Object.keys(fe).length || !title.ok || !content.ok || !sum.ok || !reason.ok || !eff.ok) return fail(FIX, fe);
  try {
    const r = await d.client.rpc("admin_rule_save", {
      p_rule_id: ruleId, p_slug: slug.ok ? slug.value : null, p_title: title.value, p_content: content.value, p_change_summary: sum.value,
      p_important: flag(raw.important), p_effective_at: eff.value, p_expected_revision: optRev(raw.revision), p_change_reason: reason.value,
    });
    if (r.error) return fail(mapError(r.error, CONTENT_ERRORS));
    const j = obj(r.data);
    return ok("Draft saved. Users cannot see it until you publish it.", { ruleId: String(j.ruleId ?? ruleId ?? ""), versionId: String(j.versionId ?? "") });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export const RULE_ACTIONS = ["publish", "discard"] as const;
export type RuleActionKind = (typeof RULE_ACTIONS)[number];
export async function ruleActionFlow(d: BaseDeps, raw: { kind?: unknown; versionId?: unknown; effectiveAt?: unknown; revision?: unknown; confirm?: unknown; changeReason?: unknown }): Promise<ActionState<undefined>> {
  const b = await gate(d, "rule-act", { max: 30, windowMs: 60_000 }); if (b) return b;
  if (typeof raw.kind !== "string" || !(RULE_ACTIONS as readonly string[]).includes(raw.kind)) return fail(GENERIC);
  if (!isUuid(raw.versionId)) return fail("This rule version was not found.");
  if (!flag(raw.confirm)) return fail("Please tick the confirmation box first.", { confirm: "Confirmation is required." });
  const reason = validateChangeReason(raw.changeReason); if (!reason.ok) return fail(FIX, { changeReason: reason.error });
  try {
    if (raw.kind === "discard") {
      const r = await d.client.rpc("admin_rule_discard_draft", { p_version_id: raw.versionId, p_change_reason: reason.value });
      return r.error ? fail(mapError(r.error, CONTENT_ERRORS)) : ok("The draft was discarded.");
    }
    const eff = parseUtcDateTime(raw.effectiveAt); if (!eff.ok) return fail(eff.error, { effectiveAt: eff.error });
    const r = await d.client.rpc("admin_rule_publish", { p_version_id: raw.versionId, p_effective_at: eff.value, p_expected_revision: optRev(raw.revision), p_change_reason: reason.value });
    if (r.error) return fail(mapError(r.error, CONTENT_ERRORS));
    const j = obj(r.data);
    return ok(j.already === true ? "This version was already published." : "Published. This version can no longer be changed.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
