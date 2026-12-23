// Notification & announcement flows. Pure module, injected deps (same pattern as the support flows).
// Identity always comes from the verified session (deps.user); the form never supplies a user id, role or permission.
// Admin permission is enforced by the database functions; the flows only shape input and map errors to fixed sentences.
import { fail, gate, isUuid, mapError, ok, GENERIC, type ActionState, type BaseDeps } from "../../common/core/flow.ts";
import { isCategory, parseUsernames, parseUtcDateTime, validateBody, validateDescription, validateGroupName, validateTitle } from "./model.ts";

export const NOTIFICATION_ERRORS: Readonly<Record<string, string>> = {
  notification_not_found: "This notification was not found.",
  invalid_category: "Choose a valid category.",
  invalid_input: "That request was not valid.",
  invalid_page: "That page is not available.",
  invalid_filter: "That filter is not available.",
  announcement_not_found: "This announcement was not found.",
  announcement_changed: "The announcement was changed by someone else. Reload and try again.",
  announcement_content_locked: "A published announcement can no longer be edited.",
  announcement_not_publishable: "This announcement cannot be published in its current state.",
  invalid_announcement_transition: "That change is not allowed for this announcement.",
  invalid_title: "Enter a title of 3–120 characters.",
  invalid_body: "Enter the announcement text (at most 2000 characters).",
  audience_required: "Choose at least one audience or group.",
  schedule_in_past: "Choose a time in the future.",
  expiry_in_past: "The expiry must be in the future.",
  expiry_before_publication: "The expiry must be after the publication time.",
  invalid_group: "One of the selected groups is not available.",
  group_name_taken: "A group with this name already exists.",
  group_not_found: "This group was not found.",
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const flag = (v: unknown) => v === "on" || v === "true" || v === "1";

// ---------------------------------------------------------------- user
export async function markReadFlow(d: BaseDeps, raw: { id?: unknown; read?: unknown }): Promise<ActionState<undefined>> {
  const b = await gate(d, "notif-read", { max: 120, windowMs: 60_000 }); if (b) return b;
  if (!isUuid(raw.id)) return fail("This notification was not found.");
  try {
    const r = await d.client.rpc("my_notification_set_read", { p_id: raw.id, p_read: raw.read !== "false" });
    return r.error ? fail(mapError(r.error, NOTIFICATION_ERRORS)) : ok("Updated.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
export async function markAllReadFlow(d: BaseDeps, raw: { category?: unknown }): Promise<ActionState<undefined>> {
  const b = await gate(d, "notif-all", { max: 20, windowMs: 60_000 }); if (b) return b;
  const cat = raw.category === undefined || raw.category === "" ? null : raw.category;
  if (cat !== null && !isCategory(cat)) return fail("Choose a valid category.");
  try {
    const r = await d.client.rpc("my_notifications_mark_all_read", { p_category: cat });
    return r.error ? fail(mapError(r.error, NOTIFICATION_ERRORS)) : ok("All notifications marked as read.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
/** The form posts one checkbox per category named `pref_<category>`; an unchecked box is simply absent, so every category is sent explicitly. */
export async function setPreferencesFlow(d: BaseDeps, raw: Record<string, unknown>, categories: readonly string[]): Promise<ActionState<undefined>> {
  const b = await gate(d, "notif-prefs", { max: 20, windowMs: 60_000 }); if (b) return b;
  const changes = categories.map((c) => ({ category: c, enabled: flag(raw[`pref_${c}`]) }));
  try {
    const r = await d.client.rpc("my_set_notification_preferences", { p_changes: changes });
    return r.error ? fail(mapError(r.error, NOTIFICATION_ERRORS)) : ok("Your notification preferences were saved.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

// ---------------------------------------------------------------- admin
export async function saveAnnouncementFlow(d: BaseDeps, raw: Record<string, unknown>): Promise<ActionState<{ id: string }>> {
  const b = await gate(d, "ann-save", { max: 60, windowMs: 60_000 }); if (b) return b;
  const id = raw.id === undefined || raw.id === "" ? null : raw.id;
  if (id !== null && !isUuid(id)) return fail("This announcement was not found.");
  const fe: Record<string, string> = {};
  const t = validateTitle(raw.title); if (!t.ok) fe.title = t.error;
  const body = validateBody(raw.body); if (!body.ok) fe.body = body.error;
  const sched = parseUtcDateTime(raw.scheduledFor); if (!sched.ok) fe.scheduledFor = sched.error;
  const exp = parseUtcDateTime(raw.expiresAt); if (!exp.ok) fe.expiresAt = exp.error;
  const groups = String(raw.groupIds ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (groups.some((g) => !isUuid(g)) || groups.length > 50) fe.groups = "One of the selected groups is not valid.";
  const all = flag(raw.targetAll), workers = flag(raw.targetWorkers), advertisers = flag(raw.targetAdvertisers);
  if (!all && !workers && !advertisers && groups.length === 0) fe.audience = "Choose at least one audience or group.";
  if (Object.keys(fe).length || !t.ok || !body.ok || !sched.ok || !exp.ok) return fail("Please fix the highlighted fields.", fe);
  const rev = raw.revision === undefined || raw.revision === "" ? null : Number.parseInt(String(raw.revision), 10);
  try {
    const r = await d.client.rpc("admin_announcement_save", {
      p_id: id, p_title: t.value, p_body: body.value, p_important: flag(raw.important), p_target_all: all, p_target_workers: workers, p_target_advertisers: advertisers,
      p_group_ids: groups, p_scheduled_for: sched.value, p_expires_at: exp.value, p_expected_revision: Number.isInteger(rev) ? rev : null,
    });
    if (r.error) return fail(mapError(r.error, NOTIFICATION_ERRORS));
    const j = obj(r.data);
    return ok("Saved.", { id: String(j.id ?? id ?? "") });
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export const ANNOUNCEMENT_KINDS = ["publish", "unschedule", "expire", "archive", "retry", "process", "schedule"] as const;
export type AnnouncementKind = (typeof ANNOUNCEMENT_KINDS)[number];
const KIND_RPC: Record<Exclude<AnnouncementKind, "schedule">, string> = {
  publish: "admin_announcement_publish", unschedule: "admin_announcement_unschedule", expire: "admin_announcement_expire",
  archive: "admin_announcement_archive", retry: "admin_announcement_retry_failed", process: "admin_announcement_process",
};
const KIND_OK: Record<AnnouncementKind, string> = {
  publish: "Publication accepted. Delivery runs in batches; the counts below show real progress.", unschedule: "The announcement is a draft again.", expire: "The announcement was expired.",
  archive: "The announcement was archived.", retry: "Failed deliveries were queued for another attempt.", process: "A delivery batch was processed.", schedule: "The announcement was scheduled.",
};
export async function announcementActionFlow(d: BaseDeps, raw: { kind?: unknown; id?: unknown; scheduledFor?: unknown }): Promise<ActionState<undefined>> {
  const b = await gate(d, "ann-act", { max: 60, windowMs: 60_000 }); if (b) return b;
  if (typeof raw.kind !== "string" || !(ANNOUNCEMENT_KINDS as readonly string[]).includes(raw.kind)) return fail(GENERIC);
  if (!isUuid(raw.id)) return fail("This announcement was not found.");
  const kind = raw.kind as AnnouncementKind;
  try {
    let r;
    if (kind === "schedule") {
      const when = parseUtcDateTime(raw.scheduledFor);
      if (!when.ok || when.value === null) return fail("Enter a valid date and time.", { scheduledFor: "Enter a valid date and time." });
      r = await d.client.rpc("admin_announcement_schedule", { p_id: raw.id, p_scheduled_for: when.value });
    } else r = await d.client.rpc(KIND_RPC[kind], { p_id: raw.id });
    return r.error ? fail(mapError(r.error, NOTIFICATION_ERRORS)) : ok(KIND_OK[kind]);
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}

export async function saveGroupFlow(d: BaseDeps, raw: { id?: unknown; name?: unknown; description?: unknown }): Promise<ActionState<undefined>> {
  const b = await gate(d, "grp-save", { max: 30, windowMs: 60_000 }); if (b) return b;
  const id = raw.id === undefined || raw.id === "" ? null : raw.id;
  if (id !== null && !isUuid(id)) return fail("This group was not found.");
  const n = validateGroupName(raw.name), ds = validateDescription(raw.description);
  if (!n.ok || !ds.ok) return fail("Please fix the highlighted fields.", { ...(n.ok ? {} : { name: n.error }), ...(ds.ok ? {} : { description: ds.error }) });
  try {
    const r = await d.client.rpc("admin_group_save", { p_id: id, p_name: n.value, p_description: ds.value });
    return r.error ? fail(mapError(r.error, NOTIFICATION_ERRORS)) : ok("The group was saved.");
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
export async function groupMembersFlow(d: BaseDeps, raw: { kind?: unknown; groupId?: unknown; usernames?: unknown; userId?: unknown }): Promise<ActionState<{ unknown?: string[] }>> {
  const b = await gate(d, "grp-members", { max: 30, windowMs: 60_000 }); if (b) return b;
  if (!isUuid(raw.groupId)) return fail("This group was not found.");
  try {
    if (raw.kind === "add") {
      const u = parseUsernames(raw.usernames); if (!u.ok) return fail(u.error, { usernames: u.error });
      const r = await d.client.rpc("admin_group_add_members", { p_group_id: raw.groupId, p_usernames: u.value });
      if (r.error) return fail(mapError(r.error, NOTIFICATION_ERRORS));
      const j = obj(r.data); const unknown = Array.isArray(j.unknown) ? (j.unknown as unknown[]).map(String) : [];
      return ok(`${Number(j.added ?? 0)} member(s) added.${unknown.length ? ` Not found: ${unknown.join(", ")}.` : ""}`, { unknown });
    }
    if (raw.kind === "remove") {
      if (!isUuid(raw.userId)) return fail("This member was not found.");
      const r = await d.client.rpc("admin_group_remove_member", { p_group_id: raw.groupId, p_user_id: raw.userId });
      return r.error ? fail(mapError(r.error, NOTIFICATION_ERRORS)) : ok("The member was removed.");
    }
    if (raw.kind === "archive") {
      const r = await d.client.rpc("admin_group_archive", { p_id: raw.groupId });
      return r.error ? fail(mapError(r.error, NOTIFICATION_ERRORS)) : ok("The group was archived.");
    }
    return fail(GENERIC);
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
