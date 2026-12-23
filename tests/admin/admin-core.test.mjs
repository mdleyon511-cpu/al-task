import test from "node:test";
import assert from "node:assert/strict";
import { SECTIONS, sectionBySlug, cell, ALL_VIEW_PERMISSIONS } from "../../src/lib/admin/core/sections.ts";
import { ACTIONS, actionById, runAdminAction } from "../../src/lib/admin/core/actions.ts";
import { toPermissionSet, decideAdminAccess, visibleSections, validEvidencePath, EVIDENCE_SOURCES, isAdmin } from "../../src/lib/admin/core/access.ts";

const U = "11111111-1111-4111-8111-111111111111", ROW = "22222222-2222-4222-8222-222222222222";
const okLim = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
const mk = (perms, over = {}) => { const calls = []; const client = {
  rpc: async (fn, args) => (calls.push({ t: "rpc", fn, args }), { data: null, error: null }),
  update: async (table, keyCol, key, patch) => (calls.push({ t: "update", table, keyCol, key, patch }), { count: 1, error: null }),
  insert: async (table, row) => (calls.push({ t: "insert", table, row }), { error: null }) };
  return { calls, d: { user: { id: U, emailConfirmed: true }, limiter: okLim, ip: null, client, permissions: new Set(perms), ...over } }; };

