import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const codeql = readFileSync(new URL("../../.github/workflows/codeql.yml", import.meta.url), "utf8");
const dependabot = readFileSync(new URL("../../.github/dependabot.yml", import.meta.url), "utf8");
const qualityWorkflow = readFileSync(new URL("../../.github/workflows/phase10-checks.yml", import.meta.url), "utf8");

test("CodeQL runs for main pushes, main pull requests and a weekly schedule", () => {
  assert.match(codeql, /^  push:\s*\n    branches: \[main\]/m);
  assert.match(codeql, /^  pull_request:\s*\n    branches: \[main\]/m);
  assert.match(codeql, /^  schedule:\s*\n    - cron:/m);
  assert.match(codeql, /workflow_dispatch:/);
});

test("CodeQL uses v4 and analyzes JavaScript/TypeScript with the extended suite", () => {
  assert.match(codeql, /github\/codeql-action\/init@v4/);
  assert.match(codeql, /github\/codeql-action\/autobuild@v4/);
  assert.match(codeql, /github\/codeql-action\/analyze@v4/);
  assert.match(codeql, /languages: javascript-typescript/);
  assert.match(codeql, /queries: security-extended/);
});

test("CodeQL token permissions are explicitly least-privilege", () => {
  const permissions = codeql.split("permissions:\n")[1]?.split("\n\n")[0] ?? "";
  const entries = permissions.split("\n").map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(entries.sort(), ["actions: read", "contents: read", "security-events: write"].sort());
  assert.doesNotMatch(permissions, /write-all|contents:\s*write/);
});

test("Dependabot monitors npm and GitHub Actions with weekly schedules", () => {
  assert.match(dependabot, /^version:\s*2\s*$/m);
  assert.match(dependabot, /package-ecosystem:\s*npm/);
  assert.match(dependabot, /package-ecosystem:\s*github-actions/);
  assert.equal((dependabot.match(/interval:\s*weekly/g) ?? []).length, 2);
  assert.match(dependabot, /timezone:\s*Asia\/Dhaka/);
});


test("quality workflow concurrency is isolated per branch and ref", () => {
  assert.match(qualityWorkflow, /group:\s*\$\{\{\s*github\.workflow\s*\}\}-\$\{\{\s*github\.ref\s*\}\}/);
  assert.match(qualityWorkflow, /cancel-in-progress:\s*true/);
});
