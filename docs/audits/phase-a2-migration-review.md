# Phase A.2 — Database Migration Audit & Safe Schema Preparation

**Audit date:** 26 December 2026  
**Repository:** `mdleyon511-cpu/al-task`  
**Audited ref:** `main` at `b99b75659c4c8a8b1997136f7ff72f5890cb8178`  
**Target:** Supabase Staging `hxidwconbmcspqvjxhti`  
**Decision:** **NO MIGRATION APPLY — static audit only**

## 1. Executive summary

This review fetched and inspected all **45 migration files not yet represented as applied in the Staging migration history**, and all **23 SQL rollback files** in the repository.

The repository contains 50 migration files. The five already present in Staging are the original foundation, profile/admin, network/service, network-account, and wallet/payment migrations. No additional migration was applied during this A.2 review. Production was not queried for writes and was not modified.

The following blockers prevent a safe migration rollout:

1. **Migration-history version drift:** repository filenames use versions `20261105120100` through `20261105120500`, while Staging records the five corresponding names with versions `20261225154909`, `20261225154911`, `20261225154931`, `20261225154932`, and `20261225154934`. A normal migration push could treat the repository files as unapplied. The SQL content and resulting schema must be reconciled before any push/repair.
2. **No public RLS policies yet:** Staging has 19 public tables, RLS enabled on all 19, and zero public policies. This is not a usable or launch-ready database. The `rls_auto_enable()` event trigger enables RLS on future tables; it does not create row policies.
3. **Financial code is mixed into otherwise general migrations:** the base business-function and grants migrations expose deposit, withdrawal, wallet adjustment/review, and other financial RPC paths. The Phase 06/Phase 19.2 Pro-campaign approval code debits an advertiser wallet. Those scripts must not be applied unchanged.
4. **Background automation migrations activate work:** Phase 16.3 enables notification/announcement/email jobs; Phase 16.4 enables four more job types and enqueues bootstrap runs. These are operational activations, not merely table creation.
5. **Rollback coverage is incomplete:** 23 rollback scripts cover selected single phases or grouped phases; the base migrations, Phase 10–13, and Phase 19.2 have no corresponding rollback file. Several existing rollback scripts intentionally discard history or stop when rows/history exist.

**Conclusion:** A.2 produced a static migration inventory, risk classification, dependency plan, and pre/post-check plan. It does **not** authorize executing migrations. A.1's GitHub/reviewer/environment/credential gates remain owner-controlled and are not represented as complete by this report.

## 2. Staging baseline (read-only evidence)

The baseline below was re-queried through Supabase tools during this review.

| Check | Staging result |
|---|---:|
| Supabase project status | `ACTIVE_HEALTHY` |
| Repository migration files | 50 |
| Staging migration-history entries | 5 |
| Public base tables | 19 |
| Public tables with RLS enabled | 19 |
| Public RLS policies | 0 |
| Auth users | 0 |
| Profiles | 0 |
| Admin roles | 4 |
| Admin permissions | 43 |
| Admin role-permission links | 77 |
| Admin user-role assignments | 0 |
| Network catalogue rows | 0 |
| Wallet/payment/deposit/withdrawal tables already present | 3 |

The three already-present financial tables are empty in this staging baseline. This does not make their RPCs or user-facing flows safe to enable.

### 2.1 Migration-history mismatch

| Applied Staging version | Recorded name | Repository filename version |
|---|---|---|
| `20261225154909` | `foundation_schemas_enums` | `20261105120100` |
| `20261225154911` | `profiles_roles_admin` | `20261105120200` |
| `20261225154931` | `networks_services` | `20261105120300` |
| `20261225154932` | `network_accounts` | `20261105120400` |
| `20261225154934` | `wallet_payments` | `20261105120500` |

The recorded names are similar to the repository filenames, but name similarity is not proof that the SQL applied remotely is byte-for-byte or semantically identical. Do not run `supabase db push`, `apply_migration`, migration repair, or edit migration history until the five applied changes have been compared against the live schema and the actual applied SQL. Do not “fix” this by blindly inserting or deleting rows from `supabase_migrations.schema_migrations`.

## 3. Review method and limitations

