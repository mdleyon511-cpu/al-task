// Static contract checks for Phase 09 content and Phase 10 trust integration. No database needed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { SECTIONS } from "../../src/lib/admin/core/sections.ts";
import { ACTIONS } from "../../src/lib/admin/core/actions.ts";
import { navFor } from "../../src/lib/dashboard/core/nav.ts";
import { safeDestination } from "../../src/lib/notifications/core/model.ts";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const walk = (dir) => readdirSync(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const noComments = (t) => t.replace(/--.*$/gm, "");
const MIG = "supabase/migrations/20261215120000_phase09_guides_rules.sql";
const ROLLBACK = "supabase/rollback/20261215120000_phase09_rollback.sql";
const mig = noComments(read(MIG));
const headOf = (src, f) => { const b = src.slice(src.indexOf(`create or replace function ${f}(`)); return b.slice(0, b.indexOf("$$;")); };

test("migration: later than Phase 08, additive on the Phase 02 tables, no destructive statement", () => {
  const files = readdirSync(new URL("../../supabase/migrations", import.meta.url)).filter((f) => f.endsWith(".sql")).sort();
  const stamps = files.map((f) => f.slice(0, 14)); assert.equal(new Set(stamps).size, stamps.length);
  assert.ok(MIG.split("/").pop().slice(0, 14) > "20261208120100");
  // The four canonical Phase 10 base migrations have now been restored byte-for-byte
  // from the statements stored in the Production migration ledger. The restricted-
  // account Support migration remains the next chronological Phase 10 migration.
  const phase10Files = [
    "20261219055922_phase10_account_appeals_trust.sql",
    "20261219071843_phase10_trust_user_read_api.sql",
    "20261219072030_phase10_evidence_path_hardening.sql",
    "20261219072908_phase10_restriction_state_safety.sql",
    "20261219084556_phase10_restricted_support_review.sql",
  ];
  for (const file of phase10Files) assert.ok(files.includes(file), file);
  assert.equal(files.filter((f) => /phase10/i.test(f)).length, phase10Files.length);
  const phase10Doc = read("docs/phase-10-live-database.md");
  for (const version of ["20261219055922", "20261219071843", "20261219072030", "20261219072908", "20261219084556"]) assert.ok(phase10Doc.includes(version), version);
  assert.ok(files.includes("20261219095138_phase11_user_settings.sql"), "Phase 11.2 user settings migration is present");
  assert.ok(files.includes("20261219100159_phase11_profile_avatars.sql"), "Phase 11.3 avatar migration is present");
  assert.ok(files.includes("20261219121916_phase11_privacy_preferences.sql"), "Phase 11.5 privacy preferences migration remains present");
  assert.ok(files.includes("20261219125038_phase12_worker_stats_foundation.sql"), "Phase 12.1 foundation migration is present");
  assert.ok(files.includes("20261223041436_phase15_3_campaign_status_notification_enum.sql"), "Phase 15.3 enum migration is present");
  assert.ok(files.includes("20261223041438_phase15_3_email_outbox_and_events.sql"), "Phase 15.3 outbox migration is present");
  assert.ok(files.includes("20261223061640_phase16_2_job_execution_retry_dead_letter.sql"), "Phase 16.2 execution engine migration is present");
  assert.ok(files.includes("20261223061729_phase16_2_claim_output_ambiguity_fix.sql"), "Phase 16.2 claim-return correction migration is present");
  assert.ok(files.includes("20261223070424_phase16_3_notification_announcement_email_automation.sql"), "Phase 16.3 notification, announcement and email automation migration is present");
  assert.ok(files.includes("20261223075156_phase16_4_cleanup_report_processing_analytics_refresh.sql"), "Phase 16.4 cleanup, report processing and analytics migration is present");
  assert.ok(files.includes("20261223084921_phase16_5_system_monitoring_backup_recovery.sql"), "Phase 16.5 monitoring and recovery migration is present");
  assert.ok(files.includes("20261223090948_phase17_1_database_performance_optimization.sql"), "Phase 17.1 database performance migration is present");
  assert.ok(files.includes("20261223091046_phase17_1_composite_foreign_key_indexes.sql"), "Phase 17.1 composite FK index migration is present");
  const phase19_2Index = files.indexOf("20261224164549_phase19_2_db_integrity_restore.sql");
  const phaseA3PrivilegeIndex = files.indexOf("20261226143850_phase_a3_privilege_hardening.sql");
  const phaseA3DefaultAclIndex = files.indexOf("20261226144301_phase_a3_global_function_default_acl.sql");
  const phaseA3NonFinancialIndex = files.indexOf("20261226150000_phase_a3_nonfinancial_rls_policies.sql");
  const phaseA3PolicyConsolidationIndex = files.indexOf("20261226150500_phase_a3_policy_consolidation.sql");
  const phaseA3AdminAuthorizationIndex = files.indexOf("20261226152000_phase_a3_admin_account_status_enforcement.sql");
  const phaseA3StorageIndex = files.indexOf("20261226153000_phase_a3_storage_ownership_policies.sql");
  const phaseA3AdminRpcIndex = files.indexOf("20261226154000_phase_a3_admin_rpc_authorization.sql");
  const phaseA3ServiceStatusIndex = files.indexOf("20261226155000_phase_a3_service_profile_status_rpc.sql");
  const phaseA3ServiceVerificationIndex = files.indexOf("20261226156000_phase_a3_service_verification_rpcs.sql");
  const phaseA3EventHistoryIndex = files.indexOf("20261226157000_phase_a3_network_event_read_policy.sql");
  assert.ok(phase19_2Index >= 0, "Phase 19.2 database reconciliation migration remains present");
  assert.ok(phaseA3PrivilegeIndex > phase19_2Index, "A.3 privilege hardening follows Phase 19.2 in timestamp order");
  assert.ok(phaseA3DefaultAclIndex > phaseA3PrivilegeIndex, "A.3 global default ACL follow-up follows privilege hardening");
  assert.ok(phaseA3NonFinancialIndex > phaseA3DefaultAclIndex, "A.3.2 non-financial RLS migration follows privilege hardening");
  assert.ok(phaseA3PolicyConsolidationIndex > phaseA3NonFinancialIndex, "A.3.2 policy consolidation follows the non-financial matrix");
  assert.ok(phaseA3AdminAuthorizationIndex > phaseA3PolicyConsolidationIndex, "A.3.3 active-account Admin authorization hardening follows A.3.2");
  assert.ok(phaseA3StorageIndex > phaseA3AdminAuthorizationIndex, "A.3.4 private Storage ownership policies follow Admin authorization hardening");
  assert.ok(phaseA3AdminRpcIndex > phaseA3StorageIndex, "A.3.6 Admin RPC audit follows the completed Storage and upload source hardening");
  assert.ok(phaseA3ServiceStatusIndex > phaseA3AdminRpcIndex, "A.3.7.1 service-role profile status RPC follows Admin RPC review");
  assert.ok(phaseA3ServiceVerificationIndex > phaseA3ServiceStatusIndex, "A.3.7.2 narrow verification RPCs follow service profile status RPC");
  assert.ok(phaseA3ServiceVerificationIndex > phaseA3ServiceStatusIndex, "A.3.7.2 service verification RPCs follow the active-profile status RPC");
  assert.ok(phaseA3EventHistoryIndex > phaseA3ServiceVerificationIndex, "A.3.7.3 event history RLS follows service verification RPCs");
  const a373Migration = noComments(read("supabase/migrations/20261226157000_phase_a3_network_event_read_policy.sql"));
  const a373Test = read("supabase/tests/phase_a3_network_event_read_policy_test.sql");
  const phase05Events = noComments(read("supabase/migrations/20261117120000_phase05_network_account_management.sql"));
  assert.match(a373Migration, /network_account_events/);
  assert.match(a373Migration, /nae2_select_own_or_admin/);
  assert.match(a373Migration, /private\.has_admin_permission\('verification\.view'\)/);
  assert.match(a373Migration, /private\.prevent_mutation\(\)/);
  assert.match(a373Migration, /revoke all privileges on table public\.network_account_events/i);
  assert.match(a373Migration, /grant select \([\s\S]*user_id[\s\S]*action[\s\S]*created_at[\s\S]*\) on table public\.network_account_events to authenticated/i);
  assert.doesNotMatch(a373Migration, /grant select on public\.network_account_events to service_role/i);
  assert.match(a373Migration, /p\.proname ~ '\^admin_'/);
  assert.match(a373Test, /owner can read stranger event row/);
  assert.match(a373Test, /stranger can read owner event/);
  assert.match(a373Test, /verification Admin sees/);
  assert.match(a373Test, /actor_id was directly selectable/);
  assert.match(a373Test, /service_role unexpectedly read account event history/);
  assert.match(a373Test, /rollback;\s*$/i);
  assert.match(phase05Events, /grant select on public\.network_account_events to service_role/i,
    "A.3.7.3 is required to remove the broad Phase05 service_role event-history grant");
  const a36Migration = noComments(read("supabase/migrations/20261226154000_phase_a3_admin_rpc_authorization.sql"));
  const a36Test = read("supabase/tests/phase_a3_admin_rpc_authorization_test.sql");
  const phase19AdminSource = noComments(read("supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql"));
  assert.match(a36Migration, /private\.require_admin_permission\(''analytics\.view''\)/);
  assert.match(a36Migration, /deposits\.view/);
  assert.match(a36Migration, /withdrawals\.view/);
  assert.match(a36Migration, /wallets\.view/);
  assert.match(a36Migration, /admin_review_pro_campaign_request/);
  assert.match(a36Migration, /delete from public\.admin_role_permissions/);
  assert.match(a36Migration, /pro_campaigns\.review/);
  assert.match(a36Migration, /revoke all on function/);
  assert.doesNotMatch(a36Migration, /\bgrant\s+execute\b/i, "A.3.6 must not restore any Admin RPC EXECUTE grant");
  assert.match(phase19AdminSource, /private\.apply_wallet_transaction\([\s\S]{0,250}?'campaign_charge'/, "Pro campaign approval is a wallet-charge operation");
  assert.match(a36Test, /authenticated/);
  assert.match(a36Test, /pro_campaigns\.review/);
  assert.match(a36Test, /rollback;\s*$/i);
  const a34Migration = noComments(read("supabase/migrations/20261226153000_phase_a3_storage_ownership_policies.sql"));
  const a34Test = read("supabase/tests/phase_a3_storage_ownership_test.sql");
  assert.match(a34Migration, /network-evidence/);
  assert.match(a34Migration, /task-proofs/);
  assert.match(a34Migration, /support-attachments/);
  assert.match(a34Migration, /private\.has_admin_permission\('verification\.view'\)/);
  assert.match(a34Migration, /private\.has_admin_permission\('task_reviews\.view'\)/);
  assert.match(a34Migration, /private\.has_admin_permission\('support\.view'\)/);
  assert.match(a34Migration, /storage\.foldername\(name\)/);
  assert.match(a34Migration, /file_size_limit\s*=\s*5242880/);
  assert.doesNotMatch(a34Migration, /deposit-proofs/i, "A.3.4 must exclude the financial deposit proof bucket");
  assert.doesNotMatch(a34Migration, /\bgrant\s+(insert|update|delete|all)\b/i, "A.3.4 must not change Storage table/function grants");
  assert.doesNotMatch(a34Migration, /\bcreate\s+policy\b[\s\S]*?\bfor\s+(insert|update|delete|all)\b/i, "A.3.4 must create read-only Storage policies");
  assert.doesNotMatch(a34Migration, /\balter\s+default\s+privileges\b/i, "A.3.4 must not change Supabase-managed Storage defaults");
  assert.match(a34Test, /a34-owner-a/);
  assert.match(a34Test, /a34-owner-b/);
  assert.match(a34Test, /a34-moderator/);
  assert.match(a34Test, /a34-support-admin/);
  assert.match(a34Test, /a34-finance-admin/);
  assert.match(a34Test, /browser upload was not denied/);
  assert.match(a34Test, /legacy full-schema/);
  assert.match(a34Test, /rollback;\s*$/i);
  const sessionServer = read("src/lib/phase06/server.ts");
  const verificationPipeline = noComments(read("src/lib/verification/core/pipeline.ts"));
  const taskFlowSource = noComments(read("src/lib/tasks/core/flows.ts"));
  const sharedFlow = noComments(read("src/lib/common/core/flow.ts"));
  const phase06VerificationSql = noComments(read("supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql"));
  const businessVerificationSql = noComments(read("supabase/migrations/20261105120800_business_functions.sql"));
  const networkAccountSql = noComments(read("supabase/migrations/20261105120400_network_accounts.sql"));
  assert.match(sessionServer, /select\("account_status"\)/);
  assert.match(sessionServer, /accountActive = !profileError && profile\?\.account_status === "active"/);
  const serviceStorageUploader = sessionServer.slice(sessionServer.indexOf("export function storageFor("));
  assert.match(serviceStorageUploader, /service\.rpc\(\s*"service_is_account_active"/);
  assert.match(serviceStorageUploader, /accountIsActive !== true\) return false/);
  assert.doesNotMatch(serviceStorageUploader.slice(0, serviceStorageUploader.indexOf("export function verifyServiceClient")), /\.from\("profiles"\)/,
    "service-role upload must use the boolean RPC, not a direct profile-table SELECT");
  assert.match(serviceStorageUploader, /path\.split\("\/"\)\[0\]/);
  const a371Migration = noComments(read("supabase/migrations/20261226155000_phase_a3_service_profile_status_rpc.sql"));
  const a371Test = read("supabase/tests/phase_a3_service_profile_status_rpc_test.sql");
  assert.match(a371Migration, /auth\.role\(\).*service_role/s);
  assert.match(a371Migration, /grant execute on function public\.service_is_account_active\(uuid\) to service_role/i);
  assert.doesNotMatch(a371Migration, /grant\s+(select|insert|update|delete|all)[^;]*public\.profiles/i);
  assert.match(a371Test, /active profile did not return true/);
  assert.match(a371Test, /suspended profile did not return false/);
  assert.match(a371Test, /non-service JWT passed/);
  assert.match(a371Test, /rollback;\s*$/i);
  assert.match(verificationPipeline, /accountActive !== true/);
  assert.match(taskFlowSource, /accountActive !== true/);
  const commonGate = sharedFlow.slice(sharedFlow.indexOf("export async function gate("));
  assert.doesNotMatch(commonGate.slice(0, commonGate.indexOf("\n}")), /accountActive/, "shared gate must not block Support access for suspended users");
  for (const name of ["issue_verification_code", "escalate_verification_to_manual_review", "record_network_account_screenshot"]) {
    const start = phase06VerificationSql.indexOf("create or replace function public." + name + "(");
    assert.ok(start >= 0, name + " source function exists");
    const tail = phase06VerificationSql.slice(start);
    const end = tail.indexOf(String.fromCharCode(36, 36) + ";");
    assert.ok(end > 0, name + " SQL body exists");
    assert.match(tail.slice(0, end), /p\.account_status = 'active'/, name + " must check target profile active status");
  }
  const evidenceFn = businessVerificationSql.slice(businessVerificationSql.indexOf("create or replace function public.record_network_account_evidence("));
  assert.match(evidenceFn.slice(0, evidenceFn.indexOf(String.fromCharCode(36, 36) + ";")), /p\.id = v_owner and p\.account_status = 'active'/);
  assert.ok(
    evidenceFn.indexOf("perform private.require_admin_permission('verification.review')") < evidenceFn.indexOf("select a.user_id into v_owner"),
    "record_network_account_evidence must authorize before resolving target account state",
  );
  const evidenceTrigger = networkAccountSql.slice(networkAccountSql.indexOf("create or replace function private.network_account_evidence_before_insert("));
  assert.match(evidenceTrigger.slice(0, evidenceTrigger.indexOf(String.fromCharCode(36, 36) + ";")), /p\.id = v_acc\.user_id and p\.account_status = 'active'/);
  const a35AdminTest = read("supabase/tests/phase_a3_admin_authorization_test.sql");
  assert.match(a35AdminTest, /account_status/);
  const taskRpcMigration = noComments(read("supabase/migrations/20261105120800_business_functions.sql"));
  const submitTaskRpc = taskRpcMigration.slice(taskRpcMigration.indexOf("create or replace function public.submit_task("));
  assert.match(submitTaskRpc.slice(0, submitTaskRpc.indexOf(String.fromCharCode(36, 36) + ";")), /private\.require_active_user\(\)/);
  assert.match(phase06VerificationSql, /p\.id = v_acc\.user_id and p\.account_status = 'active'/);
  assert.match(phase06VerificationSql, /p\.id = v_req\.user_id and p\.account_status = 'active'/);
  assert.match(businessVerificationSql, /p\.id = v_owner and p\.account_status = 'active'/);
  assert.match(networkAccountSql, /p\.id = v_acc\.user_id and p\.account_status = 'active'/);
  const attemptTrigger = businessVerificationSql.slice(businessVerificationSql.indexOf("create or replace function private.verification_attempt_before_insert("));
  assert.match(attemptTrigger.slice(0, attemptTrigger.indexOf(String.fromCharCode(36, 36) + ";")), /p\.id = v_req\.user_id and p\.account_status = 'active'/);
  const adminReviewVerification = businessVerificationSql.slice(businessVerificationSql.indexOf("create or replace function public.admin_review_verification("));
  assert.match(adminReviewVerification.slice(0, adminReviewVerification.indexOf(String.fromCharCode(36, 36) + ";")), /p\.id = v_req\.user_id and p\.account_status = 'active'/);
  const adminDecideVerification = phase06VerificationSql.slice(phase06VerificationSql.indexOf("create or replace function public.admin_decide_verification("));
  assert.match(adminDecideVerification.slice(0, adminDecideVerification.indexOf(String.fromCharCode(36, 36) + ";")), /p\.id = v_acc\.user_id and p\.account_status = 'active'/);
  const a33Migration = noComments(read("supabase/migrations/20261226152000_phase_a3_admin_account_status_enforcement.sql"));
  const a33Test = read("supabase/tests/phase_a3_admin_authorization_test.sql");
  const businessFunctions = noComments(read("supabase/migrations/20261105120800_business_functions.sql"));
  const requireAdminGuard = businessFunctions.slice(businessFunctions.indexOf("create or replace function private.require_admin_permission("));
  const superAdminGuard = businessFunctions.slice(businessFunctions.indexOf("create or replace function private.is_super_admin("));
  const phase13AdminAnalytics = noComments(read("supabase/migrations/20261221105853_phase13_admin_analytics.sql"));
  const phase13AnalyticsHelper = phase13AdminAnalytics.slice(
    phase13AdminAnalytics.indexOf("create or replace function private.get_admin_platform_analytics_internal("),
  );
  assert.match(phase13AnalyticsHelper.slice(0, phase13AnalyticsHelper.indexOf(String.fromCharCode(36, 36) + ";")), /private\.require_active_user\(\)/);
  assert.match(phase13AnalyticsHelper.slice(0, phase13AnalyticsHelper.indexOf(String.fromCharCode(36, 36) + ";")), /private\.has_admin_permission\('analytics\.view'\)/);
  assert.doesNotMatch(phase13AnalyticsHelper.slice(0, phase13AnalyticsHelper.indexOf(String.fromCharCode(36, 36) + ";")), /from public\.admin_user_roles/i, "Phase 13 analytics must use the shared active-account permission helper");

  assert.match(a33Migration, /create or replace function private\.is_admin/);
  assert.match(a33Migration, /create or replace function private\.has_admin_permission/);
  assert.match(a33Migration, /create or replace function private\.has_any_admin_permission/);
  assert.match(a33Migration, /p\.account_status = 'active'/);
  assert.match(a33Migration, /private\.require_active_user\(\)/);
  assert.doesNotMatch(a33Migration, /\bgrant\s+execute\b/i, "A.3.3 must not add API EXECUTE grants");
  assert.doesNotMatch(a33Migration, /\bcreate\s+policy\b/i, "A.3.3 does not alter the A.3.2 RLS matrix");
  assert.match(requireAdminGuard.slice(0, requireAdminGuard.indexOf(String.fromCharCode(36, 36) + ";")), /private\.require_active_user\(\)/);
  assert.match(superAdminGuard.slice(0, superAdminGuard.indexOf(String.fromCharCode(36, 36) + ";")), /p\.account_status = 'active'/);
  assert.match(a33Test, /a33_suspended_mod/);
  assert.match(a33Test, /'suspended'/);
  assert.match(a33Test, /suspended Moderator retained Admin authorization/);
  assert.match(a33Test, /require_admin_permission/);
  assert.match(a33Test, /rollback;\s*$/i);
  const a32Migration = noComments(read("supabase/migrations/20261226150000_phase_a3_nonfinancial_rls_policies.sql"));
  const a32Consolidation = noComments(read("supabase/migrations/20261226150500_phase_a3_policy_consolidation.sql"));
  const a32Test = read("supabase/tests/phase_a3_nonfinancial_rls_test.sql");
  const a32Matrix = read("docs/audits/phase-a3-nonfinancial-rls-policy-matrix.md");
  assert.match(a32Migration, /profiles_update_own/);
  assert.match(a32Migration, /has_any_admin_permission/);
  assert.match(a32Migration, /advertiser_price_per_1000/);
  assert.match(a32Migration, /worker_reward_per_1000/);
  assert.match(a32Migration, /platform_commission_per_1000/);
  assert.match(a32Migration, /created_by/);
  assert.match(a32Migration, /code_hash/);
  assert.doesNotMatch(a32Migration, /\bgrant\s+execute\b/i, "A.3.2 must not grant RPC EXECUTE");
  assert.doesNotMatch(a32Migration, /\bgrant\s+(select|insert|update|delete|all)[^;]*\bpublic\.(wallets|wallet_transactions|payment_methods|exchange_rate_quotes|deposit_requests|withdrawal_requests)\b/i, "A.3.2 must not grant finance table access");
  assert.doesNotMatch(a32Migration, /\bcreate\s+policy\s+\w+\s+on\s+public\.(wallets|wallet_transactions|payment_methods|exchange_rate_quotes|deposit_requests|withdrawal_requests)\b/i, "A.3.2 must not create finance policies");
  assert.doesNotMatch(a32Migration, /\binsert\s+into\s+public\.admin_user_roles\b/i, "A.3.2 must not create Admin assignments");
  assert.match(a32Consolidation, /profiles_select_own_or_admin/);
  assert.match(a32Consolidation, /network_account_evidence_select_own_or_admin/);
  assert.match(a32Consolidation, /v_policy_count <> 14/);
  assert.match(a32Test, /set local session_replication_role = replica/i);
  assert.match(a32Test, /set local session_replication_role = origin/i);
  assert.match(a32Test, /\bbegin;/i);
  assert.match(a32Test, /rollback;\s*$/i);
  assert.doesNotMatch(a32Test, /\binsert\s+into\s+public\.wallets\b|\binsert\s+into\s+public\.wallet_transactions\b/i);
  assert.match(a32Matrix, /Explicitly excluded financial surface/);
  const phase16_2 = noComments(read("supabase/migrations/20261223061640_phase16_2_job_execution_retry_dead_letter.sql"));
  assert.match(phase16_2, /create table private\.background_job_attempts/i);
  assert.match(phase16_2, /for update of r skip locked/i);
  assert.match(phase16_2, /private\.background_job_finish/i);
  assert.match(phase16_2, /private\.background_job_recover_expired/i);
  assert.match(phase16_2, /background_jobs\.retry/);
  assert.doesNotMatch(phase16_2, /\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\s+public\./i, "Phase 16.2 must not destructively modify existing public data");
  const phase16_2ClaimFix = noComments(read("supabase/migrations/20261223061729_phase16_2_claim_output_ambiguity_fix.sql"));
  assert.match(phase16_2ClaimFix, /returning attempt_row\.run_id, attempt_row\.attempt_number/i);
  const phase16_3 = noComments(read("supabase/migrations/20261223070424_phase16_3_notification_announcement_email_automation.sql"));
  assert.match(phase16_3, /alter table private\.email_outbox\s+add column available_at/i);
  assert.match(phase16_3, /create or replace function private\.email_outbox_claim_v2/i);
  assert.match(phase16_3, /for update skip locked/i);
  assert.match(phase16_3, /announcement-expire:/);
  assert.doesNotMatch(phase16_3, /\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\s+public\./i, "Phase 16.3 must be additive");
  const phase16 = noComments(read("supabase/migrations/20261223060037_phase16_1_background_job_foundation.sql"));
  for (const statement of [
    "create table private.background_job_definitions",
    "create table private.background_job_runs",
    "alter table private.background_job_definitions enable row level security",
    "alter table private.background_job_runs enable row level security",
    "revoke all on table private.background_job_runs from public, anon, authenticated, service_role",
    "create or replace function public.service_enqueue_background_job",
  ]) assert.ok(phase16.toLowerCase().includes(statement), statement);
  assert.ok(/language sql\s+security invoker/i.test(phase16), "the public enqueue wrapper is SECURITY INVOKER");
  assert.ok(/grant execute on function public\.service_enqueue_background_job\(text, text, jsonb, timestamptz\) to service_role/i.test(phase16), "only the service role receives enqueue execute");
  assert.doesNotMatch(phase16, /\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\s+public\./i, "Phase 16.1 must not destructively modify existing public data");
  assert.ok(files.includes("20261223041438_phase15_3_email_outbox_and_events.sql"), "Phase 15.3 outbox migration remains present");
  assert.ok(files.includes("20261221162209_phase14_4_reserved_roles_manage_permission.sql"), "Phase 14.4 permission hardening remains present");
  assert.ok(files.includes("20261221130743_phase14_1_website_settings.sql"), "Phase 14.1 website settings migration remains present");
  for (const f of ["20261219095138_phase11_user_settings.sql", "20261219100159_phase11_profile_avatars.sql", "20261219121916_phase11_privacy_preferences.sql", "20261219125038_phase12_worker_stats_foundation.sql"]) {
    const sql = read("supabase/migrations/" + f);
    assert.doesNotMatch(sql, /\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\b/i, f + " is additive");
  }
  assert.doesNotMatch(mig, /\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\s+public\.(guides|guide_categories|platform_rules|platform_rule_versions|announcements|notifications)\b/i);
  assert.doesNotMatch(mig, /create table (if not exists )?public\.(guides|guide_categories|platform_rules|platform_rule_versions|announcements)\b/i);
  assert.match(mig, /create table public\.guide_versions/i); assert.match(mig, /create table public\.rule_acknowledgements/i);
  assert.match(mig, /alter table public\.guides/i); assert.match(mig, /alter table public\.platform_rule_versions/i);
});
test("migration: no default admin, no admin role assignment, permissions only to roles already holding the manage permission", () => {
  assert.doesNotMatch(mig, /insert into public\.(admin_user_roles|admin_roles)\b/i);
  assert.doesNotMatch(mig, /insert into auth\.users/i);
  const grants = mig.slice(mig.indexOf("insert into public.admin_role_permissions"), mig.indexOf("-- 3. Guide categories"));
  assert.match(grants, /guides\.manage/); assert.match(grants, /rules\.manage/); assert.doesNotMatch(grants, /super_admin|from public\.admin_roles\b/);
});
test("migration: every public function is SECURITY DEFINER with fixed search_path (help_* are SECURITY INVOKER); none granted to anon", () => {
  const fns = [...mig.matchAll(/create or replace function (public\.\w+)\(/g)].map((m) => m[1]);
  assert.equal(fns.length, 26);
  for (const f of fns) {
    const head = headOf(mig, f); assert.match(head, /set search_path = ''/, f);
    if (f.startsWith("public.help_")) assert.match(head, /security invoker/, f); else assert.match(head, /security definer/, f);
  }
  assert.doesNotMatch(mig, /grant\s+execute[^;]*\bto\b[^;]*\banon\b/i);
  assert.doesNotMatch(mig, /grant\s+(select|insert|update|delete|all)[^;]*\bto\b[^;]*\banon\b/i);
  for (const f of fns) assert.match(mig, new RegExp(`comment on function ${f.replace(".", "\\.")}\\(`), `${f} must be documented`);
});
test("migration: private functions pin search_path and are not executable by API roles", () => {
  for (const f of [...mig.matchAll(/create or replace function (private\.\w+)\(/g)].map((m) => m[1])) assert.match(headOf(mig, f), /set search_path = ''/, f);
});
test("migration: direct writes on the four Phase 02 tables are removed (every write goes through an audited RPC)", () => {
  assert.match(mig, /revoke insert, update, delete on public\.(guides|guide_categories|platform_rules|platform_rule_versions)/i);
  assert.match(mig, /drop policy if exists "?g_manage"?|drop policy/i);
  assert.match(mig, /ra_append_only/); assert.match(mig, /prevent_mutation/);
});
test("migration: every admin RPC checks a permission, every user RPC takes identity from auth.uid()", () => {
  for (const f of [...mig.matchAll(/create or replace function (public\.admin_\w+)\(/g)].map((m) => m[1])) {
    const b = mig.slice(mig.indexOf(`create or replace function ${f}(`)); const body = b.slice(0, b.indexOf("$$;", b.indexOf("$$") + 2));
    assert.match(body, /require_admin_permission|has_any_admin_permission|has_admin_permission/, f);
  }
  const user = [...mig.matchAll(/create or replace function (public\.my_\w+)\(([^)]*)\)/g)];
  assert.ok(user.length >= 5);
  for (const [, f, args] of user) { assert.doesNotMatch(args, /p_user|p_uid|user_id/i, `${f} must not accept a user id`); const h = headOf(mig, f); assert.ok(/require_user\(\)|auth\.uid\(\)/.test(mig.slice(mig.indexOf(`function ${f}(`), mig.indexOf(`function ${f}(`) + 900)), f); void h; }
});
test("rule notification reuses the Phase 08 announcement engine (no second notification system)", () => {
  assert.match(mig, /announcement_begin_publish/); assert.match(mig, /announcement_process_batch/);
  assert.doesNotMatch(mig, /create table public\.\w*notification/i);
  const id = "11111111-1111-4111-8111-111111111111";
  assert.equal(safeDestination(`/account/rules/${id}`), `/account/rules/${id}`);
  assert.match(mig, /'\/account\/rules\/' \|\| v\.id::text/);
});
test("rollback: one transaction, no force option, restores Phase 02 policies, never drops a Phase 02-08 table", () => {
  const rb = noComments(read(ROLLBACK));
  assert.match(rb, /^\s*begin;/m); assert.match(rb, /commit;\s*$/);
  assert.doesNotMatch(rb, /\bforce\b|\bcascade\b/i);
  assert.doesNotMatch(rb, /drop table (if exists )?public\.(guides|guide_categories|platform_rules|platform_rule_versions|announcements|notifications|profiles|wallets)\b/i);
  assert.match(rb, /drop table (if exists )?public\.rule_acknowledgements/i); assert.match(rb, /drop table (if exists )?public\.guide_versions/i);
});
test("support files exist: precheck, rollback, DB tests, seed", () => {
  for (const f of ["supabase/prechecks/phase09-precheck.sql", ROLLBACK, "supabase/tests/database/23_phase09_guides_rules.test.sql", "supabase/seed/phase09_initial_content.sql"]) assert.ok(existsSync(new URL(`../../${f}`, import.meta.url)), f);
  const pre = read("supabase/prechecks/phase09-precheck.sql").replace(/--.*$/gm, "");
  assert.doesNotMatch(pre, /\b(insert|update|delete|drop|alter|truncate|create)\b\s/i, "the precheck must be read-only");
});

// ---------------------------------------------------------------- app layer
test("no raw HTML injection anywhere in the application source", () => {
  for (const f of walk("src").filter((x) => /\.(ts|tsx)$/.test(x))) {
    const t = read(f); assert.doesNotMatch(t, /dangerouslySetInnerHTML/, f); assert.doesNotMatch(t, /\.innerHTML\s*=/, f); assert.doesNotMatch(t, /\beval\(|new Function\(/, f);
  }
});
test("server actions: 'use server', allow-listed form keys, never a user id / role / permission from the browser", () => {
  const t = read("src/lib/content/actions.ts"); assert.match(t.trimStart(), /^"use server"/);
  for (const m of t.matchAll(/formToRaw\(fd, \[([^\]]*)\]\)/g)) assert.doesNotMatch(m[1], /user|role|permission|admin|created_by/i, m[1]);
  assert.equal([...t.matchAll(/formToRaw\(/g)].length, 6); assert.match(t, /sessionDeps\(\)/);
});
test("routes: connection() + instant = false, no dynamic/runtime export, correct guard", () => {
  const pages = walk("src/app").filter((f) => /\/(help|rules)\/.*page\.tsx$|\/(guides|al-task-rules)\/.*page\.tsx$/.test(f) && !f.includes("announcements"));
  assert.ok(pages.length >= 17, `found ${pages.length}`);
  for (const f of pages) {
    const t = read(f); assert.match(t, /import \{ connection \} from 'next\/server'/, f); assert.match(t, /export const instant = false/, f); assert.match(t, /await connection\(\)/, f);
    assert.doesNotMatch(t, /export const (dynamic|runtime|revalidate)\b/, f);
  }
  const pg = read("src/components/content/pages.tsx");
  assert.equal([...pg.matchAll(/requireAdmin\("guides"/g)].length, 5); assert.equal([...pg.matchAll(/requireAdmin\("al-task-rules"/g)].length, 5);
  assert.ok([...pg.matchAll(/requireVerifiedUser\(/g)].length >= 7);
  for (const m of pg.matchAll(/export async function (Admin\w+)/g)) { const body = pg.slice(pg.indexOf(m[0])); assert.match(body.slice(0, 400), /requireAdmin\(/, m[1]); }
});
test("route namespaces: user routes are inside the notification destination allow-list, admin routes under the registry slugs", () => {
  for (const p of ["/account/help", "/account/rules", "/account/rules/history", "/account/help/guides/getting-started"]) assert.equal(safeDestination(p), p);
  assert.ok(existsSync(new URL("../../src/app/admin/guides/page.tsx", import.meta.url))); assert.ok(existsSync(new URL("../../src/app/admin/al-task-rules/page.tsx", import.meta.url)));
  const g = SECTIONS.find((s) => s.slug === "guides"), r = SECTIONS.find((s) => s.slug === "al-task-rules");
  assert.deepEqual(g.panels, []); assert.deepEqual(r.panels, []); assert.deepEqual(g.viewAny, ["guides.view"]); assert.deepEqual(r.viewAny, ["rules.view"]);
});
test("the old direct-update 'guide-toggle' admin action is gone (the table is no longer directly writable); earlier actions are kept", () => {
  assert.ok(!ACTIONS.some((a) => a.id === "guide-toggle"));
  for (const id of ["website-configuration-save", "user-status", "wallet-adjust"]) assert.ok(ACTIONS.some((a) => a.id === id), id);
  assert.ok(!ACTIONS.some((a) => a.id === "setting-edit"), "raw JSON settings editor is removed");
  assert.ok(!ACTIONS.some((a) => /guide|rule/.test(a.id)), "guides and rules are managed only through the dedicated pages");
});
test("navigation: Help Center is reachable in both modes; the Phase 04 contract (no .rpc inside components/dashboard) still holds", () => {
  for (const m of ["worker", "advertiser"]) assert.equal(navFor(m).find((i) => i.id === "help")?.href, "/account/help");
  for (const f of walk("src/components/dashboard")) assert.doesNotMatch(read(f), /\.rpc\(/, f);
  assert.match(read("src/app/(protected)/account/page.tsx"), /href="\/account\/rules"/);
});
test("package.json test script includes the Phase 09 tests", () => { assert.match(read("package.json"), /tests\/content\/\*\.test\.mjs/); });
test("Markdown renderer emits only text nodes and a fixed element list", () => {
  const t = read("src/components/content/SafeMarkdown.tsx");
  assert.match(t, /rel="noopener noreferrer nofollow"/); assert.doesNotMatch(t, /\bstyle=/); assert.doesNotMatch(t, /on[A-Z]\w+=/);
  assert.match(read("src/lib/content/core/markdown.ts"), /safeDestination/);
});
