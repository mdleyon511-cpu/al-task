// Integration-helper test: runs only inside the UNPACKED Phase 08 package (where phase08-manifest.json sits at the root).
// Checks that the package is exactly what the manifest says and contains nothing it must not contain.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const inPackage = existsSync(join(root, "phase08-manifest.json")) && !existsSync(join(root, "package.json"));
const skip = inPackage ? false : "only meaningful inside the unpacked Phase 08 package";
// Package-level files: documentation and checksum lists about the package itself. They are covered by PHASE08_MANIFEST.sha256 (test P5), not by phase08-manifest.json.
const PKG_LEVEL = new Set(["phase08-manifest.json", "SHA256SUMS.txt", "PHASE08_MANIFEST.sha256", "PHASE08_README.md", "PHASE08_TEST_REPORT.md", "PHASE08_MIGRATION_GUIDE.md", "README.md"]);
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const rel = (p) => relative(root, p).split("\\").join("/");
const lf = (s) => s.replace(/\r\n/g, "\n");
const TEXT = /\.(ts|tsx|mjs|js|json|md|css|txt|sql|toml|example)$/i;
const hash = (r) => createHash("sha256").update(TEXT.test(r) ? Buffer.from(lf(readFileSync(join(root, r), "utf8"))) : readFileSync(join(root, r))).digest("hex");

test("P1 every file in the package is in the manifest with the right hash, and vice versa", { skip }, () => {
  const mf = JSON.parse(readFileSync(join(root, "phase08-manifest.json"), "utf8"));
  const listed = new Map(mf.files.map((f) => [f.path, f]));
  const actual = walk(root).map(rel).filter((r) => !PKG_LEVEL.has(r));
  for (const r of actual) { assert.ok(listed.has(r), `not in manifest: ${r}`); assert.equal(hash(r), listed.get(r).sha256, `hash: ${r}`); }
  for (const p of listed.keys()) assert.ok(actual.includes(p), `missing from package: ${p}`);
});
test("P2 no secrets, env files, git data, build output or dependencies are packaged", { skip }, () => {
  for (const r of walk(root).map(rel)) {
    assert.ok(!r.split("/").some((s) => /^\.env/i.test(s) || ["node_modules", ".git", ".next", ".temp", ".phase04-backup", ".phase06-backup", ".phase08-backup"].includes(s)), r);
    assert.ok(!/\.(pem|key|p12|pfx)$/i.test(r), r);
  }
});
test("P3 no file contains a key-like secret", { skip }, () => {
  const re = [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/, /sb_secret_[A-Za-z0-9_-]{10,}/, /-----BEGIN (RSA |EC )?PRIVATE KEY-----/, /service_role['"]?\s*[:=]\s*['"][A-Za-z0-9._-]{30,}/];
  for (const r of walk(root).map(rel).filter((x) => TEXT.test(x))) { const s = readFileSync(join(root, r), "utf8"); for (const x of re) assert.ok(!x.test(s), `secret-like text in ${r}`); }
});
test("P4 the two Phase 08 migrations, rollback, precheck, integrator, PHASE08 documents and manifest are present; no seed is required", { skip }, () => {
  for (const f of ["supabase/migrations/20261208120000_phase08_notification_enums.sql", "supabase/migrations/20261208120100_phase08_notifications_announcements.sql", "supabase/rollback/20261208120100_phase08_rollback.sql", "supabase/prechecks/phase08-precheck.sql", "scripts/phase08-integrate.mjs", "supabase/tests/database/22_phase08_notifications_announcements.test.sql", "PHASE08_README.md", "PHASE08_TEST_REPORT.md", "PHASE08_MIGRATION_GUIDE.md", "PHASE08_MANIFEST.sha256", "docs/phase-08-integration.md"]) assert.ok(existsSync(join(root, f)), f);
  assert.ok(!existsSync(join(root, "supabase/seed.sql")), "no seed is shipped");
});
test("P5 PHASE08_MANIFEST.sha256 lists every packaged file with its SHA-256", { skip }, () => {
  const lines = readFileSync(join(root, "PHASE08_MANIFEST.sha256"), "utf8").split("\n").filter(Boolean);
  const map = new Map(lines.map((l) => { const m = /^([0-9a-f]{64})  (.+)$/.exec(l); assert.ok(m, l); return [m[2], m[1]]; }));
  const actual = walk(root).map(rel).filter((r) => r !== "PHASE08_MANIFEST.sha256" && r !== "SHA256SUMS.txt");
  for (const r of actual) { assert.ok(map.has(r), `not listed: ${r}`); assert.equal(createHash("sha256").update(readFileSync(join(root, r))).digest("hex"), map.get(r), r); }
  for (const p of map.keys()) assert.ok(actual.includes(p), `listed but missing: ${p}`);
});