- Enumerated all files in `supabase/migrations/` and `supabase/rollback/` from the audited `main` commit.
- Fetched and reviewed the contents of all 45 remaining migration files and all 23 rollback files.
- Screened object creation, policy/grant changes, function declarations, `SECURITY DEFINER` / `SECURITY INVOKER`, destructive DDL/DML, Storage references, seed/permission writes, background-job activation, and finance-related dependencies.
- Inspected the sensitive functions in the base business-function migration, Phase 14.4 admin-role migration, Phase 16.1/16.3/16.4 job activation, and Phase 19.2 Pro-campaign review migration more closely.
- Re-queried Staging migration history, tables, RLS state, and row counts.

**Not performed:** no DDL, DML, migration application, seed execution, Storage upload, email send, cron invocation, job enqueue, wallet operation, or Production change. No disposable local PostgreSQL clone of the Staging baseline was available in this tool session, so this is a source-level review, not an executed SQL syntax/integration validation. A scratch-database replay remains a required pre-deployment gate.

## 4. Migration-by-migration review

Risk labels:
- **BLOCK** — do not apply unchanged; either contains financial operation code, activates external/background behavior, or lacks required controls.
- **REVIEW** — potentially appropriate after dependency, policy, privilege, and scratch replay checks.
- **CONDITIONAL** — limited/additive scope, still requires prechecks and access-control review.

