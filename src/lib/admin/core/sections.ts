// The 25 approved Admin sections. Pure module: what each section shows (real database sources only), which permission opens it,
// and which actions exist. Nothing here grants access: the server loads the signed-in user's permissions from the database
// (admin_user_roles -> admin_role_permissions) on EVERY request and compares them with these codes; the database re-checks on every RPC / RLS policy.

export type ColKind = "text" | "id" | "money" | "date" | "badge" | "bool" | "int" | "json" | "evidence";
export type Col = { key: string; label: string; kind?: ColKind };
export type FilterDef = { name: string; label: string; options?: readonly string[]; kind?: "search" };
export type RowActionRef = { id: string; label: string; tone?: "primary" | "danger"; when?: { key: string; in: readonly string[] } };

export type Source =
  | { kind: "rpc"; fn: string; args: Record<string, "status" | "search" | "limit" | "offset" | "type">; totalKey?: string }
  | { kind: "table"; table: string; select: string; order: { col: string; asc?: boolean }; searchCols?: readonly string[]; statusCol?: string; extra?: Record<string, string | boolean> };

export type Panel = {
  id: string; title: string; note?: string; source: Source; columns: readonly Col[]; filters?: readonly FilterDef[];
  rowKey: string; rowActions?: readonly RowActionRef[]; headerActions?: readonly RowActionRef[]; emptyText: string;
};
export type Section = {
  id: string; slug: string; title: string; summary: string;
  /** Any of these permission codes opens the section (view codes; a manage code alone also opens where noted). */
  viewAny: readonly string[];
  panels: readonly Panel[];
  /** Form actions that are not tied to a row (create announcement, assign role, ...). */
  headerActions?: readonly RowActionRef[];
  /** Honest scope note shown on the page when the module is only partly in Phase 06. */
  scopeNote?: string;
};

const STATUS = (opts: readonly string[]): FilterDef[] => [{ name: "status", label: "Status", options: opts }];
const SEARCH: FilterDef = { name: "q", label: "Search", kind: "search" };

