import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SECTIONS } from "../../src/lib/admin/core/sections.ts";
import { navFor } from "../../src/lib/dashboard/core/nav.ts";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const appeals = read("supabase/migrations/20261219120000_phase10_account_appeal_trust.sql");
const reports = read("supabase/migrations/20261219120100_phase10_account_reports.sql");

test("Phase 10 trust section and both account-mode navigation links exist", () => {
  const section = SECTIONS.find(s => s.slug === "account-appeals");
  assert.ok(section);
  assert.deepEqual(section.viewAny, ["trust.view"]);
  assert.ok(SECTIONS.length >= 23);
  for (const mode of ["worker", "advertiser"]) {
    assert.ok(navFor(mode).some(i => i.href === "/account/appeals"));
    assert.ok(navFor(mode).some(i => i.href === "/account/report"));
  }
});

test("appeal tables are RLS-protected; evidence and internal notes are append-only", () => {
  for (const table of ["account_restriction_events","account_appeals","account_appeal_evidence","account_appeal_events","account_appeal_notes"]) {
    assert.ok(appeals.includes("alter table public." + table + " enable row level security"), table);
  }
  for (const marker of ["are_append_only","aae_append_only","aae_events_append_only","aan_append_only"]) assert.ok(appeals.includes(marker), marker);
  assert.ok(appeals.includes("revoke all on public.account_restriction_events"));
  const detail = appeals.slice(appeals.indexOf("function public.my_account_appeal_detail"), appeals.indexOf("function public.my_account_appeal_submit"));
  assert.ok(!detail.includes("account_appeal_notes"));
});

test("rejected verification can only be reinstated through a fresh authorised human appeal", () => {
  assert.ok(appeals.includes("app.phase10_appeal_decision"));
  assert.ok(appeals.includes("private.has_admin_permission('trust.review')"));
  assert.ok(appeals.includes("appeal_verification_evidence_required"));
  assert.ok(appeals.includes("new.status = 'verified'"));
  assert.ok(appeals.includes("as $phase10_guard$"));
  assert.ok(appeals.includes("$phase10_guard$;"));
});

test("emergency suspension is explicit and audited; Moderator restriction uses its own permission", () => {
  assert.ok(appeals.includes("emergency_restriction_required"));
  assert.ok(appeals.includes("insert into public.account_restriction_events"));
  assert.ok(appeals.includes("require_admin_permission('trust.restrict')"));
  assert.ok(read("src/lib/admin/core/actions.ts").includes('permission: "trust.restrict"'));
  assert.ok(read("src/lib/admin/core/actions.ts").includes("p_is_emergency: v.is_emergency === true"));
});

test("appeal submission is limited and restricted accounts can still request review", () => {
  assert.ok(appeals.includes("interval '24 hours'"));
  const submit = appeals.slice(appeals.indexOf("function public.my_account_appeal_submit"), appeals.indexOf("function public.my_account_appeal_evidence_add"));
  assert.ok(!submit.includes("update public.profiles"));
  assert.ok(!submit.includes("update public.user_network_accounts"));
  assert.ok(appeals.includes("canAppealRestriction"));
});

test("account reports are confidential and never change reported account status", () => {
  assert.ok(reports.includes("ar_select_reporter_or_trust"));
  assert.ok(reports.includes("account_report_events"));
  assert.ok(reports.includes("unique (reporter_id, reported_user_id)"));
  const submit = reports.slice(reports.indexOf("function public.my_account_report_submit"), reports.indexOf("function public.my_account_reports_list"));
  const review = reports.slice(reports.indexOf("function public.admin_account_report_review"));
  for (const body of [submit, review]) {
    assert.ok(!body.includes("update public.profiles"));
    assert.ok(!body.includes("update public.user_network_accounts"));
  }
  assert.ok(review.includes("private.log_admin_activity('account_report_review'"));
  assert.ok(review.includes("cannot_review_own_request"));
  assert.ok(reports.includes("target_reports_30d"));
  assert.ok(reports.includes("distinct_reporters_30d"));
  assert.ok(reports.includes("reports_by_reporter_30d"));
});

test("report activity is human-review context only; no report count can ban or suspend", () => {
  assert.ok(reports.includes("interval '24 hours'"));
  assert.ok(reports.includes(">= 5"));
  assert.ok(!reports.toLowerCase().includes("set account_status"));
  assert.ok(!reports.toLowerCase().includes("set status = 'suspended'"));
});

test("private evidence is served only through a registered path and short-lived signed URLs", () => {
  const access = read("src/lib/admin/core/access.ts");
  const route = read("src/app/admin/evidence/route.ts");
  assert.ok(access.includes('"appeal-evidence": { permission: "trust.view", table: "account_appeal_evidence", column: "storage_path" }'));
  assert.ok(route.includes("decideEvidence"));
  assert.ok(route.includes("createSignedUrl"));
  assert.ok(access.includes("SIGNED_URL_SECONDS = 60"));
});