| # | Migration file | Main effect / dependencies | Risk | Rollback |
|---:|---|---|---|---|
| 1 | `20261105120600_campaigns_tasks.sql` | Campaign, targeting, Pro details, task reservation/submission/review/report tables and integrity triggers. Contains wallet/reward transaction references and campaign-slot accounting. Depends on foundation, profile, network, and wallet tables. | **BLOCK** — campaign/reward paths are finance-adjacent; isolate before any future apply. | None |
| 2 | `20261105120700_support_content_audit.sql` | Support, notifications, announcements, guides/rules, achievements, site settings, and admin audit tables; inserts baseline notification/achievement data. | **REVIEW** — broad schema, SECURITY DEFINER trigger helpers, no policies in this file; requires ownership rules. | None |
| 3 | `20261105120800_business_functions.sql` | Network account, campaign, task, deposit, withdrawal, wallet-admin, and role-management RPCs; 39 SECURITY DEFINER declarations screened. | **BLOCK** — includes financial RPCs such as deposit creation/review, withdrawal request/completion/rejection, wallet adjustment, and campaign billing helpers. Requires a separate non-financial extraction and function-level review. | None |
| 4 | `20261105120900_rls_policies_grants.sql` | Enables RLS and creates the base row policies/grants. Explicitly grants authenticated execution on financial RPCs and grants access to wallet/payment/deposit/withdrawal tables. | **BLOCK** — cannot apply unchanged; split out finance table privileges/policies and financial EXECUTE grants. | None |
| 5 | `20261105121000_analytics_views.sql` | Creates `network_catalog` view with `security_invoker=true`; admin analytics RPC reads campaign, reward, wallet, deposit, withdrawal, and support aggregates. | **BLOCK** — keep the non-financial view separate from financial analytics output; admin authorization and data minimization review required. | None |
| 6 | `20261117120000_phase05_network_account_management.sql` | Network-account event history, status management/list RPCs, and owner/admin select policies. Depends on network-account foundation. | **REVIEW** — append-only evidence/history behavior; inspect grants and data retention before applying. | Yes — drops event history table (data loss warning). |
| 7 | `20261124120000_phase06_tasks_campaigns_admin.sql` | Verification screenshots, campaign events, Pro campaign requests, task/verification/admin RPCs, rate-limit helper, permissions, and Storage policy changes. | **BLOCK** — `admin_review_pro_campaign_request` is wallet-charge coupled; do not enable approval path. Separate safe verification/task reads from campaign-charge path. | Yes — guarded; requires Phase 06 history/data checks. |
| 8 | `20261124120100_phase06_canonical_identifier.sql` | Private identifier decoding/normalization and backfill log; depends on existing account identifiers. | **CONDITIONAL** — data-transforming/backfill migration; compare before/after identifier samples in a disposable clone. | Yes — restores prior identifier function; run only after verified backup. |
| 9 | `20261124120200_phase06_storage.sql` | Creates private evidence/proof/deposit buckets and Storage read policies. | **BLOCK** — includes a deposit-proof bucket/policy; Storage bucket/object lifecycle and permissions must be reviewed. The Phase 06 rollback does not delete Storage buckets or files. | Partial — policy coverage only; buckets/files retained. |
| 10 | `20261201120000_phase07_support_status_enum.sql` | Adds support status enum values; prerequisite for Phase 07 helpdesk. | **CONDITIONAL** — additive enum change; dependent helpdesk version must be applied in order. | Group rollback only; inspect enum usage first. |
| 11 | `20261201120100_phase07_support_helpdesk.sql` | Support internal notes, attachments, ticket events, ticket RPCs, Admin permissions, and support audit transitions. | **REVIEW** — user-generated content and private attachments; test ownership, Admin access, transition guards, and idempotency. | Yes — Phase 07 grouped rollback; destructive schema rollback. |
| 12 | `20261201120200_phase07_support_storage.sql` | Adds private support attachment bucket and read policies. | **REVIEW** — Storage policy tests required; do not upload real support data during QA. | Group rollback; confirm bucket/object retention separately. |
| 13 | `20261208120000_phase08_notification_enums.sql` | Adds notification enum values. | **CONDITIONAL** — additive prerequisite for Phase 08 tables/functions. | Group rollback is a no-op for some additive enum values; enum labels may remain. |
| 14 | `20261208120100_phase08_notifications_announcements.sql` | Notification categories/preferences, user groups, announcement audience/delivery/events, many notification and announcement RPCs/policies. | **REVIEW** — broad SECURITY DEFINER surface and publishing workflow; use synthetic users/groups, no real outbound email or public announcement. | Yes — grouped rollback; retains core notifications/announcements but removes extension data/objects. |
| 15 | `20261215120000_phase09_guides_rules.sql` | Guide versions and rule acknowledgements; content safety, publishing, restore, and acknowledgement RPCs/policies. | **REVIEW** — history/acknowledgement data is important and rollback deletes it; validate content constraints and version rules. | Yes — history/acknowledgement loss warning. |
| 16 | `20261219084556_phase10_restricted_support_review.sql` | Restricted support-review ticket and reply RPCs, depends on Phase 07 support tables. | **REVIEW** — ensure restricted-support access and redaction; no dedicated rollback. | None |
| 17 | `20261219095138_phase11_user_settings.sql` | User preferences table and save-settings function/profile hook. | **CONDITIONAL** — user-owned preferences; verify auth.uid ownership and update allow-list. | None |
| 18 | `20261219100159_phase11_profile_avatars.sql` | Private avatar Storage bucket setup. | **CONDITIONAL** — Storage ownership, file size/MIME, signed URL, and orphan cleanup policy required. | None |
| 19 | `20261219121916_phase11_privacy_preferences.sql` | Privacy preference RPC/constraints on user preferences. | **CONDITIONAL** — verify default-deny choices, server-side enforcement, and deletion/export implications. | None |
| 20 | `20261219125038_phase12_worker_stats_foundation.sql` | Worker statistics RPC foundation. | **REVIEW** — verify only caller's own rows are returned and no private financial breakdown leaks. | None |
| 21 | `20261219130531_phase12_worker_progress_api.sql` | Worker progress and task completion aggregates. | **REVIEW** — function reads task/reward-related fields; restrict output to approved non-financial progress metrics. | None |
| 22 | `20261219131649_phase12_worker_achievement_history.sql` | Achievement history RPC and policy replacement. | **CONDITIONAL** — verify policy replacement and owner scope. | None |
| 23 | `20261220115515_phase13_analytics_foundation.sql` | Adds time-range indexes over worker, campaign, profile, and network-account records. | **REVIEW** — index build/load impact; confirm referenced columns and existing duplicate indexes on scratch data. | None |
| 24 | `20261220122725_phase13_worker_analytics.sql` | Worker analytics RPC and range filters. | **BLOCK** — includes earnings-related source fields; separate permitted activity metrics from wallet/reward data. | None |
| 25 | `20261221100142_phase13_advertiser_analytics.sql` | Advertiser analytics internal/public RPC wrapper. | **REVIEW** — SECURITY DEFINER internal reader; validate advertiser ownership and hide wallet/billing data. | None |
| 26 | `20261221105853_phase13_admin_analytics.sql` | Admin platform analytics internal/public RPC. | **BLOCK** — includes finance-related aggregates and privileged access; separate non-financial counters and audit authorization. | None |
| 27 | `20261221130743_phase14_1_website_settings.sql` | Website configuration read/write helpers, audit trigger, public-read policy. | **REVIEW** — validate public allow-list so only approved branding/support/maintenance fields are exposed. | Yes — retains configuration values. |
| 28 | `20261221135437_phase14_2_rules_governance.sql` | Rules governance RPC replacements, audit hooks, indexes, permission mappings. | **REVIEW** — replaces older functions/triggers; ensure migration ordering and preserve published rule history. | Yes — restores Phase 09 signatures/triggers. |
| 29 | `20261221154334_phase14_3_service_network_governance.sql` | Admin network/service settings, price and instruction template management, audit and permission updates. | **REVIEW** — service price changes are not themselves wallet transfers but can affect future billing; keep operational pricing disabled until owner approval. | Yes — restores prior RPC/permission mapping; rollback file lacks explicit transaction wrapper. |
| 30 | `20261221161028_phase14_4_admin_security_governance.sql` | Admin role-management hardening, direct-write revokes, audited reason-bearing RPCs, role permission separation. | **REVIEW** — static review confirms the `admin_user_roles` insert is inside a callable function, not a migration-time bootstrap; function-level guard testing still required. | Yes — rollback deletes role/permission data; high-risk. |
| 31 | `20261221162209_phase14_4_reserved_roles_manage_permission.sql` | Prevents assigning the reserved role-management permission to custom roles. | **REVIEW** — only a Super Admin can change mappings; test against current permission matrix. | Yes — restores prior function behavior. |
| 32 | `20261222150328_phase14_5_admin_session_review.sql` | Admin session review RPC and `admin_security_role_audit_view` with `security_invoker=true`. | **REVIEW** — read-only session review; verify session IDs are never exposed and active session checks are correct. | Yes — drops view/functions/permission, not Auth sessions or audit events. |
| 33 | `20261222154443_phase15_1_email_smtp_foundation.sql` | Private SMTP-test rate-limit table and protected claim/test RPC. | **CONDITIONAL** — no live email sent by the migration; actual test endpoint must stay disabled until an authorized operator supplies a test provider/mailbox. | Yes |
| 34 | `20261223041436_phase15_3_campaign_status_notification_enum.sql` | Additive campaign-status notification enum label. | **CONDITIONAL** — harmless only after dependent code contract is verified. | No-op by design; keeps additive enum label. |
| 35 | `20261223041438_phase15_3_email_outbox_and_events.sql` | Private email outbox, service-only claim/finish functions, notification triggers. | **REVIEW** — private table and service-role-only access are appropriate patterns; no actual delivery should be triggered in this stage. | Yes — dropping outbox loses queue history. |
| 36 | `20261223060037_phase16_1_background_job_foundation.sql` | Private job definitions and runs; seven allow-listed jobs inserted with `enabled=false`. | **CONDITIONAL** — definitions are disabled by default; ensure no public enqueue/claim access. | Yes — rollback refuses when job runs exist. |
| 37 | `20261223061640_phase16_2_job_execution_retry_dead_letter.sql` | Adds attempts, leases, claim/heartbeat/finish/recovery and Admin retry functions. | **REVIEW** — bounded processing, but execution history and lease fencing are operationally sensitive. | Yes — refuses if attempt history/active retries/permission usage exist. |
| 38 | `20261223061729_phase16_2_claim_output_ambiguity_fix.sql` | Replaces the background-job claim output contract. | **CONDITIONAL** — must be adjacent to Phase 16.2; re-test returned column names and row leases. | Included in Phase 16.2 grouped recovery review. |
| 39 | `20261223070424_phase16_3_notification_announcement_email_automation.sql` | Adds email lease/retry fencing, notification delivery, announcement publishing jobs; enables three job types. | **BLOCK** — changes job definitions to enabled and schedules email/notification/announcement processing. Hold until operator approval, SMTP test config, cron controls, and mock-only tests exist. | Yes — guarded against job history/active leases/retries. |
| 40 | `20261223075156_phase16_4_cleanup_report_processing_analytics_refresh.sql` | Adds temporary-file cleanup queue and processing handlers; enables four more job types and inserts bootstrap job runs. | **BLOCK** — activates reservation expiry, temporary-file cleanup, report triage, and analytics refresh. Cleanup could delete Storage objects; never activate before retention policy, synthetic-object tests, and operator review. | Yes — highly guarded; requires no job/attempt/queue/cleanup/triage history. |
| 41 | `20261223084921_phase16_5_system_monitoring_backup_recovery.sql` | Admin background-job health/retry functions and monitoring permission wiring. | **REVIEW** — inspect event visibility and ensure retry remains Admin-only and reasoned. | Yes — guarded on retry history/permission use. |
| 42 | `20261223090948_phase17_1_database_performance_optimization.sql` | Creates 27 optional FK/support/announcement/guide/permission indexes. | **CONDITIONAL** — check actual FK/index state and build impact on a populated scratch database first. | Yes — drops only the 27 indexes. |
| 43 | `20261223091046_phase17_1_composite_foreign_key_indexes.sql` | Creates three composite FK indexes for guide/rule version constraints. | **CONDITIONAL** — confirm existing indexes and query plan. | Yes — drops the three indexes. |
| 44 | `20261223133925_phase17_3_shared_security_infrastructure.sql` | Private shared rate-limit buckets, CAPTCHA nonce consumption, and low-sensitivity platform error events; service-only wrappers. | **REVIEW** — strong private-schema/revoke pattern; ensure secret HMAC key handling and error metadata remain non-sensitive. | Yes — removes state tables/functions; history is discarded. |
| 45 | `20261224164549_phase19_2_db_integrity_restore.sql` | Restores Phase 06 RPC contract, Pro request table, functions, proof Storage policies, and validates deferred constraints. | **BLOCK — DO NOT APPLY** — `admin_review_pro_campaign_request` calls `private.apply_wallet_transaction` with a negative campaign charge before creating/approving a campaign; also recreates deposit-proof access. | None |

