import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { auditProductionSafety, auditReleaseWorkflow, RELEASE_WORKFLOW_PATH } from "../../scripts/release/production-safety.mjs";

const workflow = readFileSync(new URL("../../" + RELEASE_WORKFLOW_PATH, import.meta.url), "utf8");

test("checked-in release workflow passes the production safety policy", () => {
  const result = auditProductionSafety(new URL("../..", import.meta.url).pathname);
  assert.equal(result.ok, true, result.issues.join("; "));
  assert.ok(result.checks.length >= 7);
});

test("release workflow rejects automatic push and pull request triggers", () => {
  const withPush = workflow.replace("on:\n  workflow_dispatch:", "on:\n  push:\n    branches: [main]\n  workflow_dispatch:");
  const pushResult = auditReleaseWorkflow(withPush);
  assert.ok(pushResult.issues.some((issue) => issue.includes("only the manual workflow_dispatch")));
  const withPullRequest = workflow.replace("on:\n  workflow_dispatch:", "on:\n  pull_request_target:\n  workflow_dispatch:");
  const prResult = auditReleaseWorkflow(withPullRequest);
  assert.ok(prResult.issues.some((issue) => issue.includes("only the manual workflow_dispatch")));
});

test("release job must remain main-only", () => {
  const changed = workflow.replace("if: github.ref == 'refs/heads/main'", "if: github.ref == 'refs/heads/feature'");
  const result = auditReleaseWorkflow(changed);
  assert.ok(result.issues.some((issue) => issue.includes("refs/heads/main")));
});

test("release job must remain protected by the selected GitHub Environment", () => {
  const changed = workflow.replace("name: ${{ inputs.target }}", "name: staging");
  const result = auditReleaseWorkflow(changed);
  assert.ok(result.issues.some((issue) => issue.includes("selected GitHub Environment")));
});

test("release target choices cannot be expanded beyond staging and production", () => {
  const changed = workflow.replace("          - production", "          - production\n          - development");
  const result = auditReleaseWorkflow(changed);
  assert.ok(result.issues.some((issue) => issue.includes("staging or production")));
});

test("workflow token permissions cannot be expanded", () => {
  const changed = workflow.replace("  contents: read", "  contents: write\n  actions: write");
  const result = auditReleaseWorkflow(changed);
  assert.ok(result.issues.some((issue) => issue.includes("contents: read")));
});

test("workflow must check out the reviewed dispatch commit", () => {
  const changed = workflow.replace("ref: ${{ github.sha }}", "ref: main");
  const result = auditReleaseWorkflow(changed);
  assert.ok(result.issues.some((issue) => issue.includes("exact approved dispatch commit")));
});

test("database reset, migration execution and production deploy commands are rejected", () => {
  for (const command of [
    "run: supabase db reset --linked",
    "run: supabase db push --linked",
    "run: supabase migration up",
    "run: vercel deploy --prod",
    "run: DROP SCHEMA public CASCADE",
    "run: TRUNCATE TABLE public.profiles",
  ]) {
    const result = auditReleaseWorkflow(workflow + "\n" + command + "\n");
    assert.equal(result.ok, false, "Expected rejection for " + command);
    assert.ok(result.issues.some((issue) => issue.includes("must not contain an automated")));
  }
});

test("privileged values cannot be mapped to NEXT_PUBLIC environment names", () => {
  const changed = workflow + "\n          NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}\n";
  const result = auditReleaseWorkflow(changed);
  assert.ok(result.issues.some((issue) => issue.includes("NEXT_PUBLIC_")));
});

test("missing release workflow fails closed", () => {
  const result = auditProductionSafety("/path/that/does/not/exist");
  assert.equal(result.ok, false);
  assert.ok(result.issues[0].includes(RELEASE_WORKFLOW_PATH));
});
