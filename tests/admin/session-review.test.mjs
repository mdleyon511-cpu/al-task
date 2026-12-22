import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseAdminSessionReview, summarizeAdminUserAgent } from "../../src/lib/admin/core/session-review.ts";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("session review parser accepts only the safe metadata contract", () => {
  const parsed = parseAdminSessionReview({
    items: [{
      username: "leyon",
      role_codes: ["super_admin"],
      created_at: "2026-12-22T10:00:00Z",
      last_refreshed_at: "2026-12-22T12:00:00Z",
      not_after: null,
      aal: "aal2",
      ip_prefix: "203.0.113.0/24",
      user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0",
      is_current_session: true,
      session_limit_state: "no_limit",
      access_token: "must-not-be-read",
      refresh_token: "must-not-be-read",
    }],
    total_count: 1,
    limit: 25,
    offset: 0,
  });
  assert.ok(parsed);
  assert.equal(parsed.totalCount, 1);
  assert.equal(parsed.items[0].is_current_session, true);
  assert.equal(parsed.items[0].ip_prefix, "203.0.113.0/24");
  assert.equal("access_token" in parsed.items[0], false);
  assert.equal("refresh_token" in parsed.items[0], false);
});

test("session review parser rejects malformed or incomplete RPC data", () => {
  assert.equal(parseAdminSessionReview(null), null);
  assert.equal(parseAdminSessionReview([]), null);
  assert.equal(parseAdminSessionReview({ items: [], total_count: "many", limit: 25, offset: 0 }), null);
  assert.equal(parseAdminSessionReview({
    items: [{ is_current_session: "true", session_limit_state: "active", role_codes: [] }],
    total_count: 1, limit: 25, offset: 0,
  }), null);
});

test("session review parser bounds paging, strings and role list size", () => {
  const parsed = parseAdminSessionReview({
    items: [{
      username: "u".repeat(100), role_codes: Array.from({ length: 20 }, (_, i) => `role_${i}`),
      created_at: "not-a-date", last_refreshed_at: null, not_after: null, aal: "aal9",
      ip_prefix: "i".repeat(100), user_agent: "a".repeat(400),
      is_current_session: false, session_limit_state: "within_limit",
    }],
    total_count: 999, limit: 500, offset: -5,
  });
  assert.ok(parsed);
  assert.equal(parsed.limit, 100);
  assert.equal(parsed.offset, 0);
  assert.equal(parsed.items[0].username?.length, 40);
  assert.equal(parsed.items[0].role_codes.length, 12);
  assert.equal(parsed.items[0].created_at, null);
  assert.equal(parsed.items[0].aal, null);
  assert.equal(parsed.items[0].ip_prefix?.length, 50);
  assert.equal(parsed.items[0].user_agent.length, 160);
});

test("user-agent display is reduced to browser and platform, not raw client details", () => {
  assert.equal(summarizeAdminUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/131.0.0.0 Safari/537.36"), "Chrome on Windows");
  assert.equal(summarizeAdminUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17 Safari/605.1"), "Safari on iOS");
  assert.equal(summarizeAdminUserAgent(""), "Device details unavailable");
});

test("Phase 14.5 SQL and UI keep session review read-only and Super Admin-only", () => {
  const migration = read("supabase/migrations/20261222150328_phase14_5_admin_session_review.sql");
  const sections = read("src/lib/admin/core/sections.ts");
  const page = read("src/components/phase06/SectionView.tsx");
  const panel = read("src/components/phase06/AdminSessionReviewPanel.tsx");
  assert.match(migration, /where r\.code = 'super_admin'[\s\S]*?admin_security\.sessions_view/);
  assert.match(migration, /private\.require_admin_permission\('admin_security\.sessions_view'\)/);
  assert.match(migration, /if not private\.is_super_admin\(\)/);
  assert.match(migration, /set search_path = ''/);
  assert.match(migration, /security invoker[\s\S]*?admin_security_session_review/);
  assert.match(migration, /set_masklen\(s\.ip, 24\)/);
  assert.match(migration, /set_masklen\(s\.ip, 64\)/);
  assert.match(migration, /left\(coalesce\(s\.user_agent, ''\), 160\)/);
  assert.doesNotMatch(migration, /s\.(access_token|refresh_token|refresh_token_hmac_key|refresh_token_counter)/i);
  assert.match(migration, /where exists \([\s\S]*?public\.admin_user_roles[\s\S]*?ur\.user_id = s\.user_id/);
  assert.match(sections, /admin_security_role_audit_view/);
  assert.match(page, /permissions\.has\("admin_security\.sessions_view"\)/);
  assert.match(panel, /does not revoke or terminate sessions/);
});