## 5. Critical findings

### 5.1 Financial RPCs must be excluded, not merely hidden in the UI

The base business-function migration creates financial RPCs, including deposit creation/review, withdrawal request/completion/rejection, and wallet adjustment. The base RLS/grants migration then grants authenticated execution on those RPCs. UI hiding is not a security boundary.

Any future safe schema split must:
- omit financial RPC definitions and grants from the Staging-safe migration set;
- revoke client/API roles from wallet, wallet transactions, payment methods, exchange-rate quotes, deposit requests, and withdrawal requests unless a separate approved read-only policy is explicitly required;
- avoid creating a callable campaign-approval path that can debit a wallet;
- test that these RPCs are absent or return permission denied in the non-financial test environment;
- keep all monetary values as inert mock data only where UI rendering tests require them.

The analytics functions also need filtering: the current admin aggregate contains wallet/deposit/withdrawal data, and worker analytics references earnings. These are not automatically safe because they are read-only.

### 5.2 Phase 14.4 does not bootstrap a Super Admin

The Phase 14.4 migration header explicitly states that it does not create or assign an Admin or Super Admin. The inspected `INSERT INTO public.admin_user_roles` is inside `private.admin_assign_role(...)`, a function body that runs only when called. The migration-time inserts add the role-management permission and map it to the `super_admin` role; they do not assign a user. Live Staging currently has **zero** admin user-role assignments.