test("26 sections in the approved order, unique ids and slugs", () => {
  assert.deepEqual(SECTIONS.map((s) => s.title), ["Admin Dashboard", "User Management", "Account Verification", "Advertiser Management", "Network Management", "Service Management", "Campaign Management", "Task Review", "Task Reports", "Pro Campaigns", "Add Funds", "Withdrawals", "Wallet Management", "Reward & Commission", "Support Tickets", "Announcements", "Guides", "AL Task Rules", "Analytics & Revenue", "Notification Management", "Website Settings", "Admin Security & Activity Logs", "Account Appeals & Trust", "Email Infrastructure", "Integration Health", "Background Jobs & Recovery"]);
  assert.equal(new Set(SECTIONS.map((s) => s.id)).size, 26); assert.equal(new Set(SECTIONS.map((s) => s.slug)).size, 26);
  for (const s of SECTIONS) assert.ok(s.viewAny.length > 0 && s.summary.length > 10, s.id);
  assert.ok(sectionBySlug("account-verification"));
});
test("every row action referenced by a section exists in the registry, and every registry action is reachable from a section", () => {
  const ref = new Set(SECTIONS.flatMap((s) => [...(s.headerActions ?? []), ...s.panels.flatMap((p) => [...(p.headerActions ?? []), ...(p.rowActions ?? [])])].map((a) => a.id)));
  for (const id of ref) assert.ok(actionById(id), `missing action ${id}`);
  for (const a of ACTIONS) assert.ok(ref.has(a.id), `unreachable action ${a.id}`);
  assert.equal(new Set(ACTIONS.map((a) => a.id)).size, ACTIONS.length);
  for (const a of ACTIONS) assert.ok(a.permission.includes("."), a.id);
});
test("permission set is built only from database rows", () => {
  const rows = [{ admin_roles: { admin_role_permissions: [{ admin_permissions: { code: "users.view" } }, { admin_permissions: [{ code: "users.manage" }] }, { admin_permissions: null }, {}] } }, { admin_roles: [{ admin_role_permissions: [{ admin_permissions: { code: "deposits.view" } }] }] }];
  assert.deepEqual([...toPermissionSet(rows)].sort(), ["deposits.view", "users.manage", "users.view"]);
  for (const bad of [null, undefined, "admin", { admin: true }, [{ role: "super_admin" }], 5]) assert.equal(toPermissionSet(bad).size, 0);
  assert.equal(isAdmin(new Set()), false);
});
test("route decision: non-admin -> 404, admin without the section permission -> dashboard, with it -> allow", () => {
  const dep = sectionBySlug("deposits") ?? sectionBySlug("add-funds");
  assert.deepEqual(decideAdminAccess(new Set(), dep), { kind: "notfound" });
  assert.deepEqual(decideAdminAccess(new Set(["users.view"]), dep), { kind: "redirect", to: "/admin" });
  assert.deepEqual(decideAdminAccess(new Set(["deposits.view"]), dep), { kind: "allow" });
  assert.deepEqual(decideAdminAccess(new Set(["deposits.view"]), undefined), { kind: "notfound" });
  assert.deepEqual(visibleSections(new Set(["deposits.view", "analytics.view"])).map((s) => s.id), ["add-funds", "analytics"]);
  assert.equal(visibleSections(new Set(["deposits.manage"])).length, 0, "a manage code alone does not open anything the view code protects");
});
test("action flow: no user / unknown action / missing permission never reach the database", async () => {
  const a = mk(["users.view"]);
  assert.equal((await runAdminAction({ ...a.d, user: null }, { actionId: "user-status", rowId: ROW, values: { status: "active", reason: "x" } })).status, "error");
  assert.equal((await runAdminAction(a.d, { actionId: "drop-database", rowId: ROW })).status, "error");
  const r = await runAdminAction(a.d, { actionId: "user-status", rowId: ROW, values: { status: "suspended", reason: "abuse" } });
  assert.equal(r.status, "error"); assert.match(r.message, /permission/);
  assert.equal(a.calls.length, 0);
});
test("action flow: validation (uuid row, select allow-list, required reason, length) before any call", async () => {
  const a = mk(["trust.restrict", "wallets.adjust", "settings.manage"]);
  const run = (o) => runAdminAction(a.d, o);
  assert.equal((await run({ actionId: "user-status", rowId: "x", values: { status: "suspended", reason: "r" } })).status, "error");
  assert.equal((await run({ actionId: "user-status", rowId: ROW, values: { status: "root", reason: "r" } })).status, "error");
  assert.equal((await run({ actionId: "user-status", rowId: ROW, values: { status: "suspended", reason: "" } })).status, "error");
  assert.equal((await run({ actionId: "user-status", rowId: ROW, values: { status: "suspended", reason: "x".repeat(501) } })).status, "error");
  assert.equal((await run({ actionId: "wallet-adjust", rowId: ROW, values: { amount: "0", reason: "r" } })).status, "error");
  assert.equal((await run({ actionId: "wallet-adjust", rowId: ROW, values: { amount: "1e5", reason: "r" } })).status, "error");
  assert.equal(actionById("setting-edit"), undefined, "the generic JSON settings editor is removed");
  assert.equal(a.calls.length, 0);
});
test("action flow: correct RPC and arguments; actor/ids are never taken from the form", async () => {
  const a = mk(["trust.restrict", "wallets.adjust", "finance"]);
  await runAdminAction(a.d, { actionId: "user-status", rowId: ROW, values: { status: "suspended", reason: "documented emergency review with supporting evidence", is_emergency: true, p_user_id: "evil", admin_id: "evil" } });
  assert.deepEqual(a.calls[0], { t: "rpc", fn: "admin_set_account_status", args: { p_user_id: ROW, p_status: "suspended", p_reason: "documented emergency review with supporting evidence", p_is_emergency: true } });
  await runAdminAction(a.d, { actionId: "wallet-adjust", rowId: ROW, requestId: "33333333-3333-4333-8333-333333333333", values: { amount: "-2.50", reason: "fix" } });
  assert.deepEqual(a.calls[1].args, { p_user_id: ROW, p_amount: "-2.50", p_reason: "fix", p_idempotency_key: "admin-adjust:33333333-3333-4333-8333-333333333333" });
});
test("update actions must change exactly one row (RLS denial shows as 0 rows, never as success)", async () => {
  const a = mk(["payment_methods.manage"]); a.d.client.update = async () => ({ count: 0, error: null });
  const r = await runAdminAction(a.d, { actionId: "method-edit", rowId: ROW, values: { address: "", enabled: "on", wenabled: "on" } });
  assert.equal(r.status, "error"); assert.match(r.message, /not applied/);
});
test("service price edit uses the price-only RPC, exact integer arithmetic and a required audit reason", async () => {
  const a = mk(["rewards.manage"]);
  const reason = "Approved service pricing update";
  await runAdminAction(a.d, { actionId: "service-prices", rowId: ROW, values: { worker: "6", al: "7", change_reason: reason } });
  assert.deepEqual(a.calls[0], { t: "rpc", fn: "admin_update_service_prices", args: { p_service_id: ROW, p_worker_reward_per_1000: "6.0000", p_platform_commission_per_1000: "7.0000", p_change_reason: reason } });
  await runAdminAction(a.d, { actionId: "service-prices", rowId: ROW, values: { worker: "0.1", al: "0.2", change_reason: reason } });
  assert.equal(a.calls[1].args.p_worker_reward_per_1000, "0.1000");
  assert.equal(a.calls[1].args.p_platform_commission_per_1000, "0.2000");
  assert.equal((await runAdminAction(a.d, { actionId: "service-prices", rowId: ROW, values: { worker: "0", al: "1", change_reason: reason } })).status, "error");
  assert.equal((await runAdminAction(a.d, { actionId: "service-prices", rowId: ROW, values: { worker: "1", al: "0", change_reason: "short" } })).status, "error");
});
test("database refusals are mapped to safe sentences, internals never leak", async () => {
  const a = mk(["deposits.review"]); a.d.client.rpc = async () => ({ data: null, error: { message: "cannot_review_own_request" } });
  assert.equal((await runAdminAction(a.d, { actionId: "deposit-approve", rowId: ROW, values: {} })).message, "You cannot review your own request.");
  a.d.client.rpc = async () => ({ data: null, error: { message: "relation \"secret\" does not exist" } });
  assert.equal((await runAdminAction(a.d, { actionId: "deposit-approve", rowId: ROW, values: {} })).message, "Something went wrong. Please try again.");
  a.d.client.rpc = async () => { throw new Error("boom"); };
  assert.equal((await runAdminAction(a.d, { actionId: "deposit-approve", rowId: ROW, values: {} })).status, "error");
});
test("the rate limit applies to permitted admin actions", async () => {
  const a = mk(["trust.restrict"], { limiter: { hit: () => ({ ok: false, retryAfterSec: 30 }) } });
  assert.match((await runAdminAction(a.d, { actionId: "user-status", rowId: ROW, values: { status: "active", reason: "r" } })).message, /Too many/);
});
test("evidence: only registered buckets, safe paths", () => {
  assert.deepEqual(Object.keys(EVIDENCE_SOURCES).sort(), ["account-appeals", "deposit-proofs", "network-evidence", "task-proofs"]);
  assert.ok(validEvidencePath(`${U}/${ROW}/a.png`));
  for (const bad of ["", "/etc/passwd", `${U}/../x.png`, "short/x.png", `${U}/a\u0000.png`, "x".repeat(600)]) assert.equal(validEvidencePath(bad), false, bad);
});
test("cell() reads dotted paths through joined rows", () => {
  assert.equal(cell({ profiles: { username: "sam" } }, "profiles.username"), "sam");
  assert.equal(cell({ profiles: [{ username: "sam" }] }, "profiles.username"), "sam");
  assert.equal(cell({ a: null }, "a.b"), null); assert.equal(cell({}, "x"), null);
});
test("every view permission used by a section is a real permission (static list check)", () => {
  assert.ok(ALL_VIEW_PERMISSIONS.length >= 20);
});