export const SECTIONS: readonly Section[] = [
  { id: "dashboard", slug: "dashboard", title: "Admin Dashboard", summary: "Live counts from the database. Nothing here is estimated.", viewAny: ["dashboard.view"], panels: [] },
  { id: "users", slug: "users", title: "User Management", summary: "All AL Task users and their account status.", viewAny: ["users.view"],
    panels: [{ id: "users", title: "Users", source: { kind: "table", table: "profiles", select: "id,username,country,account_status,created_at", order: { col: "created_at" }, searchCols: ["username"], statusCol: "account_status" },
      columns: [{ key: "username", label: "Username" }, { key: "country", label: "Country" }, { key: "account_status", label: "Status", kind: "badge" }, { key: "created_at", label: "Joined", kind: "date" }, { key: "id", label: "User id", kind: "id" }],
      filters: [...STATUS(["active", "restricted", "suspended"]), SEARCH], rowKey: "id", rowActions: [{ id: "user-status", label: "Change status" }], emptyText: "No users found." }] },
  { id: "verification", slug: "account-verification", title: "Account Verification", summary: "Network accounts in Pending or Manual Review. Evidence is private and opened through short-lived signed links.", viewAny: ["verification.view"],
    panels: [{ id: "queue", title: "Verification queue", source: { kind: "rpc", fn: "admin_list_verification_queue", args: { p_status: "status", p_search: "search", p_limit: "limit", p_offset: "offset" } },
      columns: [{ key: "username", label: "User" }, { key: "network_name", label: "Network" }, { key: "account_username", label: "Account" }, { key: "account_status", label: "Account status", kind: "badge" }, { key: "attempts_used", label: "Attempts", kind: "int" }, { key: "screenshot_count", label: "Screenshots", kind: "int" }, { key: "created_at", label: "Submitted", kind: "date" }],
      filters: [...STATUS(["pending", "manual_review"]), SEARCH], rowKey: "account_id",
      rowActions: [{ id: "verify-approve", label: "Approve", tone: "primary" }, { id: "verify-reject", label: "Reject", tone: "danger" }], emptyText: "No accounts are waiting for verification." }] },
  { id: "advertisers", slug: "advertisers", title: "Advertiser Management", summary: "Advertiser accounts and their wallets.", viewAny: ["advertisers.view"],
    panels: [{ id: "advertisers", title: "Advertisers", source: { kind: "table", table: "user_roles", select: "user_id,role,created_at,profiles(username,account_status)", order: { col: "created_at" }, extra: { role: "advertiser" } },
      columns: [{ key: "profiles.username", label: "Username" }, { key: "profiles.account_status", label: "Status", kind: "badge" }, { key: "created_at", label: "Advertiser since", kind: "date" }, { key: "user_id", label: "User id", kind: "id" }], rowKey: "user_id", emptyText: "No advertisers yet." }] },
  { id: "networks", slug: "networks", title: "Network Management", summary: "Manage the 20 code-supported networks, their order, verification threshold and availability. Changes affect new activity; existing account history and evidence snapshots are retained.", viewAny: ["networks.view"],
    panels: [{ id: "networks", title: "Supported networks", source: { kind: "table", table: "networks", select: "id,name,slug,sort_order,is_enabled,min_public_posts", order: { col: "sort_order", asc: true } },
      columns: [{ key: "sort_order", label: "Order", kind: "int" }, { key: "name", label: "Network" }, { key: "slug", label: "Slug" }, { key: "min_public_posts", label: "Minimum public posts", kind: "int" }, { key: "is_enabled", label: "Available", kind: "bool" }],
      rowKey: "id", rowActions: [{ id: "network-config", label: "Configure network" }], emptyText: "No supported networks are configured." }] },
  { id: "services", slug: "services", title: "Service Management", summary: "Create services and manage service details, prices and immutable instruction revisions. Advertiser price always equals worker pool plus AL Task revenue.", viewAny: ["services.view"],
    panels: [
      { id: "services", title: "Service catalogue", source: { kind: "table", table: "services", select: "id,service_name,service_slug,service_category,advertiser_price_per_1000,worker_reward_per_1000,platform_commission_per_1000,is_enabled,networks(name)", order: { col: "created_at" } },
        columns: [{ key: "networks.name", label: "Network" }, { key: "service_name", label: "Service" }, { key: "service_slug", label: "Identifier" }, { key: "service_category", label: "Category" }, { key: "advertiser_price_per_1000", label: "Advertiser / 1,000", kind: "money" }, { key: "worker_reward_per_1000", label: "Worker pool / 1,000", kind: "money" }, { key: "platform_commission_per_1000", label: "AL Task / 1,000", kind: "money" }, { key: "is_enabled", label: "Available", kind: "bool" }],
        rowKey: "id", headerActions: [{ id: "service-create", label: "Add service", tone: "primary" }],
        rowActions: [{ id: "service-settings", label: "Edit service" }, { id: "service-prices", label: "Edit prices" }, { id: "service-instructions", label: "New instructions" }],
        emptyText: "No services exist yet. Add a service here or run the separately reviewed Phase 06 seed." },
      { id: "instructions", title: "Instruction revision history", source: { kind: "table", table: "service_instruction_templates", select: "id,service_id,title,version,is_active,created_at", order: { col: "created_at" } },
        columns: [{ key: "service_id", label: "Service id", kind: "id" }, { key: "title", label: "Instruction title" }, { key: "version", label: "Revision", kind: "int" }, { key: "is_active", label: "Current", kind: "bool" }, { key: "created_at", label: "Created", kind: "date" }],
        rowKey: "id", emptyText: "Instruction history will appear after instructions are added." },
    ] },
  { id: "campaigns", slug: "campaigns", title: "Campaign Management", summary: "All campaigns. Cancelling is final and never refunds the advertiser.", viewAny: ["campaigns.view"],
    panels: [{ id: "campaigns", title: "Campaigns", source: { kind: "rpc", fn: "admin_list_campaigns", args: { p_status: "status", p_type: "type", p_search: "search", p_limit: "limit", p_offset: "offset" } },
      columns: [{ key: "campaign_code", label: "Code" }, { key: "advertiser_username", label: "Advertiser" }, { key: "network_name", label: "Network" }, { key: "service_name", label: "Service" }, { key: "campaign_type", label: "Type", kind: "badge" }, { key: "status", label: "Status", kind: "badge" }, { key: "submitted_count", label: "Submitted", kind: "int" }, { key: "quantity_total", label: "Quantity", kind: "int" }, { key: "budget_total", label: "Charged", kind: "money" }, { key: "distinct_reports", label: "Reports", kind: "int" }],
      filters: [...STATUS(["active", "completed", "cancelled", "removed_multiple_reports"]), SEARCH], rowKey: "id", rowActions: [{ id: "campaign-cancel", label: "Cancel campaign", tone: "danger", when: { key: "status", in: ["active"] } }], emptyText: "No campaigns yet." }] },
  { id: "task-review", slug: "task-review", title: "Task Review", summary: "Submitted task proofs. Approve pays the worker reward exactly once; a rejection never returns the slot.", viewAny: ["task_reviews.view"],
    panels: [{ id: "submissions", title: "Submissions", source: { kind: "rpc", fn: "admin_list_submissions", args: { p_status: "status", p_limit: "limit", p_offset: "offset" } },
      columns: [{ key: "submitted_at", label: "Submitted", kind: "date" }, { key: "worker_username", label: "Worker" }, { key: "campaign_code", label: "Campaign" }, { key: "network_name", label: "Network" }, { key: "service_name", label: "Service" }, { key: "status", label: "Status", kind: "badge" }, { key: "reward_amount", label: "Reward", kind: "money" }, { key: "proof_screenshot_path", label: "Proof", kind: "evidence" }, { key: "proof_note", label: "Worker note" }],
      filters: STATUS(["in_queue", "pending", "paid", "rejected"]), rowKey: "id",
      rowActions: [{ id: "submission-approve", label: "Approve", tone: "primary", when: { key: "status", in: ["in_queue"] } }, { id: "submission-reject", label: "Reject", tone: "danger", when: { key: "status", in: ["in_queue"] } }, { id: "submission-manual-approve", label: "Approve (Pro)", tone: "primary", when: { key: "status", in: ["pending"] } }, { id: "submission-manual-reject", label: "Reject (Pro)", tone: "danger", when: { key: "status", in: ["pending"] } }], emptyText: "No submissions to review." }] },
  { id: "task-reports", slug: "task-reports", title: "Task Reports", summary: "Reports from workers. Ten distinct reporters remove a task automatically.", viewAny: ["task_reports.view"],
    panels: [{ id: "reports", title: "Reports", source: { kind: "rpc", fn: "admin_list_task_reports", args: { p_status: "status", p_limit: "limit", p_offset: "offset" } },
      columns: [{ key: "created_at", label: "Reported", kind: "date" }, { key: "campaign_code", label: "Campaign" }, { key: "campaign_status", label: "Campaign status", kind: "badge" }, { key: "category", label: "Reason", kind: "badge" }, { key: "details", label: "Details" }, { key: "reporter_username", label: "Reporter" }, { key: "distinct_reports", label: "Distinct reports", kind: "int" }, { key: "review_status", label: "Status", kind: "badge" }],
      filters: STATUS(["open", "reviewed", "dismissed"]), rowKey: "id",
      rowActions: [{ id: "report-reviewed", label: "Mark reviewed", tone: "primary", when: { key: "review_status", in: ["open"] } }, { id: "report-dismiss", label: "Dismiss", when: { key: "review_status", in: ["open"] } }], emptyText: "No reports." }] },
  { id: "pro-campaigns", slug: "pro-campaigns", title: "Pro Campaigns", summary: "Pro requests are reviewed manually. The advertiser is charged only when you approve; the per-worker reward is never shown to advertisers.", viewAny: ["pro_campaigns.view"],
    panels: [{ id: "pro", title: "Pro requests", source: { kind: "table", table: "pro_campaign_requests", select: "id,request_code,category,title,description,proof_requirements,target_url,quantity,status,rejection_reason,created_at", order: { col: "created_at" }, statusCol: "status" },
      columns: [{ key: "request_code", label: "Code" }, { key: "category", label: "Category", kind: "badge" }, { key: "title", label: "Title" }, { key: "quantity", label: "Accounts", kind: "int" }, { key: "target_url", label: "Link" }, { key: "status", label: "Status", kind: "badge" }, { key: "created_at", label: "Created", kind: "date" }],
      filters: STATUS(["pending", "approved", "rejected"]), rowKey: "id",
      rowActions: [{ id: "pro-approve", label: "Approve & charge", tone: "primary", when: { key: "status", in: ["pending"] } }, { id: "pro-reject", label: "Reject", tone: "danger", when: { key: "status", in: ["pending"] } }], emptyText: "No Pro requests." }] },
  { id: "add-funds", slug: "add-funds", title: "Add Funds", summary: "Deposit requests (verify the hash on the blockchain before approving) and payment-method settings.", viewAny: ["deposits.view"],
    panels: [
      { id: "deposits", title: "Deposit requests", source: { kind: "table", table: "deposit_requests", select: "id,request_code,user_id,amount_usd,tx_hash,status,rejection_reason,created_at,payment_methods(display_name),exchange_rate_quotes(asset,required_asset_amount,rate_usd,rate_source)", order: { col: "created_at" }, statusCol: "status" },
        columns: [{ key: "request_code", label: "Code" }, { key: "payment_methods.display_name", label: "Method" }, { key: "amount_usd", label: "USD", kind: "money" }, { key: "exchange_rate_quotes.required_asset_amount", label: "TRX quoted" }, { key: "tx_hash", label: "Transaction hash" }, { key: "status", label: "Status", kind: "badge" }, { key: "created_at", label: "Created", kind: "date" }],
        filters: STATUS(["pending", "approved", "rejected"]), rowKey: "id",
        rowActions: [{ id: "deposit-approve", label: "Approve", tone: "primary", when: { key: "status", in: ["pending"] } }, { id: "deposit-reject", label: "Reject", tone: "danger", when: { key: "status", in: ["pending"] } }], emptyText: "No deposit requests." },
      { id: "methods", title: "Payment methods", note: "Addresses are entered here by an authorised Admin and are never stored in the code. A method with no address cannot be used.", source: { kind: "table", table: "payment_methods", select: "id,code,display_name,deposit_address,min_amount,max_amount,is_enabled,withdrawal_enabled,withdrawal_min_gross,withdrawal_network_fee", order: { col: "sort_order", asc: true } },
        columns: [{ key: "display_name", label: "Method" }, { key: "deposit_address", label: "Deposit address" }, { key: "is_enabled", label: "Deposits", kind: "bool" }, { key: "withdrawal_enabled", label: "Withdrawals", kind: "bool" }, { key: "withdrawal_min_gross", label: "Min withdrawal", kind: "money" }, { key: "withdrawal_network_fee", label: "Network fee", kind: "money" }],
        rowKey: "id", rowActions: [{ id: "method-edit", label: "Edit method" }], emptyText: "No payment methods." }] },
  { id: "withdrawals", slug: "withdrawals", title: "Withdrawals", summary: "Manual payouts. Pay from your wallet, then enter the transaction hash. A rejection returns the amount minus the $1 penalty.", viewAny: ["withdrawals.view"],
    panels: [{ id: "withdrawals", title: "Withdrawal requests", source: { kind: "table", table: "withdrawal_requests", select: "id,request_code,user_id,destination_address,amount_gross,network_fee,net_amount,status,tx_hash,rejection_reason,created_at,payment_methods(display_name)", order: { col: "created_at" }, statusCol: "status" },
      columns: [{ key: "request_code", label: "Code" }, { key: "payment_methods.display_name", label: "Method" }, { key: "destination_address", label: "Destination" }, { key: "amount_gross", label: "Requested", kind: "money" }, { key: "network_fee", label: "Network fee", kind: "money" }, { key: "net_amount", label: "Pay out", kind: "money" }, { key: "status", label: "Status", kind: "badge" }, { key: "tx_hash", label: "Hash" }],
      filters: STATUS(["pending", "completed", "rejected"]), rowKey: "id",
      rowActions: [{ id: "withdrawal-complete", label: "Mark paid", tone: "primary", when: { key: "status", in: ["pending"] } }, { id: "withdrawal-reject", label: "Reject", tone: "danger", when: { key: "status", in: ["pending"] } }], emptyText: "No withdrawal requests." }] },
  { id: "wallets", slug: "wallet-management", title: "Wallet Management", summary: "Wallet balances and the append-only ledger. Adjustments are recorded as ledger entries with a reason.", viewAny: ["wallets.view"],
    panels: [
      { id: "wallets", title: "Wallets", source: { kind: "table", table: "wallets", select: "id,user_id,available_balance,reserved_balance,total_earned,total_deposited,total_spent,total_withdrawn,profiles(username)", order: { col: "updated_at" } },
        columns: [{ key: "profiles.username", label: "User" }, { key: "available_balance", label: "Available", kind: "money" }, { key: "reserved_balance", label: "Reserved", kind: "money" }, { key: "total_deposited", label: "Deposited", kind: "money" }, { key: "total_earned", label: "Earned", kind: "money" }, { key: "total_spent", label: "Spent", kind: "money" }, { key: "total_withdrawn", label: "Withdrawn", kind: "money" }],
        rowKey: "user_id", rowActions: [{ id: "wallet-adjust", label: "Adjust balance", tone: "danger" }], emptyText: "No wallets." },
      { id: "ledger", title: "Recent ledger entries", source: { kind: "table", table: "wallet_transactions", select: "id,user_id,transaction_type,available_delta,reserved_delta,description,created_at", order: { col: "created_at" } },
        columns: [{ key: "created_at", label: "When", kind: "date" }, { key: "transaction_type", label: "Type", kind: "badge" }, { key: "available_delta", label: "Available Δ", kind: "money" }, { key: "reserved_delta", label: "Reserved Δ", kind: "money" }, { key: "description", label: "Description" }],
        rowKey: "id", emptyText: "No ledger entries." }] },
  { id: "rewards", slug: "reward-commission", title: "Reward & Commission", summary: "How every service price is split. Edit prices in Service Management (advertiser price = worker pool + AL Task).", viewAny: ["rewards.view"],
    panels: [{ id: "rewards", title: "Price split per 1,000", source: { kind: "table", table: "services", select: "id,service_name,advertiser_price_per_1000,worker_reward_per_1000,platform_commission_per_1000,is_enabled,networks(name)", order: { col: "created_at" } },
      columns: [{ key: "networks.name", label: "Network" }, { key: "service_name", label: "Service" }, { key: "advertiser_price_per_1000", label: "Advertiser", kind: "money" }, { key: "worker_reward_per_1000", label: "Worker pool", kind: "money" }, { key: "platform_commission_per_1000", label: "AL Task", kind: "money" }], rowKey: "id", emptyText: "No services configured." }] },
  { id: "support", slug: "support-tickets", title: "Support Tickets", summary: "Tickets created by Workers and Advertisers. Open the section to filter, reply, assign, prioritise and review the audit history.", viewAny: ["support.view"],
    panels: [] },
  { id: "announcements", slug: "announcements", title: "Announcements", summary: "Create, schedule, publish and expire announcements, target audiences and groups, and follow delivery. Open the section to manage them.", viewAny: ["announcements.view"],
    panels: [] },
  { id: "guides", slug: "guides", title: "Guides", summary: "Create, edit, publish and archive Help Center guides and FAQ entries, manage categories and review version history. Open the section to manage them.", viewAny: ["guides.view"],
    panels: [] },
  { id: "rules", slug: "al-task-rules", title: "AL Task Rules", summary: "Draft, publish and version the platform rules. Published versions are immutable; important changes notify all users. Open the section to manage them.", viewAny: ["rules.view"],
    panels: [] },
  { id: "analytics", slug: "analytics-revenue", title: "Analytics & Revenue", summary: "Totals computed by the database from real records.", viewAny: ["analytics.view"], panels: [] },
  { id: "notifications", slug: "notification-management", title: "Notification Management", summary: "Recent notifications created by the system.", viewAny: ["notifications.view"], scopeNote: "Broadcast / scheduled notifications belong to a later phase. System notifications (verification, reviews, wallet) are created by the database functions.",
    panels: [{ id: "notifications", title: "Recent notifications", source: { kind: "table", table: "notifications", select: "id,notification_type,title,is_read,created_at", order: { col: "created_at" } },
      columns: [{ key: "created_at", label: "When", kind: "date" }, { key: "notification_type", label: "Type", kind: "badge" }, { key: "title", label: "Title" }, { key: "is_read", label: "Read", kind: "bool" }], rowKey: "id", emptyText: "No notifications yet." }] },
  { id: "settings", slug: "website-settings", title: "Website Settings", summary: "Manage platform identity, support details, public metadata, maintenance and site-wide notices.", viewAny: ["settings.view", "settings.manage"],
    headerActions: [{ id: "website-configuration-save", label: "Save website settings", tone: "primary" }],
    panels: [{ id: "settings", title: "Configuration records", source: { kind: "table", table: "site_settings", select: "key,description,is_public,updated_at", order: { col: "key", asc: true } },
      columns: [{ key: "key", label: "Setting" }, { key: "description", label: "Purpose" }, { key: "is_public", label: "Public", kind: "bool" }, { key: "updated_at", label: "Updated", kind: "date" }],
      rowKey: "key", emptyText: "Website settings are being initialised." }] },
  { id: "security", slug: "admin-security", title: "Admin Security & Activity Logs", summary: "Admin membership, role permissions and the append-only record of privileged changes.", viewAny: ["admin_security.view"],
    scopeNote: "Role assignment and permission changes require a recorded reason. Only a current Super Admin can change permission maps, create/delete custom roles, or review Admin sessions. Session review is read-only; tokens are never displayed. Super Admin permissions are immutable, self-assignment is blocked, and the last Super Admin cannot be removed.",
    panels: [
      { id: "admins", title: "Admin membership", source: { kind: "table", table: "admin_user_roles", select: "user_id,created_at,admin_roles(code,name),profiles:user_id(username)", order: { col: "created_at" } },
        headerActions: [
          { id: "admin-role-assign", label: "Assign role", tone: "primary" },
          { id: "admin-role-revoke", label: "Revoke role", tone: "danger" },
        ],
        columns: [{ key: "profiles.username", label: "User" }, { key: "admin_roles.code", label: "Role", kind: "badge" }, { key: "created_at", label: "Since", kind: "date" }, { key: "user_id", label: "User id", kind: "id" }], rowKey: "user_id", emptyText: "No Admin roles are assigned." },
      { id: "roles", title: "Roles & permission controls", note: "Custom roles start with zero permissions. The Super Admin permission set is fixed. Permission changes are checked again by the database.", source: { kind: "table", table: "admin_roles", select: "id,code,name,description,is_system,created_at", order: { col: "created_at", asc: true } },
        headerActions: [{ id: "admin-role-create", label: "Create custom role", tone: "primary" }],
        columns: [{ key: "name", label: "Role" }, { key: "code", label: "Role code", kind: "badge" }, { key: "description", label: "Description" }, { key: "is_system", label: "System role", kind: "bool" }, { key: "created_at", label: "Created", kind: "date" }],
        rowKey: "id", rowActions: [{ id: "admin-role-set-permission", label: "Set permission" }, { id: "admin-role-delete-custom", label: "Delete custom role", tone: "danger", when: { key: "is_system", in: ["false"] } }], emptyText: "The role catalogue is empty." },
      { id: "role-permissions", title: "Current role permissions", source: { kind: "table", table: "admin_role_permissions", select: "role_id,permission_id,created_at,admin_roles(code,name),admin_permissions(code,section)", order: { col: "created_at", asc: true } },
        columns: [{ key: "admin_roles.name", label: "Role" }, { key: "admin_roles.code", label: "Role code", kind: "badge" }, { key: "admin_permissions.code", label: "Permission" }, { key: "admin_permissions.section", label: "Section" }, { key: "created_at", label: "Granted", kind: "date" }],
        rowKey: "role_id", emptyText: "No explicit role permissions have been assigned." },
      { id: "permission-catalogue", title: "Permission catalogue", source: { kind: "table", table: "admin_permissions", select: "code,section,description", order: { col: "section", asc: true } },
        columns: [{ key: "section", label: "Section", kind: "badge" }, { key: "code", label: "Permission code" }, { key: "description", label: "Purpose" }],
        rowKey: "code", emptyText: "No permissions are registered." },
      { id: "activity", title: "Admin activity log", note: "Chronological record of privileged platform actions. Sensitive request metadata and full before/after snapshots are not shown in this overview.", source: { kind: "table", table: "admin_activity_logs", select: "id,created_at,admin_user_id,admin_role_codes,action,target_entity_type,target_entity_id", order: { col: "created_at" } },
        columns: [{ key: "created_at", label: "When", kind: "date" }, { key: "admin_user_id", label: "Admin", kind: "id" }, { key: "admin_role_codes", label: "Admin roles" }, { key: "action", label: "Action", kind: "badge" }, { key: "target_entity_type", label: "Entity" }, { key: "target_entity_id", label: "Entity id", kind: "id" }], rowKey: "id", emptyText: "No Admin activity yet." },
      { id: "role-history", title: "Role & permission change history", note: "Reasons and concise before/after summaries are shown. Raw request metadata, IP addresses and full row snapshots are not exposed here.", source: { kind: "table", table: "admin_security_role_audit_view", select: "id,created_at,admin_user_id,admin_role_codes,action,target_entity_type,target_entity_id,change_reason,before_summary,after_summary", order: { col: "created_at" } },
        columns: [{ key: "created_at", label: "When", kind: "date" }, { key: "admin_user_id", label: "Admin", kind: "id" }, { key: "admin_role_codes", label: "Admin roles" }, { key: "action", label: "Action", kind: "badge" }, { key: "target_entity_type", label: "Entity" }, { key: "target_entity_id", label: "Entity id", kind: "id" }, { key: "change_reason", label: "Reason" }, { key: "before_summary", label: "Before", kind: "json" }, { key: "after_summary", label: "After", kind: "json" }], rowKey: "id", emptyText: "No role or permission changes have been recorded." }] },

  {
    id: "account-appeals", slug: "account-appeals", title: "Account Appeals & Trust",
    summary: "Human review for appeals, confidential account reports and restrictions. Reports never trigger automatic bans.",
    viewAny: ["trust_appeals.view", "trust_reports.view"],
    scopeNote: "Review evidence and account history before deciding. Report volume is context only; account status changes require a separate human action.",
    panels: [{
      id: "appeals", title: "Appeal queue",
      source: { kind: "rpc", fn: "trust_admin_list_appeals", args: { p_status: "status", p_type: "type", p_search: "search", p_limit: "limit", p_offset: "offset" } },
      columns: [
        { key: "created_at", label: "Submitted", kind: "date" },
        { key: "username", label: "User" },
        { key: "target_label", label: "Target" },
        { key: "appeal_type", label: "Appeal type", kind: "badge" },
        { key: "status", label: "Status", kind: "badge" },
        { key: "account_status", label: "Account", kind: "badge" },
        { key: "reviewer_name", label: "Assigned reviewer" }
      ],
      filters: [...STATUS(["pending", "in_review", "approved", "rejected", "withdrawn"]), SEARCH],
      rowKey: "appeal_id", emptyText: "There are no appeals matching these filters."
    }]
  },
  { id: "email-infrastructure", slug: "email-infrastructure", title: "Email Infrastructure", summary: "Review the server-side SMTP transport, verify the connection, and send a controlled test message.", viewAny: ["email.smtp_manage"], panels: [] },
  { id: "integrations", slug: "integrations", title: "Integration Health", summary: "Check live Supabase services, private Storage access, SMTP transport and approved public API connections.", viewAny: ["email.smtp_manage"], panels: [] },
  { id: "background-jobs", slug: "background-jobs", title: "Background Jobs & Recovery", summary: "Live queue, lease and retry health. Job payloads, worker identities and private file paths are never shown.", viewAny: ["background_jobs.view"], panels: [] },
];

export const sectionBySlug = (slug: string): Section | undefined => SECTIONS.find((s) => s.slug === slug);
export const sectionById = (id: string): Section | undefined => SECTIONS.find((s) => s.id === id);
export const ALL_VIEW_PERMISSIONS: readonly string[] = [...new Set(SECTIONS.flatMap((s) => s.viewAny))];

/** Value at a dotted path ("profiles.username"), tolerant of arrays from joined selects. */
export function cell(row: Record<string, unknown>, path: string): unknown {
  let v: unknown = row;
  for (const k of path.split(".")) {
    if (Array.isArray(v)) v = v[0];
    if (v === null || v === undefined || typeof v !== "object") return null;
    v = (v as Record<string, unknown>)[k];
  }
  return Array.isArray(v) ? v[0] ?? null : v ?? null;
}
