import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PRODUCTION_REF, assertEndpoints, assertRestoreTarget, diffRows, redact, safeObjectPath, sha256, verifyFiles } from "../../scripts/recovery/lib.mjs";
import { sanitizeAuthConfig } from "../../scripts/recovery/auth-config-inventory.mjs";

// MD5 of supabase_migrations.schema_migrations.statements in Production, captured 2026-12-30.
const RECOVERED = {
  "20261219055922_phase10_account_appeals_trust.sql": "11cb55eef97fbcda3ae2f16a586a755d",
  "20261219071843_phase10_trust_user_read_api.sql": "fba08b9f900f9cd1fad5a432b0202d06",
  "20261219072030_phase10_evidence_path_hardening.sql": "8256626ebea25546422dc452234c6f37",
  "20261219072908_phase10_restriction_state_safety.sql": "4bdbef09c23b8ed6989d4b39bacd91ac",
};
const OTHER = "abcdefghijklmnopqrst";
const STORAGE_REFERENCE_SQL = readFileSync(new URL("../../supabase/recovery/storage-references.sql", import.meta.url), "utf8");
const PHASE0506_PRECHECK = readFileSync(new URL("../../supabase/prechecks/phase05_06_reconciliation_precheck.sql", import.meta.url), "utf8");
const RECOVERY_LIB = readFileSync(new URL("../../scripts/recovery/lib.mjs", import.meta.url), "utf8");
const RECOVERY_BACKUP = readFileSync(new URL("../../scripts/recovery/backup.mjs", import.meta.url), "utf8");

test("recovered Phase 10 migrations still match the Production ledger byte for byte", () => {
  for (const [file, md5] of Object.entries(RECOVERED)) {
    const bytes = readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url));
    assert.equal(createHash("md5").update(bytes.toString("utf8").replaceAll("\r\n", "\n")).digest("hex"), md5, file);
  }
});

test("Storage reference audit covers every AL Task file-path column without returning object paths", () => {
  for (const source of [
    "public.profiles.avatar_url",
    "public.network_account_verification_requests.screenshot_path",
    "public.network_account_verification_attempts.screenshot_path",
    "public.network_account_evidence.evidence_screenshot_path",
    "public.network_account_screenshots.storage_path",
    "public.task_submissions.proof_screenshot_path",
    "public.deposit_requests.screenshot_path",
    "public.support_attachments.bucket/object_path",
    "public.account_appeal_evidence.bucket/object_path",
    "private.temporary_file_cleanup_queue.bucket_id/object_path",
  ]) {
    assert.ok(STORAGE_REFERENCE_SQL.includes(source), `missing Storage reference source: ${source}`);
  }
  assert.match(STORAGE_REFERENCE_SQL, /left join storage\.objects/i);
  assert.match(STORAGE_REFERENCE_SQL, /where o\.name is null/i);
  assert.match(STORAGE_REFERENCE_SQL, /select s\.source/i);
  assert.doesNotMatch(STORAGE_REFERENCE_SQL.split(/select s\.source/i).at(-1), /r\.object_path\s*,/i,
    "the query result must expose aggregate counts, not object paths");
});

test("Phase 05/06 Production reconciliation precheck is strictly read-only and covers known drift", () => {
  const executable = PHASE0506_PRECHECK
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*--.*$/gm, "")
    .trim();
  // Semicolons may legitimately appear inside quoted explanatory string literals.
  // Check the inventory starts with its expected CTE and reject mutating SQL verbs at statement boundaries.
  assert.match(executable, /^with expected\(version, name\) as/i);
  assert.match(executable, /select e\.version, e\.name/i);
  assert.match(executable, /select\s+has_column_privilege/i);
  assert.doesNotMatch(executable, /(?:^|;)\s*(?:insert|update|delete|create|alter|drop|truncate|grant|revoke|call|copy)\b/i,
    "precheck may contain only SELECT or WITH statements");
  for (const [schemaName, objectName] of [
    ["public", "network_account_events"],
    ["public", "network_account_screenshots"],
    ["public", "campaign_events"],
    ["public", "pro_campaign_requests"],
    ["private", "rate_limits"],
    ["private", "identifier_backfill_log"],
    ["private", "rate_limit_buckets"],
  ]) {
    assert.ok(PHASE0506_PRECHECK.includes(`('${schemaName}','${objectName}',`),
      `missing reconciliation inventory item: ${schemaName}.${objectName}`);
  }
  assert.match(PHASE0506_PRECHECK, /duplicate_verification_code_hash_groups/);
  assert.match(PHASE0506_PRECHECK, /live_identifier_rows_with_percent_escapes/);
});

