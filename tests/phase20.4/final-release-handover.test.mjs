import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../../" + path, import.meta.url), "utf8");

test("Phase 20.4 records the merged Phase 20 baseline and a final NO-GO decision", async () => {
  const decision = await read("docs/phase-20.4-final-release-decision.md");
  assert.match(decision, /Final public-production decision:\*\* \*\*NO-GO/);
  assert.match(decision, /b58b27775c6e770f5a61ec6b00de9cdddd98d70a/);
  assert.match(decision, /\\[#73\\]/);
  assert.match(decision, /\\[#74\\]/);
  assert.match(decision, /\\[#75\\]/);
  assert.match(decision, /public launch and real beta remain NO-GO/i);
  assert.match(decision, /Issue #72 remains open/);
});

test("all eight release gates are explicitly tracked and none is falsely marked complete", async () => {
  const decision = await read("docs/phase-20.4-final-release-decision.md");
  const readiness = await read("docs/phase-20.3-controlled-beta-readiness.md");
  for (const gate of [
    "G1 — Repository governance",
    "G2 — Environment separation",
    "G3 — Legal and eligibility",
    "G4 — Recovery",
    "G5 — Support and incident ownership",
    "G6 — Observability",
    "G7 — Controlled test evidence",
    "G8 — Release approval",
  ]) {
    assert.ok(decision.includes(gate), `missing final gate: ${gate}`);
    assert.ok(readiness.includes(gate.replace("Controlled test evidence", "Test readiness")) || readiness.includes(gate), `missing Phase 20.3 gate: ${gate}`);
  }
  assert.match(decision, /NO-GO — owner setup not verified/);
  assert.match(decision, /NO-GO — staging not verified/);
  assert.match(decision, /NO-GO — approved documents absent/);
  assert.match(decision, /NO-GO — restore drill absent/);
  assert.match(decision, /NO-GO — contacts\/ownership not established/);
  assert.match(decision, /NO-GO — hosted collection unverified/);
  assert.match(decision, /NO-GO — matrix prepared, not executed/);
  assert.match(decision, /NO-GO — no approval recorded/);
});

test("the final evidence distinguishes automated CI from hosted or database certification", async () => {
  const decision = await read("docs/phase-20.4-final-release-decision.md");
  assert.match(decision, /963 total, 889 passed, 0 failed, 74 skipped/);
  assert.match(decision, /211 total, 172 passed, 0 failed, 39 skipped/);
  assert.match(decision, /21 passed, 0 failed, 0 skipped/);
  assert.match(decision, /0 errors, 28 warnings/);
  assert.match(decision, /51736246198/);
  assert.match(decision, /51736246199/);
  assert.match(decision, /Skipped tests are not evidence/);
  assert.match(decision, /No AL Task Vercel project/);
  assert.match(decision, /no dedicated staging database\/project was verified/);
});

test("the operational packet makes role acceptance and unresolved infrastructure explicit", async () => {
  const handover = await read("docs/phase-20.4-operations-handover.md");
  assert.match(handover, /accountable operator has not yet accepted handover/);
  assert.match(handover, /Unassigned in this handover/);
  assert.match(handover, /contact not configured/);
  assert.match(handover, /No Vercel project exists/);
  assert.match(handover, /A backup script is not proof of recoverability/);
  assert.match(handover, /Do not execute.*against production/);
  assert.match(handover, /prepared but unaccepted/);
});

test("the release approval template is fail-closed and requires separate owner and reviewer decisions", async () => {
  const template = await read("docs/templates/production-release-approval.md");
  assert.match(template, /Default status is NO-GO/);
  assert.match(template, /Any unchecked applicable item means \*\*NO-GO\*\*/);
  assert.match(template, /Independent reviewer decision and signature/);
  assert.match(template, /must be different from release owner/);
  assert.match(template, /Both approvals must match/);
  assert.match(template, /As of 25 December 2026, AL Task is \*\*NO-GO\*\*/);
  assert.match(template, /No owner\/independent reviewer GO approval is recorded/);
});

test("handover preserves the safety boundary for production data, live activity and participant eligibility", async () => {
  const decision = await read("docs/phase-20.4-final-release-decision.md");
  const handover = await read("docs/phase-20.4-operations-handover.md");
  for (const source of [decision, handover]) {
    assert.match(source, /Do not invite minors|under-age participants/i);
    assert.match(source, /production data/);
    assert.match(source, /production credentials|production secret/);
    assert.match(source, /wallet|financial|crypto/i);
    assert.match(source, /NO-GO/);
  }
  assert.match(decision, /No Vercel project\/deployment, Supabase project\/branch/);
});
