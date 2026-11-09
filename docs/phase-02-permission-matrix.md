# AL Task — Phase 02 Permission Matrix (table by table)

Generated from the privileges of a database built from the 10 migrations (scratch PostgreSQL 16 with a stub of Supabase roles — **not** the hosted project). `table` = privilege on the whole table; `cols: …` = column-level privilege only; `—` = none. For `authenticated`, every privilege is additionally gated by RLS policies (see `rls-policy-matrix.md`). `service_role` bypasses RLS, so these privileges and the triggers are its only protection.

| Table | authenticated SELECT | authenticated INSERT | authenticated UPDATE | authenticated DELETE | service_role SELECT | service_role INSERT | service_role UPDATE | service_role DELETE | Changes must go through an RPC / trusted path? |
|---|---|---|---|---|---|---|---|---|---|
| `achievement_definitions` | table | table | table | — | table | — | — | — | Direct, own-row / admin RLS policy. |
| `admin_activity_logs` | table | — | — | — | table | — | — | — | **Yes**: `private.log_admin_activity` (append-only). |
| `admin_permissions` | table | — | — | — | table | — | — | — | Migration-seeded; no write path. |
| `admin_role_permissions` | table | cols: role_id,permission_id | — | table | table | — | — | — | Direct, **Super Admin only** policy. |
| `admin_roles` | table | cols: code,name,description | cols: name,description | table | table | — | — | — | Direct, admin policy (`admin_security.manage`). |
| `admin_user_roles` | table | — | — | — | table | — | — | — | **Yes**: `admin_assign_role` / `admin_revoke_role`. |
| `announcement_reads` | table | cols: announcement_id,user_id | — | — | table | — | — | — | Direct, own-row / admin RLS policy. |
| `announcements` | table | table | table | table | table | — | — | — | Direct, own-row / admin RLS policy. |
| `campaign_targeting` | table | — | — | — | table | — | — | — | **Yes**: `launch_campaign`. |
| `campaigns` | table | — | — | — | table | — | — | — | **Yes**: `launch_campaign`, `submit_task`, `cancel_campaign`, `admin_cancel_campaign`, `report_task_issue`. |
| `deposit_requests` | table | — | — | — | table | — | — | — | **Yes**: `create_deposit_request`, `admin_review_deposit`. |
| `exchange_rate_quotes` | table | — | — | — | table | table | — | — | `service_role` INSERT only; immutable. |
| `guide_categories` | table | table | table | table | table | — | — | — | Direct, own-row / admin RLS policy. |
| `guides` | table | table | table | table | table | — | — | — | Direct, own-row / admin RLS policy. |
| `network_account_evidence` | table | — | — | — | table | — | — | — | **Yes**: `record_network_account_evidence` (service_role or admin); append-only. |
| `network_account_verification_attempts` | table | — | — | — | table | cols: request_id,screenshot_path,result,failure_reason | — | — | `service_role` INSERT; trigger does the bookkeeping; append-only. |
| `network_account_verification_requests` | cols: id,user_network_account_id,user_id,expires_at,statu… | — | — | — | table | cols: user_network_account_id,user_id,code_hash,expires_at | — | — | Created by `service_role` (INSERT); status changes only via attempt trigger / `admin_review_verification` / `unlink_network_account`. |
| `networks` | table | table | table | — | table | — | — | — | Direct, admin policy (`networks.manage`). |
| `notifications` | table | table | cols: is_read,read_at | — | table | — | — | — | Direct, own-row / admin RLS policy. |
| `payment_methods` | table | table | table | — | table | — | — | — | Direct, admin policy (`payment_methods.manage`). |
| `platform_rule_versions` | table | table | table | — | table | — | — | — | Direct, own-row / admin RLS policy. |
| `platform_rules` | table | table | table | — | table | — | — | — | Direct, own-row / admin RLS policy. |
| `pro_campaign_details` | table | — | cols: category,title,description,proof_requirements,revie… | — | table | — | — | — | Content columns: admin policy; `network_id` immutable. Pro launch function deferred (A-13). |
| `profiles` | table | — | cols: username,country,country_code,city,gender,postcode,… | — | table | — | — | — | Self-service columns directly (RLS). `account_status`: `admin_set_account_status`. Row created by the signup trigger. |
| `service_instruction_templates` | cols: id,service_id,title,instructions,version,is_active,… | — | — | — | table | — | — | — | **Yes**: `admin_save_instruction_template` (immutable revisions). |
| `services` | table | table | table | — | table | — | — | — | Direct, admin policy (`services.manage`). |
| `site_settings` | table | table | table | table | table | — | — | — | Direct, own-row / admin RLS policy. |
| `support_messages` | table | cols: ticket_id,sender_id,sender_type,body | — | — | table | — | — | — | Direct, own-row / admin RLS policy. |
| `support_tickets` | table | cols: user_id,panel_role,subject | cols: status | — | table | — | — | — | Direct, own-row / admin RLS policy. |
| `task_issue_reports` | table | — | cols: review_status,reviewed_by,reviewed_at | — | table | — | — | — | **Yes**: `report_task_issue`; admin may update review fields. |
| `task_reservations` | table | — | — | — | table | — | — | — | **Yes**: `reserve_task`, `submit_task`, `release_expired_reservations`, campaign close paths. |
| `task_reviews` | table | — | — | — | table | — | — | — | **Yes**: `complete_automatic_review`, `admin_review_submission`; append-only. |
| `task_submissions` | table | — | — | — | table | — | — | — | **Yes**: `submit_task`, then review functions. |
| `user_achievements` | table | — | — | — | table | — | — | — | Direct, own-row / admin RLS policy. |
| `user_network_accounts` | table | — | — | — | table | — | — | — | **Yes**: `submit_network_account`, `unlink_network_account`, `admin_review_verification`, verification-attempt trigger. |
| `user_roles` | table | — | — | — | table | — | — | — | Signup trigger only (no API write). |
| `wallet_transactions` | table | — | — | — | table | — | — | — | **Yes**: only `private.apply_wallet_transaction`; append-only. |
| `wallets` | table | — | — | — | table | — | — | — | **Yes**: only `private.apply_wallet_transaction` (guard trigger). |
| `withdrawal_requests` | table | — | — | — | table | — | — | — | **Yes**: `request_withdrawal`, `admin_complete_withdrawal`, `admin_reject_withdrawal`. |

