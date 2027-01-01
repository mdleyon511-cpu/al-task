import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const md5 = (path) => createHash("md5").update(readFileSync(resolve(root, path))).digest("hex");

const recovered = [
  ["supabase/migrations/20261219055922_phase10_account_appeals_trust.sql", "11cb55eef97fbcda3ae2f16a586a755d"],
  ["supabase/migrations/20261219071843_phase10_trust_user_read_api.sql", "fba08b9f900f9cd1fad5a432b0202d06"],
  ["supabase/migrations/20261219072030_phase10_evidence_path_hardening.sql", "8256626ebea25546422dc452234c6f37"],
  ["supabase/migrations/20261219072908_phase10_restriction_state_safety.sql", "4bdbef09c23b8ed6989d4b39bacd91ac"],
  ["supabase/migrations/20261231122250_phase_dashboard_public_read_compatibility.sql", "574f96488521d4c8de27bfb95dfe78e5"],
  ["supabase/migrations/20261231122559_phase_dashboard_network_history.sql", "e7df7701c4c18708e72bdbe25c08f8e1"],
];

test("recovered hosted migrations remain byte-for-byte identical to their recorded SQL", () => {
  for (const [path, expected] of recovered) {
    assert.equal(md5(path), expected, path);
  }
});

test("the canonical Phase 10 account_reports table migration precedes its read API and Phase 16.4 consumer", () => {
  const creatorPath = "supabase/migrations/20261219055922_phase10_account_appeals_trust.sql";
  const readApiPath = "supabase/migrations/20261219071843_phase10_trust_user_read_api.sql";
  const followUpPath = "supabase/migrations/20261219072030_phase10_evidence_path_hardening.sql";
  const safetyPath = "supabase/migrations/20261219072908_phase10_restriction_state_safety.sql";
  const consumerPath = "supabase/migrations/20261223075156_phase16_4_cleanup_report_processing_analytics_refresh.sql";

  assert.match(read(creatorPath), /create table public\.account_reports\s*\(/i);
  assert.match(read(readApiPath), /to_regclass\('public\.account_reports'\) is null/i);
  assert.match(read(consumerPath), /alter table public\.account_reports/i);
  assert.ok(creatorPath < readApiPath && readApiPath < followUpPath && followUpPath < safetyPath && safetyPath < consumerPath);
});

test("the Phase 05/06 operator precheck contains no database mutation statements", () => {
  const sql = read("supabase/prechecks/phase05_06_reconciliation_precheck.sql")
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");

  assert.match(sql, /\bselect\b/i);
  assert.doesNotMatch(
    sql,
    /^\s*(?:insert|update|delete|merge|alter|drop|create|truncate|grant|revoke|call|do)\b/im,
  );
});
