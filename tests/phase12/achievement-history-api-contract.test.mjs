import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const sql = read("supabase/migrations/20261219131649_phase12_worker_achievement_history.sql");

test("achievement history RPC is zero-argument, SECURITY INVOKER and rejects unauthenticated callers", () => {
  assert.match(sql, /create or replace function public\.get_my_achievement_history\(\)/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /auth\.uid\(\)/i);
  assert.match(sql, /if v_user_id is null then[\s\S]*?not_authenticated[\s\S]*?28000/i);
  assert.doesNotMatch(sql, /p_user_id|p_worker_id|p_uid|security definer/i);
});

test("history RPC grants execute only to authenticated and performs no writes", () => {
  assert.match(sql, /revoke all on function public\.get_my_achievement_history\(\) from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function public\.get_my_achievement_history\(\) to authenticated/i);
  assert.doesNotMatch(sql, /\b(insert into|update public\.|delete from|truncate)\b/i);
});

test("history RPC returns earned/revoked rows with definition metadata and enforces caller ownership", () => {
  for (const field of ["ua.id", "d.id", "d.code", "d.achievement_type::text", "d.threshold", "d.name", "d.description", "d.sort_order", "ua.status", "ua.earned_at", "ua.revoked_at"]) {
    assert.ok(sql.includes(field), `expected history field: ${field}`);
  }
  assert.match(sql, /from public\.user_achievements ua\s+join public\.achievement_definitions d/i);
  assert.match(sql, /where ua\.user_id = v_user_id/i);
  assert.match(sql, /order by ua\.earned_at desc, d\.sort_order, d\.code/i);
});

test("inactive definitions are visible only to their own award holder or permission-scoped admins", () => {
  assert.match(sql, /create policy ad_select on public\.achievement_definitions[\s\S]*?is_active/i);
  assert.match(sql, /from public\.user_achievements ua[\s\S]*?ua\.user_id = \(select auth\.uid\(\)\)[\s\S]*?ua\.achievement_id = achievement_definitions\.id/i);
  assert.match(sql, /private\.has_any_admin_permission\(array\['rewards\.view', 'rewards\.manage'\]\)/i);
  assert.doesNotMatch(sql, /using\s*\(\s*true\s*\)/i);
});

test("migration does not replace the existing idempotent award writer or mutate history rows", () => {
  assert.doesNotMatch(sql, /create or replace function private\.award_achievements/i);
  assert.doesNotMatch(sql, /on conflict|insert into public\.user_achievements|update public\.user_achievements|delete from public\.user_achievements/i);
});
