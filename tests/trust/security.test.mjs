import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { SECTIONS } from "../../src/lib/admin/core/sections.ts";
import { navFor } from "../../src/lib/dashboard/core/nav.ts";
import { EVIDENCE_SOURCES, SIGNED_URL_SECONDS } from "../../src/lib/admin/core/access.ts";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("Phase 10 trust section is protected by the real database permissions", () => {
  const section = SECTIONS.find(s => s.slug === "account-appeals");
  assert.ok(section);
  assert.deepEqual(section.viewAny, ["trust_appeals.view", "trust_reports.view"]);
  for (const mode of ["worker", "advertiser"]) {
    assert.ok(navFor(mode).some(i => i.href === "/account/appeals"));
    assert.ok(navFor(mode).some(i => i.href === "/account/report"));
  }
  assert.ok(existsSync(new URL("../../src/app/admin/account-appeals/restrictions/page.tsx", import.meta.url)));
});

test("user appeal pages use owner-scoped live RPCs and never read internal notes directly", () => {
  const overview = read("src/app/(protected)/account/appeals/page.tsx");
  const details = read("src/app/(protected)/account/appeals/[appealId]/page.tsx");
  const reports = read("src/app/(protected)/account/report/page.tsx");
  assert.match(overview, /trust_my_overview/);
  assert.match(details, /trust_my_appeal/);
  assert.match(reports, /trust_my_reports/);
  for (const source of [overview, details, reports]) assert.doesNotMatch(source, /account_appeal_internal_notes|account_report_internal_notes/);
});

test("Server Actions use the live trust RPC contracts and exact permission codes", () => {
  const actions = read("src/lib/trust/actions.ts");
  const reportActions = read("src/lib/trust/report-actions.ts");
  for (const fn of ["trust_submit_appeal", "trust_add_appeal_evidence", "trust_withdraw_appeal", "trust_submit_account_report", "trust_decide_appeal", "trust_assign_appeal", "trust_admin_add_appeal_note", "trust_restrict_account", "trust_lift_restriction", "trust_create_support_review_ticket", "trust_support_review_reply"]) assert.ok(actions.includes(fn), fn);
  for (const fn of ["trust_assign_report", "trust_resolve_report"]) assert.ok(reportActions.includes(fn), fn);
  for (const p of ["trust_appeals.review", "trust_reports.review", "trust_accounts.restrict"]) assert.ok(actions.includes(p), p);
  assert.doesNotMatch(actions, /admin_account_appeal_|my_account_appeal_|my_account_report_/);
});

test("account evidence bucket and registered path are protected by short-lived signed URLs", () => {
  assert.deepEqual(EVIDENCE_SOURCES["account-appeals"], { permission: "trust_appeals.view", table: "account_appeal_evidence", column: "object_path" });
  assert.equal(SIGNED_URL_SECONDS, 60);
  const route = read("src/app/admin/evidence/route.ts");
  assert.match(route, /decideEvidence/);
  assert.match(route, /createSignedUrl/);
  const actions = read("src/lib/trust/actions.ts");
  assert.match(actions, /storage\\.from\\("account-appeals"\\)/);
  assert.match(actions, /p_object_path: objectPath/);
});

test("reports never automatically restrict, suspend or ban a user", () => {
  const actions = read("src/lib/trust/actions.ts");
  const reports = actions.slice(actions.indexOf("export async function submitAccountReportAction"), actions.indexOf("export async function adminTrustAction"));
  const sql = read("supabase/migrations/20261219084556_phase10_restricted_support_review.sql");
  assert.doesNotMatch(reports, /trust_restrict_account|profiles.*account_status|suspended/);
  assert.match(sql, /review_support_only_for_restricted_accounts/);
  assert.doesNotMatch(sql, /update public\\.profiles/);
  assert.match(read("src/app/admin/account-appeals/reports/page.tsx"), /never triggers an account restriction/);
});

test("restricted accounts can request Support review without gaining general active-user access", () => {
  const sql = read("supabase/migrations/20261219084556_phase10_restricted_support_review.sql");
  for (const fn of ["trust_create_support_review_ticket","trust_support_review_ticket","trust_support_review_reply"]) assert.ok(sql.includes("function public." + fn), fn);
  assert.match(sql, /v_status not in \('restricted'::public\\.account_status, 'suspended'::public\\.account_status\\)/);
  assert.match(sql, /where t\\.id = p_ticket_id\\s+and t\\.user_id = v_uid/);
  assert.match(sql, /revoke all on function public\\.trust_create_support_review_ticket/);
  assert.match(sql, /grant execute on function public\\.trust_support_review_ticket/);
});

test("review routes are gated and use human-review RPCs", () => {
  const queue = read("src/app/admin/account-appeals/page.tsx");
  const detail = read("src/app/admin/account-appeals/[appealId]/page.tsx");
  const reports = read("src/app/admin/account-appeals/reports/page.tsx");
  const restriction = read("src/app/admin/account-appeals/restrictions/page.tsx");
  assert.match(queue, /requireAdmin\\("account-appeals"/);
  assert.match(queue, /trust_admin_list_appeals/);
  assert.match(detail, /trust_admin_get_appeal/);
  assert.match(detail, /trust_admin_reviewers/);
  assert.match(reports, /trust_admin_list_reports/);
  assert.match(restriction, /trust_admin_list_restrictions/);
  assert.match(restriction, /trust_restrict_account|restrict-account/);
  assert.match(restriction, /trust_lift_restriction|lift-restriction/);
});

test("stale un-applied Phase 10 migrations are not part of the codebase", () => {
  for (const path of ["supabase/migrations/20261219120000_phase10_account_appeal_trust.sql","supabase/migrations/20261219120100_phase10_account_reports.sql"]) {
    assert.equal(existsSync(new URL("../../" + path, import.meta.url)), false, path);
  }
});