### 5.3 SECURITY DEFINER and view screening

A static scan of the reviewed function headers found an explicit `SET search_path` for each `SECURITY DEFINER` declaration encountered. The two created views use `security_invoker=true`. This is a positive source-level signal, not proof that every function body is safe. A.3 must still inspect every callable function's authorization check, object ownership, EXECUTE grants, and whether a SECURITY DEFINER function is exposed to `PUBLIC`, `anon`, or unintended authenticated callers.

### 5.4 RLS enabled without policies means the schema is not ready

All current Staging public tables have RLS enabled but no policies. The RLS auto-enable event trigger does not generate policies. Each later migration that adds tables must be paired with a deliberate row-ownership policy and explicit table/function grants. Do not use a generic `auth.uid() = user_id` policy where the real access model is different (e.g. Admin review, public settings, support attachments, internal queues).

### 5.5 Background jobs are activation migrations

- Phase 16.1 inserts all seven job definitions as disabled.
- Phase 16.3 enables `notifications.delivery`, `announcements.publish`, and `email.outbox`.
- Phase 16.4 enables `reservations.expire`, `temporary_files.cleanup`, `reports.triage`, and `analytics.refresh`, then enqueues bootstrap runs for them.

Thus 16.3 and 16.4 must be treated as operational go-live steps. They must not be combined with schema setup before SMTP, cron authorization, retention, and bounded-job behavior are approved and tested.

