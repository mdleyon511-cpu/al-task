import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEPENDENCY_GATED_PLAN,
  FINANCIAL_EXCLUSIONS,
  MIGRATION_PLAN,
  REGRESSION_PLAN,
  adaptA32MigrationForFinanceExcludedScratch,
  adaptA32RegressionTestForFinanceExcludedScratch,
  extractSqlFunction,
  validateScratchDatabaseUrl,
} from "../../scripts/qa/phase-a4-nonfinancial-scratch-replay.mjs";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("A.4 accepts only the isolated loopback PostgreSQL 17.12 scratch target", () => {
  const accepted = validateScratchDatabaseUrl(
    "postgresql://postgres:local-only@127.0.0.1:5432/al_task_a4_scratch",
  );
  assert.equal(accepted.hostname, "127.0.0.1");
  assert.equal(accepted.pathname, "/al_task_a4_scratch");

  for (const unsafe of [
    "https://127.0.0.1:5432/al_task_a4_scratch",
    "postgresql://postgres:secret@db.example.supabase.co:5432/al_task_a4_scratch",
    "postgresql://postgres:secret@127.0.0.1:5433/al_task_a4_scratch",
    "postgresql://postgres:secret@127.0.0.1:5432/postgres",
    "postgresql://service_role:secret@127.0.0.1:5432/al_task_a4_scratch",
    "postgresql://postgres:secret@127.0.0.1:5432/al_task_a4_scratch?sslmode=require",
  ]) {
    assert.throws(() => validateScratchDatabaseUrl(unsafe));
  }
});

test("A.4 applies only the non-financial base schema and approved security migrations", () => {
  assert.ok(MIGRATION_PLAN.includes("supabase/migrations/20261105120100_foundation_schemas_enums.sql"));
  assert.ok(MIGRATION_PLAN.includes("supabase/migrations/20261105120200_profiles_roles_admin.sql"));
  assert.ok(MIGRATION_PLAN.includes("supabase/migrations/20261105120300_networks_services.sql"));
  assert.ok(MIGRATION_PLAN.includes("supabase/migrations/20261105120400_network_accounts.sql"));
  assert.ok(MIGRATION_PLAN.includes("supabase/migrations/20261117120000_phase05_network_account_management.sql"));
  assert.ok(MIGRATION_PLAN.includes("supabase/migrations/20261226150000_phase_a3_nonfinancial_rls_policies.sql"));
  assert.ok(MIGRATION_PLAN.includes("supabase/migrations/20261226152000_phase_a3_admin_account_status_enforcement.sql"));

  for (const denied of [
    "supabase/migrations/20261105120500_wallet_payments.sql",
    "supabase/migrations/20261105120800_business_functions.sql",
    "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql",
    "supabase/migrations/20261224164549_phase19_2_db_integrity_restore.sql",
    "supabase/migrations/20261226143850_phase_a3_privilege_hardening.sql",
    "supabase/migrations/20261226154000_phase_a3_admin_rpc_authorization.sql",
    "supabase/seed.sql",
  ]) {
    assert.ok(FINANCIAL_EXCLUSIONS.includes(denied), "explicit finance exclusion is missing: " + denied);
    assert.ok(!MIGRATION_PLAN.includes(denied), "excluded migration entered the replay plan: " + denied);
  }

  assert.ok(DEPENDENCY_GATED_PLAN.includes(
    "supabase/migrations/20261226156000_phase_a3_service_verification_rpcs.sql",
  ));
  assert.ok(DEPENDENCY_GATED_PLAN.includes(
    "supabase/migrations/20261226157000_phase_a3_network_event_read_policy.sql",
  ));
  assert.ok(REGRESSION_PLAN.includes("supabase/tests/phase_a3_nonfinancial_rls_test.sql"));
  assert.ok(REGRESSION_PLAN.includes("supabase/tests/phase_a3_storage_ownership_test.sql"));
});