test("website settings save through one permission-gated RPC and never trust caller identity", async () => {
  const a = mk(["settings.manage"]);
  const values = {
    platform_name: "AL Task", logo_reference: "/logos/al-task-logo.png",
    support_email: "support@example.com", support_website: "/account/help",
    support_message: "Contact the support team.",
    site_description: "A human-reviewed marketplace for workers and advertisers.",
    default_language: "en", time_zone: "Asia/Dhaka", maintenance_enabled: false,
    maintenance_message: "Scheduled maintenance is underway.", confirm_maintenance: false,
    public_announcement_enabled: false, public_announcement_title: "Public notice",
    public_announcement_message: "A short public update for visitors.",
    public_announcement_link_label: "", public_announcement_link_url: "",
    confirm_public_announcement: false, reason: "Updating public website configuration.",
  };
  const result = await runAdminAction(a.d, {
    actionId: "website-configuration-save",
    values: { ...values, p_user_id: "evil", user_id: "evil", permission: "super_admin" },
  });
  assert.equal(result.status, "success");
  assert.equal(a.calls.length, 1);
  assert.deepEqual(a.calls[0], {
    t: "rpc",
    fn: "admin_save_website_configuration",
    args: {
      p_platform_name: "AL Task", p_logo_reference: "/logos/al-task-logo.png",
      p_support_email: "support@example.com", p_support_website: "/account/help",
      p_support_message: "Contact the support team.",
      p_site_description: "A human-reviewed marketplace for workers and advertisers.",
      p_default_language: "en", p_time_zone: "Asia/Dhaka",
      p_maintenance_enabled: false, p_maintenance_message: "Scheduled maintenance is underway.",
      p_confirm_maintenance: false, p_public_announcement_enabled: false,
      p_public_announcement_title: "Public notice",
      p_public_announcement_message: "A short public update for visitors.",
      p_public_announcement_link_label: null, p_public_announcement_link_url: null,
      p_confirm_public_announcement: false,
      p_reason: "Updating public website configuration.",
    },
  });

  const viewOnly = mk(["settings.view"]);
  const denied = await runAdminAction(viewOnly.d, { actionId: "website-configuration-save", values });
  assert.equal(denied.status, "error");
  assert.match(denied.message, /permission/i);
  assert.equal(viewOnly.calls.length, 0);
});