## 6. Rollback coverage audit

There are 23 rollback files, but they are not one-to-one with 45 migrations.

| Migration group | Rollback coverage | Main caveat |
|---|---|---|
| Base 02 migrations 06–10 | **None** | No repository rollback for campaigns/tasks, support/content, business functions, base RLS/grants, or analytics. |
| Phase 05 | Present | Drops network-account event history table; rows are lost. |
| Phase 06 main/canonical/Storage | Partial/grouped | Main rollback requires Phase 06 data checks and explicitly leaves Storage buckets/files; canonical rollback restores old identifiers. |
| Phase 07 | Grouped | Drops support additions/columns/policies; destructive to new support history. |
| Phase 08 | Grouped | Removes extension structures while retaining core notifications/announcements; review data impact first. |
| Phase 09 | Present | Drops guide versions and rule acknowledgements; history loss. |
| Phase 10 | **None** | Restricted-support functions have no dedicated rollback. |
| Phase 11 | **None** | User preferences, avatar bucket, and privacy changes have no dedicated rollback. |
| Phase 12 | **None** | Worker progress and achievement API changes have no dedicated rollback. |
| Phase 13 | **None** | Analytics/index changes have no dedicated rollback. |
| Phase 14.1–14.5 | Present | Several are transaction-wrapped; Phase 14.4 rollback deletes admin role mapping/assignment data and is high risk. |
| Phase 15.1/15.3 | Present | Email outbox rollback drops queue history; enum rollback intentionally leaves the additive label. |
| Phase 16.1–16.5 | Present | Guarded; requires empty job/attempt/lease/cleanup history for rollback. |
| Phase 17.1/17.3 | Present | Index rollback is narrow; shared-security rollback drops rate-limit/CAPTCHA/error-event state. |
| Phase 19.2 | **None** | No rollback file for the restore/Pro-campaign/storage migration. |

A rollback file is not a backup and is not automatically safe. Some scripts have no explicit transaction wrapper. Every rollback must be tested against a disposable database with representative synthetic rows and confirmed object dependencies before it is considered a recovery mechanism. No rollback script was executed during this review.

## 7. Proposed dependency order and safe preparation plan

The following is a **review order**, not permission to run the scripts as-is.

1. **Resolve the five-version history mismatch.** Compare live Staging schema, constraints, triggers, functions, grants, policies, and enum definitions against the five foundation files. Preserve the original history and prepare an auditable reconciliation only after equivalence is proven.
2. **Establish a disposable scratch replay.** Use an isolated local/test database with the exact Staging Postgres major version and Supabase extensions. Confirm all five foundation objects are present before replaying anything.
3. **Prepare base schema in timestamp order.** Review campaign/task tables and support/content tables first. Split the business-function file into a non-financial subset. Do not include wallet, deposit, withdrawal, transfer, payout, or campaign-charge RPCs.
4. **Prepare a finance-excluded RLS/grant migration.** Apply ownership/Admin policies only to explicitly approved non-financial tables. Remove client-role access and EXECUTE grants for financial objects. Verify all exposed public tables have RLS and intentional policies.
5. **Add the non-financial network/verification/support/notification/rules/profile/analytics/admin features in dependency order.** Validate each feature's Storage, RLS, RPC, and audit behavior on scratch before a Staging change.
6. **Separate analytics.** Provide only approved, non-financial aggregate fields to Worker/Advertiser/Admin endpoints. Exclude wallet totals, deposits, withdrawals, earnings, and charge/reward transaction details.
7. **Keep Phase 16.3/16.4 disabled.** First test background-job claims and retries using fake rows, disabled SMTP/mock delivery, protected cron authentication, and synthetic temporary objects. Activation is a distinct later owner-approved step.
8. **Do not apply Phase 19.2.** Its Pro approval RPC debits a wallet and it has no paired rollback. Any non-financial schema restoration should be extracted into a separate migration that cannot expose the charge path.

### 7.1 Safe candidates for a future isolated test migration

Potentially separable after dependency review:
- non-financial profile preferences and privacy preferences;
- support/helpdesk schema and access-control policies;
- notification inbox/read states and announcements in a disabled/mock-only mode;
- guide/rule versioning and read/acknowledgement behavior;
- website branding/support settings with strict public-field allow-list;
- admin audit/session review that exposes no session secrets;
- private CAPTCHA nonce, rate-limit, and low-sensitivity monitoring structures;
- non-financial indexes after measured query-plan review.

