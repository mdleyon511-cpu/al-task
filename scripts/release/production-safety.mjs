import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RELEASE_WORKFLOW_PATH = ".github/workflows/release-preflight.yml";

function rootBlock(lines, key) {
  const start = lines.findIndex((line) => line === key + ":");
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || /^\s/.test(lines[end]) || lines[end].startsWith("#"))) {
    end += 1;
  }
  return lines.slice(start + 1, end);
}

export function auditReleaseWorkflow(source) {
  const issues = [];
  const checks = [];
  if (typeof source !== "string" || !source.trim()) {
    return { ok: false, issues: ["Release workflow is missing or empty."], checks };
  }

  const normalized = source.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const triggers = rootBlock(lines, "on");
  const eventNames = (triggers ?? [])
    .map((line) => line.match(/^  ([A-Za-z_][\w-]*):\s*(?:#.*)?$/))
    .filter(Boolean)
    .map((match) => match[1]);

  if (eventNames.length !== 1 || eventNames[0] !== "workflow_dispatch") {
    issues.push("Release workflow must allow only the manual workflow_dispatch trigger.");
  } else {
    checks.push("Manual dispatch is the only release trigger.");
  }

  const permissions = rootBlock(lines, "permissions");
  const permissionEntries = (permissions ?? [])
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  if (permissionEntries.length !== 1 || permissionEntries[0] !== "contents: read") {
    issues.push("Release workflow permissions must be limited to contents: read.");
  } else {
    checks.push("GitHub token uses least-privilege read-only contents permission.");
  }

  if (!/^\s{4}if:\s*github\.ref\s*==\s*'refs\/heads\/main'\s*$/m.test(normalized)) {
    issues.push("Release job must be restricted to refs/heads/main.");
  } else {
    checks.push("Release job is restricted to the main branch.");
  }

  if (!/^\s{4}environment:\s*\n\s{6}name:\s*\$\{\{\s*inputs\.target\s*\}\}\s*$/m.test(normalized)) {
    issues.push("Release job must be bound to the selected GitHub Environment.");
  } else {
    checks.push("Release job is scoped to the selected GitHub Environment.");
  }

  const targetBlockMatch = normalized.match(/^[ ]{6}target:[ \t]*\n([\s\S]*?)(?=^[ ]{6}[A-Za-z_][\w-]*:[ \t]*$|^[^ \t#])/m);
  const targetBlock = targetBlockMatch?.[1] ?? "";
  const targetChoices = [...targetBlock.matchAll(/^[ ]{10}-[ ]+([A-Za-z0-9_-]+)[ ]*$/gm)].map((match) => match[1]);
  if (
    !targetBlockMatch ||
    !/^[ ]{8}type:[ \t]*choice[ \t]*$/m.test(targetBlock) ||
    !/^[ ]{8}required:[ \t]*true[ \t]*$/m.test(targetBlock) ||
    targetChoices.length !== 2 ||
    targetChoices[0] !== "staging" ||
    targetChoices[1] !== "production"
  ) {
    issues.push("Release target must be a required choice limited to staging or production.");
  } else {
    checks.push("Release target is restricted to staging or production.");
  }

  if (!/^\s{10}ref:\s*\$\{\{\s*github\.sha\s*\}\}\s*$/m.test(normalized)) {
    issues.push("Release workflow must check out the exact approved dispatch commit.");
  } else {
    checks.push("Workflow checks out the exact approved commit SHA.");
  }

  if (!/npm\s+run\s+qa:release-preflight\b/.test(normalized)) {
    issues.push("Release workflow must invoke the non-mutating release preflight.");
  } else {
    checks.push("Workflow invokes the release preflight.");
  }

  const publicSecretName = /^\s{0,20}NEXT_PUBLIC_[A-Z0-9_]*(?:SERVICE_ROLE|SECRET|PASSWORD|ACCESS_TOKEN|PRIVATE_KEY)[A-Z0-9_]*\s*:/im;
  if (publicSecretName.test(normalized)) {
    issues.push("Privileged credentials must never be mapped to NEXT_PUBLIC_ environment names.");
  } else {
    checks.push("No privileged secret is mapped through a NEXT_PUBLIC_ name.");
  }

  const forbiddenOperations = [
    [/\bsupabase\s+db\s+reset\b/i, "Supabase database reset"],
    [/\bsupabase\s+db\s+push\b/i, "automatic Supabase migration push"],
    [/\bsupabase\s+migration\s+up\b/i, "automatic Supabase migration execution"],
    [/\bvercel(?:\.cmd)?\s+deploy\b/i, "Vercel deployment"],
    [/\bnext\s+deploy\b/i, "Next.js deployment"],
    [/\bDROP\s+(?:DATABASE|SCHEMA)\b/i, "database/schema drop"],
    [/\bTRUNCATE(?:\s+TABLE)?\b/i, "table truncate"],
    [/\bDELETE\s+FROM\s+(?:auth|public)\./i, "direct auth/public table deletion"],
  ];

  for (const [pattern, label] of forbiddenOperations) {
    if (pattern.test(normalized)) {
      issues.push("Release preflight must not contain an automated " + label + " operation.");
    }
  }
  if (forbiddenOperations.every(([pattern]) => !pattern.test(normalized))) {
    checks.push("No deployment, database reset or migration execution is embedded in preflight.");
  }

  return { ok: issues.length === 0, issues, checks };
}

export function auditProductionSafety(repoRoot = process.cwd()) {
  const workflowPath = path.resolve(repoRoot, RELEASE_WORKFLOW_PATH);
  let source;
  try {
    source = readFileSync(workflowPath, "utf8");
  } catch {
    return {
      ok: false,
      issues: ["Required release workflow is missing: " + RELEASE_WORKFLOW_PATH + "."],
      checks: [],
    };
  }
  return auditReleaseWorkflow(source);
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
  const result = auditProductionSafety(repoRoot);
  if (!result.ok) {
    console.error("AL Task production safety audit failed.");
    for (const issue of result.issues) console.error("- " + issue);
    process.exitCode = 1;
  } else {
    console.log("AL Task production safety audit passed.");
    for (const check of result.checks) console.log("- " + check);
    console.log("Read-only source audit complete; no deployment or database operation was performed.");
  }
}
