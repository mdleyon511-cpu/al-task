// Integration-helper test: runs only inside the UNPACKED Phase 07 package (where phase07-manifest.json sits at the root).
// Checks that the package is exactly what the manifest says and contains nothing it must not contain.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const inPackage = existsSync(join(root, "phase07-manifest.json")) && !existsSync(join(root, "package.json"));
const skip = inPackage ? false : "only meaningful inside the unpacked Phase 07 package";
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const rel = (p) => relative(root, p).split("\\").join("/");
const lf = (s) => s.replace(/\r\n/g, "\n");
const TEXT = /\.(ts|tsx|mjs|js|json|md|css|txt|sql|toml|example)$/i;
const hash = (r) => createHash("sha256").update(TEXT.test(r) ? Buffer.from(lf(readFileSync(join(root, r), "utf8"))) : readFileSync(join(root, r))).digest("hex");

test("P1 every file in the package is in the manifest with the right hash, and vice versa", { skip }, () => {
  const mf = JSON.parse(readFileSync(join(root, "phase07-manifest.json"), "utf8"));
  const listed = new Map(mf.files.map((f) => [f.path, f]));
  const actual = walk(root).map(rel).filter((r) => r !== "phase07-manifest.json" && r !== "SHA256SUMS.txt");
  for (const r of actual) { assert.ok(listed.has(r), `not in manifest: ${r}`); assert.equal(hash(r), listed.get(r).sha256, `hash: ${r}`); }
  for (const p of listed.keys()) assert.ok(actual.includes(p), `missing from package: ${p}`);
});
test("P2 no secrets, env files, git data, build output or dependencies are packaged", { skip }, () => {
  for (const r of walk(root).map(rel)) {
    assert.ok(!r.split("/").some((s) => /^\.env/i.test(s) || ["node_modules", ".git", ".next", ".temp", ".phase04-backup", ".phase06-backup", ".phase07-backup"].includes(s)), r);
    assert.ok(!/\.(pem|key|p12|pfx)$/i.test(r), r);
  }
});
test("P3 no file contains a key-like secret", { skip }, () => {
  const re = [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/, /sb_secret_[A-Za-z0-9_-]{10,}/, /-----BEGIN (RSA |EC )?PRIVATE KEY-----/, /service_role['"]?\s*[:=]\s*['"][A-Za-z0-9._-]{30,}/];
  for (const r of walk(root).map(rel).filter((x) => TEXT.test(x))) { const s = readFileSync(join(root, r), "utf8"); for (const x of re) assert.ok(!x.test(s), `secret-like text in ${r}`); }
});
test("P4 the three Phase 07 migrations, rollback, precheck and the integrator are present; no seed is required", { skip }, () => {
  for (const f of ["supabase/migrations/20261201120000_phase07_support_status_enum.sql", "supabase/migrations/20261201120100_phase07_support_helpdesk.sql", "supabase/migrations/20261201120200_phase07_support_storage.sql", "supabase/rollback/20261201120000_phase07_rollback.sql", "supabase/prechecks/phase07-precheck.sql", "scripts/phase07-integrate.mjs", "supabase/tests/database/21_phase07_support_helpdesk.test.sql", "docs/phase-07-integration.md", "docs/phase-07-security.md", "docs/phase-07-database.md"]) assert.ok(existsSync(join(root, f)), f);
});