`TRUNCATE`, `REFERENCES` and `TRIGGER` are held by no API role on any table. Sequences: no API role holds any (the schema has no serial columns).

## SECURITY DEFINER functions: executors

| Function | Schema | EXECUTE by authenticated | EXECUTE by service_role | search_path |
|---|---|---|---|---|
| `admin_adjust_wallet` | public | yes | no | `search_path=""` |
| `admin_analytics_summary` | public | yes | no | `search_path=""` |
| `admin_assign_role` | public | yes | no | `search_path=""` |
| `admin_cancel_campaign` | public | yes | no | `search_path=""` |
| `admin_complete_withdrawal` | public | yes | no | `search_path=""` |
| `admin_reject_withdrawal` | public | yes | no | `search_path=""` |
| `admin_review_deposit` | public | yes | no | `search_path=""` |
| `admin_review_submission` | public | yes | no | `search_path=""` |
| `admin_review_verification` | public | yes | no | `search_path=""` |
| `admin_revoke_role` | public | yes | no | `search_path=""` |
| `admin_save_instruction_template` | public | yes | no | `search_path=""` |
| `admin_set_account_status` | public | yes | no | `search_path=""` |
| `cancel_campaign` | public | yes | no | `search_path=""` |
| `complete_automatic_review` | public | no | yes | `search_path=""` |
| `create_deposit_request` | public | yes | no | `search_path=""` |
| `get_available_tasks` | public | yes | no | `search_path=""` |
| `get_my_tasks` | public | yes | no | `search_path=""` |
| `launch_campaign` | public | yes | no | `search_path=""` |
| `record_network_account_evidence` | public | yes | yes | `search_path=""` |
| `release_expired_reservations` | public | no | yes | `search_path=""` |
| `report_task_issue` | public | yes | no | `search_path=""` |
| `request_withdrawal` | public | yes | no | `search_path=""` |
| `reserve_task` | public | yes | no | `search_path=""` |
| `submit_network_account` | public | yes | no | `search_path=""` |
| `submit_task` | public | yes | no | `search_path=""` |
| `unlink_network_account` | public | yes | no | `search_path=""` |
| `admin_role_codes` | private | no | no | `search_path=""` |
| `apply_wallet_transaction` | private | no | no | `search_path=""` |
| `audit_admin_change` | private | no | no | `search_path=""` |
| `award_achievements` | private | no | no | `search_path=""` |
| `check_closed_campaign_reservations` | private | no | no | `search_path=""` |
| `check_submission_count_consistent` | private | no | no | `search_path=""` |
| `close_campaign` | private | no | no | `search_path=""` |
| `create_notification` | private | no | no | `search_path=""` |
| `enforce_reservation_capacity` | private | no | no | `search_path=""` |
| `finalize_submission` | private | no | no | `search_path=""` |
| `guard_campaign_immutability` | private | no | no | `search_path=""` |
| `guard_network_account_update` | private | no | no | `search_path=""` |
| `guard_pro_campaign_details` | private | no | no | `search_path=""` |
| `guard_reservation_update` | private | no | no | `search_path=""` |
| `guard_submission_reservation` | private | no | no | `search_path=""` |
| `guard_submission_review_mode` | private | no | no | `search_path=""` |
| `handle_new_user` | private | no | no | `search_path=""` |
| `has_admin_permission` | private | yes | no | `search_path=""` |
| `has_any_admin_permission` | private | yes | no | `search_path=""` |
| `is_account_active` | private | no | no | `search_path=""` |
| `is_admin` | private | yes | no | `search_path=""` |
| `is_super_admin` | private | yes | no | `search_path=""` |
| `log_admin_activity` | private | no | no | `search_path=""` |
| `network_account_evidence_before_insert` | private | no | no | `search_path=""` |
| `notify_account_status_change` | private | no | no | `search_path=""` |
| `support_message_after_insert` | private | no | no | `search_path=""` |
| `support_message_before_insert` | private | no | no | `search_path=""` |
| `sync_published_rule_version` | private | no | no | `search_path=""` |
| `verification_attempt_before_insert` | private | no | no | `search_path=""` |