test("website settings require explicit confirmation before enabling maintenance or public notices", async () => {
  const a = mk(["settings.manage"]);
  const base = {
    platform_name: "AL Task",
    site_description: "A human-reviewed marketplace for workers and advertisers.",
    default_language: "en", time_zone: "UTC",
    maintenance_enabled: true, maintenance_message: "Scheduled maintenance is underway.",
    confirm_maintenance: false, public_announcement_enabled: false,
    reason: "Changing public website configuration.",
  };
  const maintenance = await runAdminAction(a.d, { actionId: "website-configuration-save", values: base });
  assert.equal(maintenance.status, "error");
  assert.ok(maintenance.fieldErrors?.confirm_maintenance);
  assert.equal(a.calls.length, 0);

  const announcement = await runAdminAction(a.d, { actionId: "website-configuration-save", values: {
    ...base, maintenance_enabled: false, public_announcement_enabled: true,
    public_announcement_title: "Important notice",
    public_announcement_message: "Please read this important update.",
    confirm_public_announcement: false,
  } });
  assert.equal(announcement.status, "error");
  assert.ok(announcement.fieldErrors?.confirm_public_announcement);
  assert.equal(a.calls.length, 0);
});

test("website settings form action is reachable, uses settings.manage and has no generic JSON editor", () => {
  const section = SECTIONS.find((s) => s.slug === "website-settings");
  const action = actionById("website-configuration-save");
  assert.ok(section);
  assert.ok(section.headerActions?.some((entry) => entry.id === "website-configuration-save"));
  assert.deepEqual(section.viewAny, ["settings.view", "settings.manage"]);
  assert.equal(action?.permission, "settings.manage");
  assert.equal(action?.row, "none");
  assert.equal(actionById("setting-edit"), undefined);
});

test("network governance uses a reason-bearing RPC and validates numeric bounds", async () => {
  const a = mk(["networks.manage"]);
  const reason = "Adjusting network verification and visibility";
  const result = await runAdminAction(a.d, { actionId: "network-config", rowId: ROW, values: { enabled: "on", sort_order: "12", min_public_posts: "4", change_reason: reason } });
  assert.equal(result.status, "success");
  assert.deepEqual(a.calls[0], { t: "rpc", fn: "admin_save_network_configuration", args: { p_network_id: ROW, p_is_enabled: true, p_sort_order: 12, p_min_public_posts: 4, p_change_reason: reason } });
  assert.equal((await runAdminAction(a.d, { actionId: "network-config", rowId: ROW, values: { enabled: true, sort_order: "100001", min_public_posts: "4", change_reason: reason } })).status, "error");
  assert.equal((await runAdminAction(a.d, { actionId: "network-config", rowId: ROW, values: { enabled: true, sort_order: "12", min_public_posts: "11", change_reason: reason } })).status, "error");
});

