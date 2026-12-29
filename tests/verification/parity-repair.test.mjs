import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const migration = read("supabase/migrations/20261229125300_phase20_5_verification_rpc_parity_repair.sql");
const pipeline = read("src/lib/verification/core/pipeline.ts");
const sharedLimiter = read("src/lib/auth/limiter.ts");

test("verification parity migration restores only the missing non-financial verification surface", () => {
  for (const name of [
    "issue_verification_code",
    "escalate_verification_to_manual_review",
    "is_screenshot_duplicate",
    "record_network_account_screenshot",
    "expire_verification_requests",
    "get_my_verification_state",
    "admin_list_verification_screenshots",
  ]) {
    assert.match(migration, new RegExp("create or replace function public\\." + name + "\\b"), name);
  }
  assert.match(migration, /create table if not exists public\.network_account_screenshots/);
  assert.match(migration, /create unique index if not exists navr_code_hash_key/);
  assert.doesNotMatch(migration, /create or replace function public\.consume_rate_limit/i);
  assert.doesNotMatch(migration, /apply_wallet_transaction|admin_adjust_wallet|admin_complete_withdrawal|admin_review_deposit|admin_review_pro_campaign_request/i);
});

test("private screenshot evidence is append-only, owner/admin readable, and not directly writable", () => {
  assert.match(migration, /alter table public\.network_account_screenshots enable row level security/);
  assert.match(migration, /revoke all on table public\.network_account_screenshots from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant select on table public\.network_account_screenshots to authenticated, service_role/i);
  assert.match(migration, /nas_select_own[\s\S]*?auth\.uid\(\)[\s\S]*?user_id/i);
  assert.match(migration, /nas_select_admin[\s\S]*?private\.has_admin_permission\('verification\.view'\)/i);
  assert.match(migration, /before update or delete on public\.network_account_screenshots/);
  assert.match(migration, /before truncate on public\.network_account_screenshots/);
  assert.match(migration, /constraint nas_sha_key unique \(content_sha256\)/);
  assert.match(migration, /constraint nas_path_key unique \(storage_path\)/);
});

test("verification service functions have explicit service-role-only grants", () => {
  for (const name of [
    "issue_verification_code",
    "escalate_verification_to_manual_review",
    "is_screenshot_duplicate",
    "record_network_account_screenshot",
    "expire_verification_requests",
  ]) {
    assert.match(migration, new RegExp("revoke all on function public\\." + name + "\\([\\s\\S]*?from public, anon, authenticated, service_role", "i"), name + " is revoked from client roles");
    assert.match(migration, new RegExp("grant execute on function public\\." + name + "\\([\\s\\S]*?to service_role", "i"), name + " is granted to service_role");
  }
  assert.match(migration, /revoke all on function public\.get_my_verification_state\(uuid\)[\s\S]*?from public, anon, authenticated, service_role[\s\S]*?grant execute on function public\.get_my_verification_state\(uuid\) to authenticated/i);
  assert.match(migration, /revoke all on function public\.admin_list_verification_screenshots\(uuid\)[\s\S]*?from public, anon, authenticated, service_role[\s\S]*?grant execute on function public\.admin_list_verification_screenshots\(uuid\) to authenticated/i);
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/i);
  assert.match(migration, /auth\.jwt\(\)\s*->> 'role'[\s\S]*?service_role/);
  assert.doesNotMatch(migration, /auth\.role\(\)/);
});

test("user state is owner-scoped and never returns verification hashes", () => {
  const start = migration.indexOf("create or replace function public.get_my_verification_state");
  const end = migration.indexOf("create or replace function public.admin_list_verification_screenshots", start);
  const body = migration.slice(start, end);
  const definitionEnd = body.indexOf("revoke all on function public.get_my_verification_state");
  const definition = body.slice(0, definitionEnd);
  assert.match(definition, /auth\.uid\(\)/);
  assert.match(definition, /r\.user_network_account_id = p_account_id/);
  assert.match(definition, /r\.user_id = v_uid/);
  assert.match(definition, /attempts_remaining/);
  assert.doesNotMatch(definition, /code_hash|review_note|reviewed_by/);
});

test("screenshot submission uses the shared hourly limiter instead of the missing legacy RPC", () => {
  assert.match(pipeline, /d\.limiter\.hit\(/);
  assert.match(pipeline, /verify-shot-hour:/);
  assert.match(pipeline, /12, 60 \* 60_000/);
  assert.doesNotMatch(pipeline, /d\.client\.rpc\("consume_rate_limit"/);
  assert.match(sharedLimiter, /service_hit_rate_limit/);
  assert.match(pipeline, /Too many screenshots in the last hour/);
});

test("post-decision screenshot metadata failure is logged without pretending the committed decision rolled back", () => {
  assert.match(pipeline, /auditWriteFailed = !!rec\.error/);
  assert.match(pipeline, /catch \{\s*auditWriteFailed = true;/);
  assert.match(pipeline, /verification_screenshot_audit_write_failed[\s\S]*?logging must never change the decision/);
  assert.doesNotMatch(pipeline, /void rec;/);
});