`authenticated` can execute five private helpers that RLS policies and a column default need (`is_admin`, `has_admin_permission`, `has_any_admin_permission`, `is_super_admin`, `generate_code`); those are not SECURITY DEFINER-writing functions. Trigger functions are not callable by any API role: PostgreSQL checks EXECUTE on a trigger function only when the trigger is created, so triggers fire for every writer regardless of EXECUTE grants.


## Notes on the matrix (final sign-off)

- **Future objects:** `service_role` has no default privileges on new tables, sequences or functions; new functions in `public`/`private` get no EXECUTE for PUBLIC, `anon`, `authenticated` or `service_role` (global default-ACL revoke; schema `extensions` is the one documented exception). Every exposed function needs an explicit GRANT.
- **Trusted automatic functions** (`complete_automatic_review`, `release_expired_reservations`): EXECUTE for `service_role` only **and** an internal `auth.role() = 'service_role'` check, so a mistaken GRANT does not expose them.
- **`network_account_verification_requests.code_hash`:** `anon` / `authenticated`: no SELECT on the column; `service_role`: SELECT (it has SELECT on all tables); nobody has UPDATE through the API.
- The "Changes must go through an RPC / trusted path?" column is hand-written from the migrations; all privilege columns are generated from the catalog of the scratch database (PostgreSQL 16.15 with stubbed Supabase roles, not Supabase).
