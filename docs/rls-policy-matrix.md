# AL Task — RLS Policy Matrix (Phase 02)

Generated from the live catalog of a database built from the 10 migrations in this package (**39 tables, 99 policies**; scratch PostgreSQL 16, not Supabase). RLS is enabled on every table; `anon` has **no** privileges anywhere; every policy targets `authenticated` only. `service_role` bypasses RLS, so its protection is **table privileges + triggers**, documented in `docs/phase-02-permission-matrix.md`.

- A policy name ending `_own` = the caller's own rows (`auth.uid()`); `_admin`, or any name for an admin-writable table = requires a specific **admin permission** (`private.has_admin_permission(...)`), never a blanket "is admin".
- `—` = **no direct table path** for `authenticated`. That write happens only through a `SECURITY DEFINER` RPC (list below) or a trusted trigger.
- Column grants (last column) restrict which columns a user may write; table-level INSERT/UPDATE grants are only given to admin-managed tables and are still gated by policy.

| Table | SELECT | INSERT | UPDATE | DELETE | Column-level write grants (authenticated) |
|---|---|---|---|---|---|
| `achievement_definitions` | `ad_select` | `ad_insert` | `ad_update` | — | — |
| `admin_activity_logs` | `admin_activity_logs_select` | — | — | — | — |
| `admin_permissions` | `admin_permissions_select` | — | — | — | — |
| `admin_role_permissions` | `admin_role_permissions_select` | `admin_role_permissions_insert` | — | `admin_role_permissions_delete` | insert(role_id,permission_id) |
| `admin_roles` | `admin_roles_select` | `admin_roles_insert` | `admin_roles_update` | `admin_roles_delete` | insert(code,name,description); update(name,description) |
| `admin_user_roles` | `admin_user_roles_select_admin`<br>`admin_user_roles_select_own` | — | — | — | — |
| `announcement_reads` | `ar_select_own` | `ar_insert_own` | — | — | insert(announcement_id,user_id) |
| `announcements` | `a_select` | `a_insert` | `a_update` | `a_delete` | — |
| `campaign_targeting` | `ct_select` | — | — | — | — |
| `campaigns` | `campaigns_select_admin`<br>`campaigns_select_own` | — | — | — | — |
| `deposit_requests` | `dr_select_admin`<br>`dr_select_own` | — | — | — | — |
| `exchange_rate_quotes` | `erq_select_admin`<br>`erq_select_own` | — | — | — | — |
| `guide_categories` | `gc_select` | `gc_insert` | `gc_update` | `gc_delete` | — |
| `guides` | `g_select` | `g_insert` | `g_update` | `g_delete` | — |
| `network_account_evidence` | `nae_select_admin`<br>`nae_select_own` | — | — | — | — |
| `network_account_verification_attempts` | `navat_select_admin`<br>`navat_select_own` | — | — | — | — |
| `network_account_verification_requests` | `navr_select_admin`<br>`navr_select_own` | — | — | — | — |
| `networks` | `networks_select` | `networks_insert` | `networks_update` | — | — |
| `notifications` | `n_select_admin`<br>`n_select_own` | `n_insert_admin` | `n_update_own` | — | update(is_read,read_at) |
| `payment_methods` | `pm_select` | `pm_insert` | `pm_update` | — | — |
| `platform_rule_versions` | `prv_select` | `prv_insert` | `prv_update` | — | — |
| `platform_rules` | `pr_select` | `pr_insert` | `pr_update` | — | — |
| `pro_campaign_details` | `pcd_select` | — | `pcd_update` | — | update(category,title,description,proof_requirements,review_guidelines) |
| `profiles` | `profiles_select_admin`<br>`profiles_select_own` | — | `profiles_update_own` | — | update(username,country,country_code,city,gender,postcode,primary_device,hobby,date_of_birth,occupation,preferred_language,avatar_url) |
| `service_instruction_templates` | `sit_select` | — | — | — | — |
| `services` | `services_select` | `services_insert` | `services_update` | — | — |
| `site_settings` | `ss_select` | `ss_insert` | `ss_update` | `ss_delete` | — |
| `support_messages` | `sm_select_admin`<br>`sm_select_own` | `sm_insert_admin`<br>`sm_insert_user` | — | — | insert(ticket_id,sender_id,sender_type,body) |
| `support_tickets` | `st_select_admin`<br>`st_select_own` | `st_insert_own` | `st_close_own`<br>`st_update_admin` | — | insert(user_id,panel_role,subject); update(status) |
| `task_issue_reports` | `tir_select_admin`<br>`tir_select_own` | — | `tir_update_admin` | — | update(review_status,reviewed_by,reviewed_at) |
| `task_reservations` | `tr_select_admin`<br>`tr_select_own` | — | — | — | — |
| `task_reviews` | `trv_select` | — | — | — | — |
| `task_submissions` | `ts_select_admin`<br>`ts_select_own` | — | — | — | — |
| `user_achievements` | `ua_select_admin`<br>`ua_select_own` | — | — | — | — |
| `user_network_accounts` | `una_select_admin`<br>`una_select_own` | — | — | — | — |
| `user_roles` | `user_roles_select_admin`<br>`user_roles_select_own` | — | — | — | — |
| `wallet_transactions` | `wt_select_admin`<br>`wt_select_own` | — | — | — | — |
| `wallets` | `wallets_select_admin`<br>`wallets_select_own` | — | — | — | — |
| `withdrawal_requests` | `wr_select_admin`<br>`wr_select_own` | — | — | — | — |

