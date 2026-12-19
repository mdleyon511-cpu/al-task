import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");

const statsMigration = read("supabase/migrations/20261219125038_phase12_worker_stats_foundation.sql");
const progressMigration = read("supabase/migrations/20261219130531_phase12_worker_progress_api.sql");
const historyMigration = read("supabase/migrations/20261219131649_phase12_worker_achievement_history.sql");

test("all three Phase 12 SQL migrations exist and remain separately versioned", () => {
  assert.match(statsMigration, /create or replace function public\.get_my_worker_stats\(\)/i);
  assert.match(progressMigration, /create or replace function public\.get_my_worker_progress\(\)/i);
  assert.match(historyMigration, /create or replace function public\.get_my_achievement_history\(\)/i);
  assert.match(statsMigration, /security invoker/i);
  assert.match(progressMigration, /security invoker/i);
  assert.match(historyMigration, /security invoker/i);
  for (const sql of [statsMigration, progressMigration, historyMigration]) {
    assert.match(sql, /set search_path = ''/i);
    assert.match(sql, /auth\.uid\(\)/i);
    assert.doesNotMatch(sql, /p_user_id|p_worker_id|p_uid/i);
  }
});

test("worker progress RPC is read-only and milestone thresholds are database-driven", () => {
  assert.match(progressMigration, /where d\.is_active/i);
  assert.match(progressMigration, /jsonb_agg/i);
  assert.match(progressMigration, /task_milestones/i);
  assert.match(progressMigration, /earnings_milestones/i);
  assert.match(progressMigration, /revoke all on function public\.get_my_worker_progress\(\) from public, anon, authenticated, service_role/i);
  assert.match(progressMigration, /grant execute on function public\.get_my_worker_progress\(\) to authenticated/i);
  assert.doesNotMatch(progressMigration, /\b(insert into|update public\.|delete from|truncate)\b/i);
  assert.doesNotMatch(progressMigration, /award_achievements|user_achievements/i);
});

test("history policy retains active catalogue visibility plus the caller-own inactive-history exception", () => {
  assert.match(historyMigration, /create policy ad_select on public\.achievement_definitions/i);
  assert.match(historyMigration, /is_active/i);
  assert.match(historyMigration, /from public\.user_achievements ua[\s\S]*?ua\.user_id = \(select auth\.uid\(\)\)[\s\S]*?ua\.achievement_id = achievement_definitions\.id/i);
  assert.match(historyMigration, /private\.has_any_admin_permission\(array\['rewards\.view', 'rewards\.manage'\]\)/i);
  assert.match(historyMigration, /grant execute on function public\.get_my_achievement_history\(\) to authenticated/i);
  assert.doesNotMatch(historyMigration, /using\s*\(\s*true\s*\)/i);
  assert.doesNotMatch(historyMigration, /\b(insert into public\.user_achievements|update public\.user_achievements|delete from public\.user_achievements)\b/i);
});

test("Phase 12 never replaces the established award writer or submission finalizer", () => {
  for (const sql of [statsMigration, progressMigration, historyMigration]) {
    assert.doesNotMatch(sql, /create or replace function private\.award_achievements/i);
    assert.doesNotMatch(sql, /create or replace function private\.finalize_submission/i);
  }
  const foundation = read("supabase/tests/database/26_phase12_foundation.test.sql");
  assert.match(foundation, /on conflict \(user_id, achievement_id\) do nothing/i);
  assert.match(foundation, /perform private\.award_achievements/i);
  assert.match(foundation, /set status = ''paid''/i);
  assert.match(foundation, /rejection branch only/i);
});

test("the three database suites cover foundation, progress metrics, and achievement history isolation", () => {
  const foundation = read("supabase/tests/database/26_phase12_foundation.test.sql");
  const progress = read("supabase/tests/database/27_phase12_progress_api.test.sql");
  const history = read("supabase/tests/database/28_phase12_achievement_history.test.sql");
  assert.match(foundation, /begin;[\s\S]*?select plan\(24\);[\s\S]*?finish\(\);[\s\S]*?rollback;/i);
  assert.match(progress, /select plan\(35\)/i);
  assert.match(progress, /lifetime earnings include worker reward only, not the \$100 deposit/i);
  assert.match(progress, /other worker/i);
  assert.match(history, /select plan\(27\)/i);
  assert.match(history, /cannot see another worker inactive definition/i);
  assert.match(history, /cannot enumerate inactive definitions/i);
});

test("worker dashboard overview is wired to the authenticated progress loader", () => {
  const page = read("src/app/(dashboard)/worker/page.tsx");
  assert.match(page, /requireMode\("worker", "\/worker"\)/);
  assert.match(page, /loadWorkerProgress\(db\)/);
  assert.match(page, /WorkerProgressOverview/);
  assert.match(page, /Promise\.all/);
});

test("dedicated progress page is worker-mode gated and loads both progress and history", () => {
  const page = read("src/app/(dashboard)/worker/progress/page.tsx");
  assert.match(page, /requireMode\("worker", "\/worker\/progress"\)/);
  assert.match(page, /loadWorkerProgressPage\(db\)/);
  const loader = read("src/lib/tasks/core/progress-data.ts");
  assert.match(loader, /get_my_worker_progress/);
  assert.match(loader, /get_my_achievement_history/);
  assert.match(loader, /toWorkerProgress\(data\)/);
  assert.match(loader, /toAchievementHistory\(data\)/);
  assert.doesNotMatch(loader, /service_role|SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE_KEY/i);
});

test("worker sidebar exposes the dedicated progress page without changing advertiser navigation", () => {
  const nav = read("src/lib/dashboard/core/nav.ts");
  assert.match(nav, /id: "progress", label: "My Progress", href: "\/worker\/progress", icon: "trophy"/);
  const testFile = read("tests/dashboard/modes-nav.test.mjs");
  assert.match(testFile, /\/worker\/progress/);
});

test("task actions refresh the progress route after successful task mutations", () => {
  const actions = read("src/lib/tasks/actions.ts");
  assert.match(actions, /revalidatePath\("\/worker\/progress"\)/);
  assert.match(actions, /if \(r\.status === "success"\)/);
});

test("Phase 12 contract tests are included in the repository's default CI test command", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts.test, /tests\/phase12\/\*\.test\.mjs/);
  assert.match(pkg.scripts.test, /node --test/);
});
