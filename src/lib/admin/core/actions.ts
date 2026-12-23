// Admin action registry + flow. Pure module, injected deps.
// An action is looked up by id on the SERVER; the browser only sends the id, the row key and the field values. The permission is
// checked here against permissions the server loaded from the database for the signed-in user, and again by the database function /
// RLS policy the action calls. Unknown ids, unknown fields and unexpected columns are rejected (allow-lists, no dynamic SQL).
import { fail, gate, isUuid, mapError, ok, GENERIC, SIGN_IN, type ActionState, type BaseDeps } from "../../common/core/flow.ts";
import { NETWORKS } from "../../networks/core/catalog.ts";

export type FieldKind = "text" | "textarea" | "bool" | "int" | "decimal" | "select" | "uuid" | "json";
export type Field = { name: string; label: string; kind: FieldKind; required?: boolean; max?: number; options?: readonly string[]; choices?: readonly { value: string; label: string }[]; hint?: string; valueFrom?: string };
type V = Record<string, unknown>;

export type ActionDef = {
  id: string; label: string; permission: string; fields: readonly Field[];
  /** "uuid" for ids, "key" for site_settings keys, "none" for actions without a row. */
  row: "uuid" | "key" | "none";
  confirm?: string; success: string;
  call:
    | { rpc: string; args: (v: V, row: string, requestId: string) => V }
    | { update: { table: string; keyCol: string; patch: (v: V) => V } }
    | { insert: { table: string; row: (v: V, userId: string) => V } };
};

const reason = (required = true): Field => ({ name: "reason", label: "Reason", kind: "textarea", required, max: 500 });
const T = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const ADMIN_PERMISSION_CODES = ["admin_security.manage","admin_security.view","advertisers.manage","advertisers.view","analytics.view","announcements.audit","announcements.create","announcements.delivery","announcements.edit","announcements.expire","announcements.groups","announcements.manage","announcements.publish","announcements.retry","announcements.schedule","announcements.view","campaigns.manage","campaigns.view","dashboard.view","deposits.review","deposits.view","guides.archive","guides.categories","guides.create","guides.edit","guides.manage","guides.publish","guides.view","networks.manage","networks.view","notifications.manage","notifications.view","payment_methods.manage","pro_campaigns.manage","pro_campaigns.view","rewards.manage","rewards.view","rules.acknowledgements","rules.audit","rules.create","rules.edit","rules.manage","rules.publish","rules.view","services.manage","services.view","settings.manage","settings.view","support.assign","support.audit","support.manage_status","support.notes","support.priority","support.reopen","support.reply","support.view","task_reports.manage","task_reports.view","task_reviews.review","task_reviews.view","trust_accounts.restrict","trust_appeals.review","trust_appeals.view","trust_reports.review","trust_reports.view","users.manage","users.view","verification.review","verification.view","wallets.adjust","wallets.view","withdrawals.process","withdrawals.view"] as const;