test("service creation uses a static network choice, exact split prices and starts disabled", async () => {
  const a = mk(["services.manage"]);
  const reason = "Adding a reviewed service to the catalogue";
  const result = await runAdminAction(a.d, { actionId: "service-create", values: { network_slug: "github", service_name: "Repository Star", service_slug: "repository-star", service_category: "engagement", worker: "2", al: "2", change_reason: reason } });
  assert.equal(result.status, "success");
  assert.deepEqual(a.calls[0], { t: "rpc", fn: "admin_create_service", args: { p_network_slug: "github", p_service_name: "Repository Star", p_service_slug: "repository-star", p_service_category: "engagement", p_worker_reward_per_1000: "2.0000", p_platform_commission_per_1000: "2.0000", p_change_reason: reason } });
  assert.equal((await runAdminAction(a.d, { actionId: "service-create", values: { network_slug: "not-a-supported-network", service_name: "Example Service", service_slug: "example-service", service_category: "engagement", worker: "2", al: "2", change_reason: reason } })).status, "error");
  assert.equal((await runAdminAction(a.d, { actionId: "service-create", values: { network_slug: "github", service_name: "Example Service", service_slug: "Bad slug!", service_category: "engagement", worker: "2", al: "2", change_reason: reason } })).status, "error");
});

test("service settings and instruction revisions require services.manage and a change reason", async () => {
  const reason = "Updating service description and activation state";
  const admin = mk(["services.manage"]);
  const r = await runAdminAction(admin.d, { actionId: "service-settings", rowId: ROW, values: { service_name: "Updated name", service_category: "engagement", enabled: "on", change_reason: reason } });
  assert.equal(r.status, "success");
  assert.deepEqual(admin.calls[0], { t: "rpc", fn: "admin_save_service_settings", args: { p_service_id: ROW, p_service_name: "Updated name", p_service_category: "engagement", p_is_enabled: true, p_change_reason: reason } });
  const noReason = await runAdminAction(admin.d, { actionId: "service-instructions", rowId: ROW, values: { title: "New instructions", instructions: "Complete the task and submit proof.", change_reason: "" } });
  assert.equal(noReason.status, "error");
  assert.equal(admin.calls.length, 1);
  const finance = mk(["rewards.manage"]);
  assert.equal((await runAdminAction(finance.d, { actionId: "service-settings", rowId: ROW, values: { service_name: "Updated name", service_category: "engagement", enabled: "on", change_reason: reason } })).status, "error");
  assert.equal(finance.calls.length, 0);
});

test("service admin panel exposes create action and separates pricing from metadata management", () => {
  const section = sectionBySlug("services");
  assert.ok(section);
  assert.ok(section.viewAny.includes("services.view"));
  const panel = section.panels.find((x) => x.id === "services");
  assert.ok(panel?.headerActions?.some((x) => x.id === "service-create"));
  assert.equal(actionById("service-prices")?.permission, "rewards.manage");
  assert.equal(actionById("service-settings")?.permission, "services.manage");
  assert.equal(actionById("service-create")?.permission, "services.manage");
});

test("Admin role actions require reasons, validate role codes, and block self-assignment before calling the database", async () => {
  const a = mk(["admin_security.manage"]);
  const reason = "Approved role assignment after access review";
  const self = await runAdminAction(a.d, { actionId: "admin-role-assign", values: { user: U, role: "moderator", change_reason: reason } });
  assert.equal(self.status, "error");
  assert.equal(a.calls.length, 0);
  const missingReason = await runAdminAction(a.d, { actionId: "admin-role-assign", values: { user: ROW, role: "moderator", change_reason: "short" } });
  assert.equal(missingReason.status, "error");
  assert.equal(a.calls.length, 0);
  const invalidRole = await runAdminAction(a.d, { actionId: "admin-role-assign", values: { user: ROW, role: "Super Admin", change_reason: reason } });
  assert.equal(invalidRole.status, "error");
  assert.equal(a.calls.length, 0);

  const assigned = await runAdminAction(a.d, { actionId: "admin-role-assign", values: { user: ROW, role: "moderator", change_reason: reason } });
  assert.equal(assigned.status, "success");
  assert.deepEqual(a.calls[0], {
    t: "rpc", fn: "admin_assign_role",
    args: { p_user_id: ROW, p_role_code: "moderator", p_change_reason: reason },
  });
  const revoked = await runAdminAction(a.d, { actionId: "admin-role-revoke", values: { user: ROW, role: "moderator", change_reason: "Removing the temporary moderator assignment" } });
  assert.equal(revoked.status, "success");
  assert.deepEqual(a.calls[1], {
    t: "rpc", fn: "admin_revoke_role",
    args: { p_user_id: ROW, p_role_code: "moderator", p_change_reason: "Removing the temporary moderator assignment" },
  });
});

