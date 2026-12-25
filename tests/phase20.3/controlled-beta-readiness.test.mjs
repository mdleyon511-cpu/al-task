import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../../" + path, import.meta.url), "utf8");

test("Phase 20.3 keeps real beta authorization blocked until owner gates are verified", async () => {
  const readiness = await read("docs/phase-20.3-controlled-beta-readiness.md");
  assert.match(readiness, /Beta authorization:\*\* \*\*NO-GO/);
  for (const gate of ["G1 — Repository governance", "G2 — Environment separation", "G3 — Legal and eligibility", "G4 — Recovery", "G5 — Support and incident ownership", "G6 — Observability", "G7 — Test readiness", "G8 — Release approval"]) {
    assert.ok(readiness.includes(gate), `missing authorization gate: ${gate}`);
  }
  assert.match(readiness, /no AL Task Vercel project or deployment/i);
  assert.match(readiness, /dedicated staging database\/project has not been verified/i);
  assert.match(readiness, /full database, Auth and Storage restore drill has not been completed/i);
  assert.match(readiness, /A real beta remains \*\*NO-GO\*\*/);
});

test("the beta boundary excludes minors, production data, live social actions, and financial activity", async () => {
  const readiness = await read("docs/phase-20.3-controlled-beta-readiness.md");
  const matrix = await read("docs/controlled-beta-test-matrix.md");
  const runbook = await read("docs/controlled-beta-operator-runbook.md");
  for (const source of [readiness, matrix, runbook]) {
    assert.match(source, /synthetic/i);
    assert.match(source, /production data/i);
    assert.match(source, /minors|under-age/i);
    assert.match(source, /withdrawals|wallet/i);
  }
  assert.match(matrix, /Not run — out of scope/);
  assert.match(readiness, /Do not invite minors/);
});

test("the test matrix defines stable cases and explicit outcomes", async () => {
  const matrix = await read("docs/controlled-beta-test-matrix.md");
  const ids = [...matrix.matchAll(/^\| (BETA-\d{3}) \|/gm)].map((match) => match[1]);
  assert.equal(ids.length, 20);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, Array.from({ length: 20 }, (_, index) => `BETA-${String(index + 1).padStart(3, "0")}`));
  for (const status of ["PASS", "FAIL", "BLOCKED", "NOT RUN"]) {
    assert.ok(matrix.includes(status), `missing result state: ${status}`);
  }
});

test("the operator runbook requires readiness checks, stop handling, and end-of-window cleanup", async () => {
  const runbook = await read("docs/controlled-beta-operator-runbook.md");
  assert.match(runbook, /Do not schedule while any gate is unknown or blocked/);
  assert.match(runbook, /Stop and incident procedure/);
  assert.match(runbook, /P0/);
  assert.match(runbook, /Revoke temporary tester\/operator access/);
  assert.match(runbook, /does not authorize production deployment or a public beta/);
});

test("feedback template prevents sensitive data from being placed in public reports", async () => {
  const template = await read("docs/templates/controlled-beta-feedback.md");
  for (const sensitive of ["passwords", "one-time codes", "access tokens", "cookies", "identity documents", "wallet addresses", "transaction hashes"]) {
    assert.ok(template.includes(sensitive), `missing sensitive-data warning: ${sensitive}`);
  }
  assert.match(template, /owner-approved private reporting channel/);
  assert.match(template, /public tracker/);
  assert.match(template, /Candidate commit SHA/);
});