## Who can do what

| Actor | Direct database access |
|---|---|
| `anon` | Nothing: no table, column, sequence or function privileges. |
| `authenticated` (worker/advertiser) | Read **own** profile, roles, wallet, ledger, deposits, withdrawals, quotes, campaigns (advertiser), reservations/submissions/reviews (worker), notifications, tickets, achievements, network accounts and their verification evidence. Edit own profile fields (never `account_status`/`id`), mark own notifications read, open/close own tickets, post own ticket messages, record announcement reads. Read the enabled network/service catalogue, published guides, announcements, current rules and public settings. Workers never read `campaigns` directly; they use `get_available_tasks()` / `get_my_tasks()`. |
| `authenticated` (admin) | Everything above plus exactly what the held permission allows. State changes go through the RPCs below. Editing which permissions a role has is Super-Admin only. |
| `service_role` | Trusted server. Bypasses RLS, therefore **least privilege**: SELECT on every table; INSERT only on `exchange_rate_quotes`, `network_account_verification_requests` (4 columns) and `network_account_verification_attempts` (4 columns); no UPDATE / DELETE / TRUNCATE anywhere; EXECUTE on exactly three RPCs (below). It **can read** `network_account_verification_requests.code_hash` (SELECT on all tables; `anon`/`authenticated` cannot) but cannot update that table. Append-only, ledger, capacity and status-machine triggers still apply to it. |

## RPC functions (public schema, 26)

