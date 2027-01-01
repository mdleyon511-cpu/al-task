import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL("../../" + path, import.meta.url), "utf8");

test("Phase 1.3 keeps current dependency security overrides and integration scripts", async () => {
  const pkg = JSON.parse(await read("package.json"));

  assert.equal(pkg.overrides["js-yaml"], "4.3.3");
  assert.equal(pkg.overrides["@typescript-eslint/typescript-estree"].minimatch, "11.0.25");
  assert.equal(pkg.overrides["@isaacs/nonrecursive-glob-match"], "1.1.14");

  for (const name of [
    "qa:phase-a4-scratch",
    "qa:phase-a5-scratch",
    "qa:phase-a5-phase07-scratch",
    "qa:phase-a5.2-scratch",
    "qa:phase-a5.3-task-rpc-scratch",
    "qa:phase-a5.4-task-proof-storage-scratch",
    "qa:phase-a5.5-email-outbox-mock",
    "qa:phase-a5.6-cron-observability",
    "qa:phase-a6.1-qa-baseline",
    "qa:phase-a6.2-db-security-scratch",
    "qa:phase-a6.3-browser-beta",
    "qa:phase-a6.4-backup-restore",
    "qa:phase-a6.4-local-postgres-drill",
  ]) {
    assert.equal(typeof pkg.scripts[name], "string", `missing package script: ${name}`);
  }
});

test("consolidated PostgreSQL, security and browser workflows run for PRs into main", async () => {
  const workflows = [
    ".github/workflows/phase-a4-postgres-scratch.yml",
    ".github/workflows/phase-a5-phase06-07-scratch.yml",
    ".github/workflows/phase-a5-phase07-support-scratch.yml",
    ".github/workflows/phase-a5.2-phase06-scratch.yml",
    ".github/workflows/phase-a5.3-task-rpc-scratch.yml",
    ".github/workflows/phase-a5.4-task-proof-storage.yml",
    ".github/workflows/phase-a5.5-email-outbox-mock.yml",
    ".github/workflows/phase-a5.6-cron-observability.yml",
    ".github/workflows/phase-a6.1-qa-baseline.yml",
    ".github/workflows/phase-a6.2-database-security-scratch.yml",
    ".github/workflows/phase-a6.3-browser-beta.yml",
    ".github/workflows/phase-a6.4-backup-restore-readiness.yml",
  ];

  for (const path of workflows) {
    const source = await read(path);
    assert.ok(source.includes(["  pull_request:", "    branches:", "      - main"].join("\n")), path);
  }
});

test("the consolidated recovery documents preserve the current Phase 19.2 ledger boundary", async () => {
  const matrix = await read("docs/audits/phase19.2-migration-recovery-matrix.md");
  const runbook = await read("docs/phase-a6.4-backup-restore-runbook.md");

  assert.match(matrix, /ALREADY APPLIED IN PRODUCTION/);
  assert.match(matrix, /do not re-run or propagate/i);
  assert.match(runbook, /Production.*50 applied migrations/i);
  assert.match(runbook, /do not re-run/i);
});