test("restore never targets Production and hosted targets need explicit approval", () => {
  assert.throws(() => assertRestoreTarget({ ref: PRODUCTION_REF, sourceRef: "local", approvedRef: PRODUCTION_REF }), /never a restore target/);
  assert.throws(() => assertRestoreTarget({ ref: OTHER, sourceRef: OTHER, approvedRef: OTHER }), /same project/);
  assert.throws(() => assertRestoreTarget({ ref: OTHER, sourceRef: PRODUCTION_REF }), /approved disposable target/);
  assert.doesNotThrow(() => assertRestoreTarget({ ref: OTHER, sourceRef: PRODUCTION_REF, approvedRef: OTHER }));
});

test("database and API URLs must both belong to the declared project", () => {
  const api = `https://${OTHER}.supabase.co`;
  assert.doesNotThrow(() => assertEndpoints({ ref: OTHER, apiUrl: api, dbUrl: `postgresql://postgres.${OTHER}:x@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres` }));
  assert.throws(() => assertEndpoints({ ref: OTHER, apiUrl: api, dbUrl: `postgresql://postgres:x@db.${PRODUCTION_REF}.supabase.co:5432/postgres` }), /Database URL/);
  assert.throws(() => assertEndpoints({ ref: "local", apiUrl: api, dbUrl: "postgresql://postgres:x@127.0.0.1:54322/postgres" }), /local/);
});

test("tampered or escaping bundle files are rejected", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "al-task-test-"));
  try {
    writeFileSync(path.join(dir, "data.sql"), "synthetic");
    await verifyFiles(dir, { files: [{ path: "data.sql", sha256: sha256("synthetic") }] });
    await assert.rejects(
      verifyFiles(dir, { files: [{ path: "data.sql", sha256: sha256("other") }] }),
      (error) => {
        assert.match(error.message, /checksum mismatch/i);
        assert.doesNotMatch(error.message, /data\.sql/, "checksum errors must not disclose object/file paths");
        return true;
      },
    );
    await assert.rejects(verifyFiles(dir, { files: [{ path: "../x", sha256: sha256("x") }] }), /unsafe file path/i);
    assert.throws(() => safeObjectPath(dir, "bucket", "a/../../x"), /Unsafe/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("backup mutation-detection errors suppress Storage object paths", () => {
  assert.match(RECOVERY_BACKUP, /sensitive diff details were suppressed/);
  assert.doesNotMatch(RECOVERY_BACKUP, /moved\.slice\(0,\s*10\).*join/);
});

test("database and file-integrity errors suppress user data and Storage paths", () => {
  assert.match(RECOVERY_LIB, /diagnostic output suppressed/);
  assert.doesNotMatch(RECOVERY_LIB, /redact\(r\.stderr/);
  assert.match(RECOVERY_LIB, /Recovery bundle checksum mismatch; restore stopped/);
  assert.doesNotMatch(RECOVERY_LIB, /Checksum mismatch: \$\{f\.path\}/);
});

test("errors and the Auth inventory never carry secrets", () => {
  assert.doesNotMatch(redact("failed postgresql://postgres:hunter2@host/db eyJa.bbb.ccc"), /hunter2|eyJa/);
  const out = sanitizeAuthConfig({ smtp_pass: "hunter2", external_google_secret: "s3cr3t", external_google_enabled: true, jwt_exp: 3600, hook_custom_uri: "" });
  assert.deepEqual(out, { external_google_enabled: true, external_google_secret: "set", hook_custom_uri: "not set", jwt_exp: 3600, smtp_pass: "set" });
});

test("differences are reported as missing, extra and changed", () => {
  assert.deepEqual(diffRows([["t", "a", "1"], ["t", "b", "2"]], [["t", "b", "3"], ["t", "c", "1"]]), { missing: ["t a"], extra: ["t c"], changed: ["t b"] });
});