export const ACTIONS: readonly ActionDef[] = [
  { id: "user-status", label: "Change user status", permission: "trust.restrict", row: "uuid", success: "User status updated.", confirm: "This changes what the user can do on AL Task.",
    fields: [{ name: "status", label: "New status", kind: "select", required: true, options: ["active", "restricted", "suspended"] }, reason(), { name: "is_emergency", label: "Emergency / legal exception (required for suspension)", kind: "bool" }],
    call: { rpc: "admin_set_account_status", args: (v, id) => ({ p_user_id: id, p_status: v.status, p_reason: v.reason, p_is_emergency: v.is_emergency === true }) } },
  { id: "verify-approve", label: "Approve account", permission: "verification.review", row: "uuid", success: "Account verified.",
    fields: [
      { name: "observed", label: "Identifier you saw on the profile", kind: "text", required: true, max: 200, hint: "Must match the linked account." },
      { name: "photo", label: "The profile has a profile photo", kind: "bool" }, { name: "public", label: "The profile is public", kind: "bool" },
      { name: "posts", label: "Public posts / items seen", kind: "int", required: true }, { name: "note", label: "Note", kind: "textarea", max: 500 }],
    call: { rpc: "admin_decide_verification", args: (v, id) => ({ p_account_id: id, p_decision: "approve", p_note: T(v.note), p_photo_present: v.photo === true, p_profile_public: v.public === true, p_public_post_count: v.posts, p_observed_identifier: v.observed }) } },
  { id: "verify-reject", label: "Reject account", permission: "verification.review", row: "uuid", success: "Account rejected.", confirm: "The worker's network slot is released.",
    fields: [{ name: "note", label: "Reason shown in the history", kind: "textarea", required: true, max: 500 }],
    call: { rpc: "admin_decide_verification", args: (v, id) => ({ p_account_id: id, p_decision: "reject", p_note: v.note, p_photo_present: null, p_profile_public: null, p_public_post_count: null, p_observed_identifier: null }) } },
  { id: "network-config", label: "Configure network", permission: "networks.manage", row: "uuid", success: "Network configuration saved and audited.", confirm: "Disabling a network affects new account links and campaigns only. Existing account history is retained.",
    fields: [
      { name: "enabled", label: "Enabled for new activity", kind: "bool", valueFrom: "is_enabled" },
      { name: "sort_order", label: "Display order", kind: "int", required: true, valueFrom: "sort_order" },
      { name: "min_public_posts", label: "Minimum public posts for new verification", kind: "int", required: true, valueFrom: "min_public_posts" },
      { name: "change_reason", label: "Reason for this change", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_save_network_configuration", args: (v, id) => ({ p_network_id: id, p_is_enabled: v.enabled === true, p_sort_order: v.sort_order, p_min_public_posts: v.min_public_posts, p_change_reason: v.change_reason }) } },
  { id: "service-create", label: "Add service", permission: "services.manage", row: "none", success: "Service created as disabled. Add worker instructions before enabling it.",
    fields: [
      { name: "network_slug", label: "Network", kind: "select", required: true, choices: NETWORKS.map((n) => ({ value: n.slug, label: n.name })) },
      { name: "service_name", label: "Service name", kind: "text", required: true, max: 120 },
      { name: "service_slug", label: "Service slug", kind: "text", required: true, max: 80, hint: "Lowercase letters and numbers separated by single hyphens." },
      { name: "service_category", label: "Category", kind: "text", required: true, max: 60 },
      { name: "worker", label: "Worker pool per 1,000 (USD)", kind: "decimal", required: true },
      { name: "al", label: "AL Task revenue per 1,000 (USD)", kind: "decimal", required: true },
      { name: "change_reason", label: "Reason for creating this service", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_create_service", args: (v) => ({ p_network_slug: v.network_slug, p_service_name: v.service_name, p_service_slug: v.service_slug, p_service_category: v.service_category, p_worker_reward_per_1000: v.worker_price, p_platform_commission_per_1000: v.al_price, p_change_reason: v.change_reason }) } },
  { id: "service-settings", label: "Edit service settings", permission: "services.manage", row: "uuid", success: "Service details updated and audited.", confirm: "The network and service slug are permanent identifiers. Existing campaign snapshots are not changed.",
    fields: [
      { name: "service_name", label: "Service name", kind: "text", required: true, max: 120, valueFrom: "service_name" },
      { name: "service_category", label: "Category", kind: "text", required: true, max: 60, valueFrom: "service_category" },
      { name: "enabled", label: "Enabled (requires an active instruction revision and enabled network)", kind: "bool", valueFrom: "is_enabled" },
      { name: "change_reason", label: "Reason for this change", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_save_service_settings", args: (v, id) => ({ p_service_id: id, p_service_name: v.service_name, p_service_category: v.service_category, p_is_enabled: v.enabled === true, p_change_reason: v.change_reason }) } },
  { id: "service-prices", label: "Edit prices (per 1,000)", permission: "rewards.manage", row: "uuid", success: "Prices updated. Running campaigns keep their launch snapshot.", confirm: "Only price columns are changed. New campaigns use the new values; existing campaigns keep their launch-time snapshots.",
    fields: [
      { name: "worker", label: "Worker pool (USD)", kind: "decimal", required: true },
      { name: "al", label: "AL Task revenue (USD)", kind: "decimal", required: true },
      { name: "change_reason", label: "Reason for the price change", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_update_service_prices", args: (v, id) => ({ p_service_id: id, p_worker_reward_per_1000: v.worker_price, p_platform_commission_per_1000: v.al_price, p_change_reason: v.change_reason }) } },
  { id: "service-instructions", label: "Create instruction revision", permission: "services.manage", row: "uuid", success: "A new immutable instruction revision was saved.", confirm: "The previous revision remains in history. Launched campaigns keep the exact instruction snapshot they used.",
    fields: [
      { name: "title", label: "Title", kind: "text", required: true, max: 120 },
      { name: "instructions", label: "Instructions", kind: "textarea", required: true, max: 4000 },
      { name: "change_reason", label: "Reason for this revision", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_save_instruction_template", args: (v, id) => ({ p_service_id: id, p_title: v.title, p_instructions: v.instructions, p_change_reason: v.change_reason }) } },
  { id: "campaign-cancel", label: "Cancel campaign", permission: "campaigns.manage", row: "uuid", success: "Campaign cancelled. No refund is issued.", confirm: "Final. The advertiser is NOT refunded and in-progress workers are released.",
    fields: [reason()], call: { rpc: "admin_cancel_campaign", args: (v, id) => ({ p_campaign_id: id, p_reason: v.reason }) } },
  { id: "submission-approve", label: "Approve submission", permission: "task_reviews.review", row: "uuid", success: "Approved. The worker reward was credited once.",
    fields: [], call: { rpc: "admin_review_queue_submission", args: (_v, id) => ({ p_submission_id: id, p_approve: true, p_reason: null }) } },
  { id: "submission-reject", label: "Reject submission", permission: "task_reviews.review", row: "uuid", success: "Rejected. The slot is not returned to the campaign.", confirm: "A rejection never returns the slot.",
    fields: [reason()], call: { rpc: "admin_review_queue_submission", args: (v, id) => ({ p_submission_id: id, p_approve: false, p_reason: v.reason }) } },
  // Manual-review (Pro) submissions are in status "pending" and use the Phase 02 review function.
  { id: "submission-manual-approve", label: "Approve Pro submission", permission: "task_reviews.review", row: "uuid", success: "Approved. The worker reward was credited once.",
    fields: [], call: { rpc: "admin_review_submission", args: (_v, id) => ({ p_submission_id: id, p_approve: true, p_reason: null }) } },
  { id: "submission-manual-reject", label: "Reject Pro submission", permission: "task_reviews.review", row: "uuid", success: "Rejected. The slot is not returned to the campaign.", confirm: "A rejection never returns the slot.",
    fields: [reason()], call: { rpc: "admin_review_submission", args: (v, id) => ({ p_submission_id: id, p_approve: false, p_reason: v.reason }) } },
  { id: "report-reviewed", label: "Mark report reviewed", permission: "task_reports.manage", row: "uuid", success: "Report marked as reviewed.",
    fields: [{ name: "note", label: "Note", kind: "textarea", max: 500 }], call: { rpc: "admin_resolve_task_report", args: (v, id) => ({ p_report_id: id, p_status: "reviewed", p_note: T(v.note) }) } },
  { id: "report-dismiss", label: "Dismiss report", permission: "task_reports.manage", row: "uuid", success: "Report dismissed.",
    fields: [{ name: "note", label: "Note", kind: "textarea", max: 500 }], call: { rpc: "admin_resolve_task_report", args: (v, id) => ({ p_report_id: id, p_status: "dismissed", p_note: T(v.note) }) } },
  { id: "pro-approve", label: "Approve Pro request", permission: "pro_campaigns.review", row: "uuid", success: "Approved. The advertiser was charged and the Pro campaign is live.", confirm: "The advertiser's wallet is charged now.",
    fields: [], call: { rpc: "admin_review_pro_campaign_request", args: (_v, id) => ({ p_request_id: id, p_approve: true, p_reason: null }) } },
  { id: "pro-reject", label: "Reject Pro request", permission: "pro_campaigns.review", row: "uuid", success: "Rejected. No money moved.",
    fields: [reason()], call: { rpc: "admin_review_pro_campaign_request", args: (v, id) => ({ p_request_id: id, p_approve: false, p_reason: v.reason }) } },
  { id: "deposit-approve", label: "Approve deposit", permission: "deposits.review", row: "uuid", success: "Deposit approved and credited once.", confirm: "Only approve after you verified this transaction hash and amount on the blockchain.",
    fields: [], call: { rpc: "admin_review_deposit", args: (_v, id) => ({ p_request_id: id, p_approve: true, p_reason: null }) } },
  { id: "deposit-reject", label: "Reject deposit", permission: "deposits.review", row: "uuid", success: "Deposit rejected.",
    fields: [reason()], call: { rpc: "admin_review_deposit", args: (v, id) => ({ p_request_id: id, p_approve: false, p_reason: v.reason }) } },
  { id: "method-edit", label: "Edit payment method", permission: "payment_methods.manage", row: "uuid", success: "Payment method updated.", confirm: "Double-check the address: funds sent to a wrong address cannot be recovered.",
    fields: [{ name: "address", label: "Deposit address (leave empty to remove)", kind: "text", max: 120 }, { name: "enabled", label: "Deposits enabled", kind: "bool" }, { name: "wenabled", label: "Withdrawals enabled", kind: "bool" }],
    call: { update: { table: "payment_methods", keyCol: "id", patch: (v) => ({ deposit_address: T(v.address), is_enabled: v.enabled === true, withdrawal_enabled: v.wenabled === true }) } } },
  { id: "withdrawal-complete", label: "Mark withdrawal paid", permission: "withdrawals.process", row: "uuid", success: "Withdrawal marked as paid.", confirm: "Only after you sent the payment and have its transaction hash.",
    fields: [{ name: "hash", label: "Transaction hash", kind: "text", required: true, max: 200 }], call: { rpc: "admin_complete_withdrawal", args: (v, id) => ({ p_request_id: id, p_tx_hash: v.hash }) } },
  { id: "withdrawal-reject", label: "Reject withdrawal", permission: "withdrawals.process", row: "uuid", success: "Rejected. The amount minus the $1 penalty returned to the wallet.", confirm: "The user gets the amount back minus a $1 penalty.",
    fields: [reason()], call: { rpc: "admin_reject_withdrawal", args: (v, id) => ({ p_request_id: id, p_reason: v.reason }) } },
  { id: "wallet-adjust", label: "Adjust wallet", permission: "wallets.adjust", row: "uuid", success: "Wallet adjusted (ledger entry created).", confirm: "Creates a permanent ledger entry. Use a negative amount to deduct.",
    fields: [{ name: "amount", label: "Amount in USD (negative to deduct)", kind: "decimal", required: true }, reason()],
    call: { rpc: "admin_adjust_wallet", args: (v, id, req) => ({ p_user_id: id, p_amount: v.amount, p_reason: v.reason, p_idempotency_key: `admin-adjust:${req}` }) } },
  { id: "website-configuration-save", label: "Save website settings", permission: "settings.manage", fields: [
    { name: "platform_name", label: "Platform name", kind: "text", required: true, max: 80 },
    { name: "logo_reference", label: "Logo reference", kind: "text", max: 500 },
    { name: "support_email", label: "Support email", kind: "text", max: 254 },
    { name: "support_website", label: "Support website", kind: "text", max: 500 },
    { name: "support_message", label: "Support note", kind: "textarea", max: 180 },
    { name: "site_description", label: "Website description", kind: "textarea", required: true, max: 240 },
    { name: "default_language", label: "Default language", kind: "select", required: true, options: ["en", "bn"] },
    { name: "time_zone", label: "Default time zone", kind: "select", required: true, options: ["UTC", "Asia/Dhaka", "Asia/Kolkata", "Asia/Kathmandu", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney"] },
    { name: "maintenance_enabled", label: "Maintenance enabled", kind: "bool" },
    { name: "maintenance_message", label: "Maintenance message", kind: "textarea", max: 300 },
    { name: "confirm_maintenance", label: "Confirm maintenance", kind: "bool" },
    { name: "public_announcement_enabled", label: "Public announcement enabled", kind: "bool" },
    { name: "public_announcement_title", label: "Announcement title", kind: "text", max: 100 },
    { name: "public_announcement_message", label: "Announcement message", kind: "textarea", max: 280 },
    { name: "public_announcement_link_label", label: "Announcement link label", kind: "text", max: 40 },
    { name: "public_announcement_link_url", label: "Announcement link URL", kind: "text", max: 500 },
    { name: "confirm_public_announcement", label: "Confirm public announcement", kind: "bool" },
    reason(),
  ], row: "none", success: "Website configuration saved. Public pages will use the updated settings.",
    call: { rpc: "admin_save_website_configuration", args: (v) => ({
      p_platform_name: v.platform_name, p_logo_reference: v.logo_reference,
      p_support_email: v.support_email, p_support_website: v.support_website,
      p_support_message: v.support_message, p_site_description: v.site_description,
      p_default_language: v.default_language, p_time_zone: v.time_zone,
      p_maintenance_enabled: v.maintenance_enabled === true, p_maintenance_message: v.maintenance_message,
      p_confirm_maintenance: v.confirm_maintenance === true,
      p_public_announcement_enabled: v.public_announcement_enabled === true,
      p_public_announcement_title: v.public_announcement_title,
      p_public_announcement_message: v.public_announcement_message,
      p_public_announcement_link_label: v.public_announcement_link_label,
      p_public_announcement_link_url: v.public_announcement_link_url,
      p_confirm_public_announcement: v.confirm_public_announcement === true,
      p_reason: v.reason,
    }) } },
  { id: "admin-role-assign", label: "Assign Admin role", permission: "admin_security.manage", row: "none", success: "Role assigned and audited.", confirm: "Gives this user Admin powers. You cannot assign a role to your own account. Super Admin assignment is restricted to a current Super Admin.",
    fields: [
      { name: "user", label: "User id", kind: "uuid", required: true },
      { name: "role", label: "Role code", kind: "text", required: true, max: 41, hint: "Use a code from the Roles panel, for example moderator or finance_admin." },
      { name: "change_reason", label: "Reason for this assignment", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_assign_role", args: (v) => ({ p_user_id: v.user, p_role_code: v.role, p_change_reason: v.change_reason }) } },
  { id: "admin-role-revoke", label: "Revoke Admin role", permission: "admin_security.manage", row: "none", success: "Role revoked and audited.", confirm: "Removes this user's Admin powers. The last Super Admin cannot be removed.",
    fields: [
      { name: "user", label: "User id", kind: "uuid", required: true },
      { name: "role", label: "Role code", kind: "text", required: true, max: 41, hint: "Use the exact role code shown in the Roles panel." },
      { name: "change_reason", label: "Reason for this revocation", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_revoke_role", args: (v) => ({ p_user_id: v.user, p_role_code: v.role, p_change_reason: v.change_reason }) } },
  { id: "admin-role-create", label: "Create custom role", permission: "admin_security.roles_manage", row: "none", success: "Custom role created with no members and no permissions.", confirm: "A new role starts with zero permissions. Grant each permission deliberately.",
    fields: [
      { name: "code", label: "Role code", kind: "text", required: true, max: 41, hint: "Lowercase letters, numbers and underscores. System role codes are reserved." },
      { name: "name", label: "Role name", kind: "text", required: true, max: 80 },
      { name: "description", label: "Description", kind: "textarea", required: true, max: 500 },
      { name: "change_reason", label: "Reason for creating this role", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_create_custom_role", args: (v) => ({ p_code: v.code, p_name: v.name, p_description: v.description, p_change_reason: v.change_reason }) } },
  { id: "admin-role-delete-custom", label: "Delete custom role", permission: "admin_security.roles_manage", row: "uuid", success: "Unused custom role deleted and audited.", confirm: "Only a non-system role with no assigned users can be deleted.",
    fields: [{ name: "change_reason", label: "Reason for deleting this role", kind: "textarea", required: true, max: 500 }],
    call: { rpc: "admin_delete_custom_role", args: (v, id) => ({ p_role_id: id, p_change_reason: v.change_reason }) } },
  { id: "admin-role-set-permission", label: "Set role permission", permission: "admin_security.roles_manage", row: "uuid", success: "Role permission updated and audited.", confirm: "Only a Super Admin can change role permissions. You cannot edit a role assigned to your own account, and the Super Admin role is immutable.",
    fields: [
      { name: "permission", label: "Permission code", kind: "select", required: true, options: ADMIN_PERMISSION_CODES },
      { name: "enabled", label: "Granted (on = grant, off = revoke)", kind: "bool" },
      { name: "change_reason", label: "Reason for this permission change", kind: "textarea", required: true, max: 500 },
    ],
    call: { rpc: "admin_set_role_permission", args: (v, id) => ({ p_role_id: id, p_permission_code: v.permission, p_enabled: v.enabled === true, p_change_reason: v.change_reason }) } },
];
export const actionById = (id: string): ActionDef | undefined => ACTIONS.find((a) => a.id === id);

export const ADMIN_ERRORS: Readonly<Record<string, string>> = {
  not_authorised: "You do not have permission for this action.",
  cannot_review_own_request: "You cannot review your own request.",
  cannot_adjust_own_wallet: "You cannot adjust your own wallet.",
  rejection_reason_required: "A reason is required.",
  emergency_restriction_required: "Suspension is allowed only for a documented emergency or legal exception.",
  transaction_hash_required: "Enter the transaction hash.",
  deposit_request_not_pending: "This deposit was already reviewed.",
  withdrawal_request_not_pending: "This withdrawal was already processed.",
  pro_request_not_pending: "This request was already reviewed.",
  insufficient_balance: "The advertiser's balance is too low. The request stays pending.",
  invalid_adjustment_amount: "Enter a valid non-zero amount.",
  only_super_admin_can_manage_super_admin: "Only a Super Admin can manage Super Admin roles.",
  only_super_admin_can_manage_custom_roles: "Only a Super Admin can create or delete custom roles.",
  only_super_admin_can_manage_role_permissions: "Only a Super Admin can change role permissions.",
  cannot_assign_admin_role_to_self: "You cannot assign an Admin role to your own account.",
  cannot_remove_last_super_admin: "The last Super Admin cannot be removed.",
  cannot_revoke_own_super_admin_role: "Transfer Super Admin responsibility before removing your own role.",
  admin_role_assignment_not_found: "That user does not have the selected Admin role.",
  admin_target_account_not_active: "Only an active account can be assigned an Admin role.",
  admin_role_already_exists: "A role with that code already exists.",
  invalid_custom_admin_role: "Enter a valid custom role code, name and description.",
  invalid_custom_admin_role_or_reason: "The custom role or change reason is invalid.",
  admin_permission_not_found: "That permission does not exist.",
  invalid_role_permission_change: "Choose a role, permission and a valid change reason.",
  super_admin_permissions_immutable: "The Super Admin permission set cannot be changed.",
  super_admin_only_role_management_permission: "The role-management capability is reserved for the Super Admin role.",
  cannot_change_permissions_for_assigned_role: "You cannot change permissions for a role assigned to your own account.",
  system_admin_role_immutable: "System roles cannot be deleted.",
  admin_role_has_members: "Remove the role from all users before deleting it.",
  "missing_admin_permission:admin_security.manage": "You do not have permission for this action.",
  "missing_admin_permission:admin_security.roles_manage": "Only a Super Admin can manage custom roles and permissions.",
  invalid_website_configuration: "One or more website settings are invalid. Review the fields and try again.",
  maintenance_confirmation_required: "Confirm that public visitor pages may be paused before enabling maintenance.",
  announcement_confirmation_required: "Confirm that the announcement is ready for public display.",
  invalid_change_reason: "Enter a clear reason between 8 and 500 characters.",
  invalid_service_prices: "Enter valid prices with up to four decimal places. The worker pool must be greater than zero.",
  service_network_unavailable: "That network is unavailable for new services.",
  service_slug_already_exists: "A service with that slug already exists on this network.",
  service_instructions_required: "Add an active instruction revision before enabling this service.",
  service_network_disabled: "Enable the network before enabling this service.",
  "missing_admin_permission:settings.manage": "You do not have permission for this action.",
  admin_role_not_found: "This role does not exist.",
  user_not_found: "This user was not found.",
};

function parseField(f: Field, raw: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  const s = typeof raw === "string" ? raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() : raw;
  if (f.kind === "bool") return { ok: true, value: s === true || s === "on" || s === "true" || s === "1" };
  if (s === undefined || s === null || s === "") return f.required ? { ok: false, error: `${f.label} is required.` } : { ok: true, value: null };
  if (typeof s !== "string") return { ok: false, error: `${f.label} is not valid.` };
  if (f.max && s.length > f.max) return { ok: false, error: `${f.label} is too long.` };
  switch (f.kind) {
    case "text": case "textarea": return { ok: true, value: s };
    case "select": return f.options?.includes(s) || f.choices?.some((choice) => choice.value === s) ? { ok: true, value: s } : { ok: false, error: `${f.label} is not valid.` };
    case "uuid": return isUuid(s) ? { ok: true, value: s } : { ok: false, error: `${f.label} must be a valid id.` };
    case "int": return /^\d{1,7}$/.test(s) ? { ok: true, value: Number(s) } : { ok: false, error: `${f.label} must be a whole number.` };
    case "decimal": return /^-?\d{1,8}(\.\d{1,4})?$/.test(s) ? { ok: true, value: s } : { ok: false, error: `${f.label} must be a number (up to 4 decimals).` };
    case "json": try { return { ok: true, value: JSON.parse(s) }; } catch { return { ok: false, error: `${f.label} must be valid JSON.` }; }
  }
}
const toUnits4 = (s: string): bigint | null => { const m = /^(\d{1,8})(?:\.(\d{1,4}))?$/.exec(s); return m ? BigInt(m[1]) * 10000n + BigInt((m[2] ?? "").padEnd(4, "0")) : null; };

export interface AdminClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
  /** Must return the number of rows changed: RLS silently updates 0 rows when the policy denies it. */
  update(table: string, keyCol: string, key: string, patch: Record<string, unknown>): PromiseLike<{ count: number; error: { message?: string; code?: string } | null }>;
  insert(table: string, row: Record<string, unknown>): PromiseLike<{ error: { message?: string; code?: string } | null }>;
}
export type AdminDeps = Omit<BaseDeps, "client"> & { client: AdminClient; permissions: ReadonlySet<string> };

const KEY_RE = /^[a-z0-9_.-]{1,80}$/;

export async function runAdminAction(d: AdminDeps, raw: { actionId?: unknown; rowId?: unknown; values?: Record<string, unknown>; requestId?: unknown }): Promise<ActionState> {
  if (!d.user) return fail(SIGN_IN);
  const def = typeof raw.actionId === "string" ? actionById(raw.actionId) : undefined;
  if (!def) return fail("Unknown action.");
  // Permission first: an Admin without it learns nothing and consumes no rate budget of the real actions.
  if (!d.permissions.has(def.permission)) return fail("You do not have permission for this action.");
  const b = await gate(d, "admin-action", { max: 60, windowMs: 10 * 60_000 }); if (b) return b;
  const rowId = def.row === "none" ? "" : typeof raw.rowId === "string" ? raw.rowId : "";
  if (def.row === "uuid" && !isUuid(rowId)) return fail("This item was not found.");
  if (def.row === "key" && !KEY_RE.test(rowId)) return fail("This item was not found.");
  const values: V = {};
  const errors: Record<string, string> = {};
  for (const f of def.fields) {
    const r = parseField(f, raw.values?.[f.name]);
    if (r.ok) values[f.name] = r.value; else errors[f.name] = r.error;
  }
  if (def.id === "admin-role-assign" && values.user === d.user.id) {
    errors.user = "You cannot assign an Admin role to your own account.";
  }
  if (["admin-role-assign", "admin-role-revoke"].includes(def.id)
      && (typeof values.role !== "string" || !/^[a-z][a-z0-9_]{2,40}$/.test(values.role))) {
    errors.role = "Enter a valid role code from the Roles panel.";
  }
  if (def.id === "admin-role-create"
      && (typeof values.code !== "string" || !/^[a-z][a-z0-9_]{2,40}$/.test(values.code))) {
    errors.code = "Use lowercase letters, numbers and underscores only.";
  }
  if (values.change_reason !== undefined && (typeof values.change_reason !== "string" || values.change_reason.length < 8 || values.change_reason.length > 500)) {
    errors.change_reason = "Enter a clear reason between 8 and 500 characters.";
  }
  if (["service-prices", "service-create"].includes(def.id) && !Object.keys(errors).length) {
    const w = toUnits4(String(values.worker)), a = toUnits4(String(values.al));
    const maxUnits = 999999999999n;
    if (w === null || w <= 0n) errors.worker = "The worker pool must be greater than 0 (up to four decimals).";
    else if (a === null) errors.al = "Enter AL Task revenue as zero or a positive amount (up to four decimals).";
    else if (w + a > maxUnits) errors.al = "The combined advertiser price is too high.";
    else {
      values.worker_price = `${w / 10000n}.${(w % 10000n).toString().padStart(4, "0")}`;
      values.al_price = `${a / 10000n}.${(a % 10000n).toString().padStart(4, "0")}`;
    }
  }
  if (def.id === "network-config" && !Object.keys(errors).length) {
    if (Number(values.sort_order) < 0 || Number(values.sort_order) > 100000) errors.sort_order = "Display order must be between 0 and 100,000.";
    if (Number(values.min_public_posts) < 0 || Number(values.min_public_posts) > 10) errors.min_public_posts = "Minimum public posts must be between 0 and 10.";
  }
  if (def.id === "service-create" && !Object.keys(errors).length) {
    const slug = String(values.service_slug ?? "");
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) errors.service_slug = "Use lowercase letters/numbers with single hyphens only.";
    if (typeof values.service_name !== "string" || values.service_name.trim().length < 3) errors.service_name = "Enter a service name with at least 3 characters.";
    if (typeof values.service_category !== "string" || values.service_category.trim().length < 2) errors.service_category = "Enter a service category.";
  }
  if (def.id === "wallet-adjust" && !Object.keys(errors).length && (/^-?0+(\.0+)?$/.test(String(values.amount)))) errors.amount = "Enter a non-zero amount.";
  if (def.id === "website-configuration-save" && !Object.keys(errors).length) {
    if (values.maintenance_enabled === true && values.confirm_maintenance !== true) {
      errors.confirm_maintenance = "Confirm the maintenance impact before continuing.";
    }
    if (values.public_announcement_enabled === true && values.confirm_public_announcement !== true) {
      errors.confirm_public_announcement = "Confirm the public announcement before continuing.";
    }
  }
  if (Object.keys(errors).length) return fail(Object.values(errors)[0], errors);
  try {
    const req = isUuid(raw.requestId) ? raw.requestId : (d.uuid ?? (() => crypto.randomUUID()))();
    if ("rpc" in def.call) {
      const r = await d.client.rpc(def.call.rpc, def.call.args(values, rowId, req));
      if (r.error) return fail(mapError(r.error, ADMIN_ERRORS));
    } else if ("update" in def.call) {
      const u = def.call.update;
      const r = await d.client.update(u.table, u.keyCol, rowId, u.patch(values));
      if (r.error) return fail(mapError(r.error, ADMIN_ERRORS));
      if (r.count !== 1) return fail("The change was not applied (not found, or you may not edit it).");
    } else {
      const r = await d.client.insert(def.call.insert.table, def.call.insert.row(values, d.user.id));
      if (r.error) return fail(mapError(r.error, ADMIN_ERRORS));
    }
    return ok(def.success);
  } catch (e) { d.onError?.(e); return fail(GENERIC); }
}