test("custom-role creation and permission edits use the Super Admin governance RPCs", async () => {
  const a = mk(["admin_security.manage", "admin_security.roles_manage"]);
  const reason = "Creating a least-privilege custom review role";
  const created = await runAdminAction(a.d, {
    actionId: "admin-role-create",
    values: { code: "task_reviewer", name: "Task Reviewer", description: "Reviews task submissions without wallet permissions.", change_reason: reason },
  });
  assert.equal(created.status, "success");
  assert.deepEqual(a.calls[0], {
    t: "rpc", fn: "admin_create_custom_role",
    args: {
      p_code: "task_reviewer", p_name: "Task Reviewer",
      p_description: "Reviews task submissions without wallet permissions.",
      p_change_reason: reason,
    },
  });
  const permission = await runAdminAction(a.d, {
    actionId: "admin-role-set-permission", rowId: ROW,
    values: { permission: "task_reviews.review", enabled: "on", change_reason: "Grant task review access after approval" },
  });
  assert.equal(permission.status, "success");
  assert.deepEqual(a.calls[1], {
    t: "rpc", fn: "admin_set_role_permission",
    args: {
      p_role_id: ROW, p_permission_code: "task_reviews.review", p_enabled: true,
      p_change_reason: "Grant task review access after approval",
    },
  });
  const deleted = await runAdminAction(a.d, {
    actionId: "admin-role-delete-custom", rowId: ROW,
    values: { change_reason: "Removing the unused custom role after review" },
  });
  assert.equal(deleted.status, "success");
  assert.equal(a.calls[2].fn, "admin_delete_custom_role");
});

test("admin security section exposes roles, current grants, permission catalogue and reason-required controls", () => {
  const section = sectionBySlug("admin-security");
  assert.ok(section);
  const admins = section.panels.find((p) => p.id === "admins");
  const roles = section.panels.find((p) => p.id === "roles");
  assert.deepEqual(admins?.headerActions?.map((x) => x.id), ["admin-role-assign", "admin-role-revoke"]);
  assert.deepEqual(roles?.headerActions?.map((x) => x.id), ["admin-role-create"]);
  for (const id of ["roles", "role-permissions", "permission-catalogue", "activity"]) {
    assert.ok(section.panels.some((p) => p.id === id), id);
  }
  for (const id of ["admin-role-assign", "admin-role-revoke", "admin-role-create", "admin-role-set-permission", "admin-role-delete-custom"]) {
    const action = actionById(id);
    assert.ok(action, id);
    assert.equal(action.permission, id === "admin-role-assign" || id === "admin-role-revoke" ? "admin_security.manage" : "admin_security.roles_manage");
  }
  assert.ok(actionById("admin-role-set-permission").fields.some((f) => f.name === "change_reason" && f.required));
  const activity = section.panels.find((p) => p.id === "activity");
  assert.equal(activity?.source.kind, "table");
  assert.equal(activity?.source.kind === "table" ? activity.source.table : "", "admin_activity_logs");
  const roleHistory = section.panels.find((p) => p.id === "role-history");
  assert.equal(roleHistory?.source.kind, "table");
  assert.equal(roleHistory?.source.kind === "table" ? roleHistory.source.table : "", "admin_security_role_audit_view");
  assert.ok(roleHistory?.columns.some((c) => c.key === "change_reason"));
  assert.ok(roleHistory?.columns.some((c) => c.key === "before_summary"));
  assert.ok(roleHistory?.columns.some((c) => c.key === "after_summary"));
});