| Function | Executable by (actual EXECUTE grants) | Purpose |
|---|---|---|
| `admin_adjust_wallet` | authenticated | RPC (admin: wallets.adjust): idempotent audited balance adjustment. |
| `admin_analytics_summary` | authenticated | RPC (admin: analytics.view): aggregate counts and sums computed live from transactional tables. |
| `admin_assign_role` | authenticated | RPC (admin: admin_security.manage): assign an admin role. Only a Super Admin may assign super_admin. |
| `admin_cancel_campaign` | authenticated | RPC (admin: campaigns.manage): cancel any campaign. No refund. |
| `admin_complete_withdrawal` | authenticated | RPC (admin: withdrawals.process): records payout hash and clears the reserved hold. |
| `admin_reject_withdrawal` | authenticated | RPC (admin: withdrawals.process): returns held funds minus the fixed $1 penalty. |
| `admin_review_deposit` | authenticated | RPC (admin: deposits.review): approve (credits wallet) or reject. Cannot review own request. |
| `admin_review_submission` | authenticated | RPC (admin: task_reviews.review): manual review of Pending (Pro) submissions. |
| `admin_review_verification` | authenticated | RPC (admin: verification.review): manual verification decision after 3 failed automatic attempts. |
| `admin_revoke_role` | authenticated | RPC (admin: admin_security.manage): revoke an admin role. The last Super Admin cannot be removed. |
| `admin_save_instruction_template` | authenticated | RPC (admin: services.manage): saves an instruction template as a NEW immutable revision and makes it the current one. Launched campaigns are unaffected. |
| `admin_set_account_status` | authenticated | RPC (admin: users.manage): change a user account status. |
| `cancel_campaign` | authenticated | RPC (authenticated): cancel own campaign. No refund. Cancels active reservations. |
| `complete_automatic_review` | service_role | RPC (service_role only: EXECUTE grant + in-function auth.role() check): automatic review outcome for In Queue submissions. |
| `create_deposit_request` | authenticated | RPC (authenticated): create a pending deposit request; TRX requires a valid unexpired quote. |
| `get_available_tasks` | authenticated | RPC (authenticated): worker task list. Targeted matches first; everyone eligible sees tasks immediately. |
| `get_my_tasks` | authenticated | RPC (authenticated): My Tasks with the five user-visible statuses. |
| `launch_campaign` | authenticated | RPC (authenticated): atomically charges the full cost, snapshots prices + instructions, creates the campaign. Idempotent on p_request_id. |
| `record_network_account_evidence` | authenticated, service_role | RPC (service_role or admin: verification.review): records trusted verification evidence; derives identity match and required post count. Never callable by workers. |
| `release_expired_reservations` | service_role | RPC (service_role only: EXECUTE grant + in-function auth.role() check): releases expired reservations. |
| `report_task_issue` | authenticated | RPC (authenticated): internal issue report; 10 distinct reporters remove the campaign (no refund). |
| `request_withdrawal` | authenticated | RPC (authenticated): validates minimum on gross amount, holds funds, stores gross/fee/net. |
| `reserve_task` | authenticated | RPC (authenticated): start a 30-minute In Progress reservation (one active per worker). Holds one slot under a campaign row lock; never exceeds capacity. |
| `submit_network_account` | authenticated | RPC (authenticated): link a network account; normalizes identifier for global duplicate protection. |
| `submit_task` | authenticated | RPC (authenticated): submit proof (screenshot path mandatory, note optional). Consumes a slot exactly once; completes the campaign when full and cancels leftover reservations (campaign_completed). |
| `unlink_network_account` | authenticated | RPC (authenticated): unlink own network account. |

All of them pin `search_path = ''`, fully qualify objects and take the actor from `auth.uid()`. EXECUTE was revoked from `PUBLIC`/`anon`/`service_role` and granted back explicitly, so the column above is the real grant (generated from `has_function_privilege`). Admin RPCs are executable by any signed-in user but start with `private.require_admin_permission(...)` and raise `42501` otherwise. `complete_automatic_review` and `release_expired_reservations` are protected twice: EXECUTE for `service_role` only **and** an in-function `auth.role() = 'service_role'` check. Future functions get no automatic EXECUTE for anyone but the owner (global default-ACL revoke). `record_network_account_evidence` is executable by `authenticated` and `service_role`; it accepts `service_role` (JWT role claim) or an admin with `verification.review`, and refuses everyone else, including workers.


## Security review notes (final sign-off)

- **service_role** is no longer `ALL`: see `phase-02-permission-matrix.md` (generated from `has_table_privilege` / `has_function_privilege`). Direct service_role writes to campaigns, reservations, submissions, reviews, wallets, ledger, deposits, withdrawals, account status, evidence and admin tables fail with `42501`; asserted by tests 11 and 12.
- **Future functions:** the global default-ACL revoke means a new function is executable by its owner only; schema `extensions` is the single documented exception (architecture §14.1). Asserted from `pg_default_acl` and with probe objects (test 12).
- **Sensitive automatic functions** have both an EXECUTE restriction and an internal `auth.role() = 'service_role'` check (architecture §14.2).
- **`code_hash`:** unreadable for `anon` / `authenticated`, readable for `service_role` (by design).
- **Database guards that bind every writer** (not only service_role): campaign `submitted_count`/status machine, reservation lifecycle and capacity, submission needs an active reservation, verified needs evidence, append-only tables, ledger guard.
- **Still open:** Storage bucket policies for screenshot ownership (later phase); real Supabase default-privilege behaviour was **mimicked**, not observed.
