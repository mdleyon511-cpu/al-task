import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SECTIONS } from "../../src/lib/admin/core/sections.ts";
import { navFor } from "../../src/lib/dashboard/core/nav.ts";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const appeals = read("supabase/migrations/20261219120000_phase10_account_appeal_trust.sql");
const reports = read("supabase/migrations/20261219120100_phase10_account_reports.sql");

test("Phase 10 has a permission-gated trust section, report route and both modes' navigation", () => {
  const section = SECTIONS.find(s => s.slug === "account-appeals");
  assert.ok(section);
  assert.deepEqual(section.viewAny, ["trust.view"]);
  assert.ok(SECTIONS.length >= 23);
  for (const mode of ["worker", "advertiser"]) {
    assert.ok(navFor(mode).some(i => i.href === "/account/appeals"));
    assert.ok(navFor(mode).some(i => i.href === "/account/report"));
  }
});

test("appeal records, restriction changes, evidence and reviewer notes are protected and append-only", () => {
  for (const table of ["account_restriction_events","account_appeals","account_appeal_evidence","account_appeal_events","account_appeal_notes"]) {
    assert.match(appeals, new RegExp("alter table public\\\\." + table + " enable row level security"));
  }
  for (const marker of ["are_append_only","aae_append_only","aae_events_append_only","aan_append_only"]) assert.ok(appeals.includes(marker));
  assert.match(appeals, /revoke all on public\\.account_restriction_events,[\\s\\S]*from public, anon, authenticated/);
  const userDetail = appeals.slice(appeals.indexOf("function public.my_account_appeal_detail"), appeals.indexOf("function public.my_account_appeal_submit"));
  assert.doesNotMatch(userDetail, /account_appeal_notes/);
});

test("rejected verification can only be reinstated through a fresh, authorised appeal decision", () => {
  assert.match(appeals, /app\\.phase10_appeal_decision/);
  assert.match(appeals, /private\\.has_admin_permission\\('trust\\.review'\\)/);
  assert.match(appeals, /appeal_verification_evidence_required/);
  assert.match(appeals, /new\\.status = 'verified'/);
});

test("emergency suspension is explicit and creates a restriction event", () => {
  assert.match(appeals, /emergency_restriction_required/);
  assert.match(appeals, /insert into public\\.account_restriction_events/);
  assert.match(read("src/lib/admin/core/actions.ts"), /p_is_emergency: v\\.is_emergency === true/);
});

test("account reports are confidential and never change reported account status", () => {
  assert.match(reports, /ar_select_reporter_or_trust/);
  assert.match(reports, /account_report_events/);
  assert.match(reports, /unique \\(reporter_id, reported_user_id\\)/);
  const submit = reports.slice(reports.indexOf("function public.my_account_report_submit"), reports.indexOf("function public.my_account_reports_list"));
  assert.doesNotMatch(submit, /update public\\.profiles|update public\\.user_network_accounts/);
  const review = reports.slice(reports.indexOf("function public.admin_account_report_review"));
  assert.doesNotMatch(review, /update public\\.profiles|update public\\.user_network_accounts/);
  assert.match(review, /private\\.log_admin_activity\\('account_report_review'/);
});

test("report volume is rate limited and no report function contains ban or suspend side effects", () => {
  assert.match(reports, /interval '24 hours'/);
  assert.match(reports, />= 5/);
  assert.doesNotMatch(reports, /set account_status|set status\\s*=\\s*'suspended'/i);
});

test("appeal and report evidence is served through the registered private evidence route", () => {
  const access = read("src/lib/admin/core/access.ts");
  const route = read("src/app/admin/evidence/route.ts");
  assert.match(access, /"appeal-evidence": \\{ permission: "trust\\.view", table: "account_appeal_evidence", column: "storage_path" \\}/);
  assert.match(route, /decideEvidence/);
  assert.match(route, /createSignedUrl/);
  assert.match(access, /SIGNED_URL_SECONDS = 60/);
});