These are candidates for an isolated test branch only. They are not pre-approved for production.

### 7.2 Must remain excluded or disabled

- wallet/payment/deposit/withdrawal/transfer/payout RPCs and grants;
- campaign approval/launch code paths that debit a wallet;
- deposit proof/storage access where it would expose a financial operation;
- financial analytics (earnings, wallet balances, deposits, withdrawals, commissions, transaction records);
- Phase 16.3 email/announcement automation until mock-only and operator controls are verified;
- Phase 16.4 reservation expiry/report triage/temporary-file cleanup/analytics jobs until safe retention and synthetic object tests pass;
- any seed row that changes service availability or minimum eligibility before owner approval.

## 8. Required prechecks before any future Staging migration

- Confirm project ref and environment target are Staging, not Production.
- Resolve migration-history drift with a documented, independently reviewed reconciliation.
- Confirm a recent Staging backup or disposable restore point; record backup ID/time and restore target.
- Verify expected prerequisite schemas, extensions, enum values, tables, columns, functions, and triggers.
- Check existing objects for conflicts; do not rely only on `IF NOT EXISTS` (it does not guarantee the existing object has the expected definition).
- Check dependent foreign keys, unique indexes, enum usage, existing data, and constraint validation cost.
- Review every `DROP`, `TRUNCATE`, broad `UPDATE`, `DELETE`, permission reset, and Storage policy replacement.
- Review function body authorization and EXECUTE ACL—not only the function header.
- Confirm all intended public tables have a deliberate RLS policy model; internal tables remain in private schema and are not exposed.
- Confirm no Super Admin or Admin account is seeded/assigned by migration or seed script.
- Confirm finance-related RPCs are not created or granted.
- Confirm background-job definitions remain disabled and no bootstrap job rows are enqueued.
- Confirm email delivery, announcement publish, cleanup, and cron are not running.
- Confirm seed approval before applying `supabase/seed.sql`.

## 9. Required postchecks after any future approved test migration

- Compare migration history before/after; exactly the intended version should be recorded once.
- Compare schema object inventories before/after; no unexpected table, function, trigger, policy, view, extension, or Storage bucket.
- Confirm every public table has RLS; verify policy coverage for SELECT/INSERT/UPDATE/DELETE by role and owner.
- Confirm `anon` has no access to private data and no unintended SECURITY DEFINER EXECUTE privilege.
- Confirm no user/Admin role was assigned; current expected admin assignment count remains zero until separately approved.
- Confirm financial table access and RPC execution are denied.
- Confirm Storage buckets are private, per-user/Admin reads are isolated, and browser writes are absent unless explicitly justified.
- Confirm all job definitions remain disabled, no jobs are queued, cron endpoints reject requests without the configured secret, and no email has been sent.
- Run positive and negative tests with synthetic users: own-row access succeeds; other-user access fails; non-admin privileged RPC fails; unauthorized Storage read fails.
- Re-run Supabase security/performance advisors and record each finding with remediation or accepted rationale.

## 10. Open decisions and dependencies

- A.1 remains blocked by owner-controlled GitHub reviewer, Environment, repository security, Auth redirect, and secret-value verification items in [Issue #72](https://github.com/mdleyon511-cpu/al-task/issues/72). This A.2 report does not mark those complete.
- Seed catalogue approval remains outstanding for the four `min_public_posts = 0` exceptions (Discord, Telegram, MAX, Spotify). No seed was run.
- SMTP test provider/mailbox and a responsible operator must be selected outside this technical audit before any controlled SMTP test.
- Legal/privacy/age eligibility and operational approval remain owner/adult-review responsibilities.

## 11. Final A.2 decision

**Static source audit: completed for all 45 remaining migration files and all 23 rollback files.**  
**Safe schema plan: prepared, with financial and operational activation paths explicitly excluded.**  
**Database execution: not performed.**  
**Staging migration apply: blocked pending history reconciliation, scratch replay, finance-excluded RLS/grant preparation, and owner gates.**  
**Production changes: none.**

Do not start A.3 until this report has passed PR checks and independent review, the migration-history mismatch has a verified resolution plan, and the next database-security work can build on an accurate, finance-isolated schema baseline.