test("A.4 extracts only the exact Phase02 verification-attempt trigger function", () => {
  const base = read("supabase/migrations/20261105120800_business_functions.sql");
  const extracted = extractSqlFunction(base, "private.verification_attempt_before_insert");

  assert.match(extracted, /create or replace function private\.verification_attempt_before_insert/i);
  assert.match(extracted, /for update/i);
  assert.match(extracted, /account_status\s*=\s*'active'/i);
  assert.match(extracted, /verification_code_expired/i);
  assert.match(extracted, /verification_attempts_exhausted/i);
  assert.doesNotMatch(extracted, /launch_campaign|apply_wallet_transaction|create_deposit_request|request_withdrawal/i);
  assert.doesNotMatch(extracted, /create or replace function public\./i);
});

test("A.4 function extractor treats the schema separator as a literal dot", () => {
  const source = [
    "create function privateXverification_attempt_before_insert() returns trigger language plpgsql as $$ begin return new; end; $$;",
    "create function private.verification_attempt_before_insert() returns trigger language plpgsql as $$ begin return new; end; $$;",
  ].join("\n");
  const extracted = extractSqlFunction(source, "private.verification_attempt_before_insert");
  assert.match(extracted, /private\.verification_attempt_before_insert/);
  assert.doesNotMatch(extracted, /privateXverification/);
});

test("A.4 scratch runner and invariants enforce the finance-excluded, disposable-only contract", () => {
  const runner = read("scripts/qa/phase-a4-nonfinancial-scratch-replay.mjs");
  const invariants = read("tests/fixtures/phase-a4/final-invariants.sql");
  const acl = read("tests/fixtures/phase-a4/nonfinancial-acl-baseline.sql");
  const bootstrap = read("tests/fixtures/phase-a4/postgres-bootstrap.sql");

  assert.match(runner, /current_setting\('server_version_num'\)/);
  assert.match(runner, /A4 refuses non-loopback database hosts/);
  assert.match(runner, /hosted Supabase credentials/);
  assert.match(runner, /stagingTouched: false/);
  assert.match(runner, /productionTouched: false/);
  assert.match(invariants, /al_task_a4_scratch/);
  assert.match(invariants, /170012/);
  assert.match(invariants, /finance tables must not be present/);
  assert.match(invariants, /API-executable/);
  assert.match(acl, /finance-excluded ACL baseline/i);
  assert.match(acl, /alter table public\\.profiles enable row level security/i);
  assert.match(acl, /alter table public\\.network_account_evidence enable row level security/i);
  assert.match(bootstrap, /create schema if not exists auth/i);
  assert.match(bootstrap, /create schema if not exists storage/i);
  assert.match(bootstrap, /alter table storage\.objects enable row level security/i);
});


test("A.4 preserves A3.2 non-financial grants/policies while replacing only finance-object verification", () => {
  const source = read("supabase/migrations/20261226150000_phase_a3_nonfinancial_rls_policies.sql");
  const replaySql = adaptA32MigrationForFinanceExcludedScratch(source);

  assert.match(replaySql, /grant select on table public\.profiles to authenticated/i);
  assert.match(replaySql, /create policy profiles_select_own/i);
  assert.match(replaySql, /create policy network_account_evidence_select_admin/i);
  assert.match(replaySql, /expected 21 non-financial policies/);
  assert.match(replaySql, /profile UPDATE allow-list is incorrect/);
  assert.match(replaySql, /service pricing columns are not excluded/);
  assert.match(replaySql, /verification code hash is exposed/);
  assert.match(replaySql, /excluded finance table was imported/);
  assert.doesNotMatch(replaySql, /v_finance_tables/);
  assert.doesNotMatch(replaySql, /finance column public\.%\.% is exposed/);
});


test("A.4 preserves the original owner/stranger/Moderator RLS assertions without creating finance tables", () => {
  const source = read("supabase/tests/phase_a3_nonfinancial_rls_test.sql");
  const replaySql = adaptA32RegressionTestForFinanceExcludedScratch(source);

  assert.match(replaySql, /owner_assertions/);
  assert.match(replaySql, /stranger_assertions/);
  assert.match(replaySql, /moderator_assertions/);
  assert.match(replaySql, /expected 14 consolidated non-financial policies/);
  assert.match(replaySql, /excluded finance table is present/);
  assert.doesNotMatch(replaySql, /select 1 from public\.wallets/i);
  assert.doesNotMatch(replaySql, /perform 1 from public\.payment_methods/i);
  assert.doesNotMatch(replaySql, /v_finance text\[\]/);
});
