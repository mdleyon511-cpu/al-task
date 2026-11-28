// Integration-helper test: runs only inside the UNPACKED Phase 06 package (where phase06-manifest.json sits at the root).
// Checks that the package is exactly what the manifest says and contains nothing it must not contain.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const inPackage = existsSync(join(root, "phase06-manifest.json")) && !existsSync(join(root, "package.json"));
const skip = inPackage ? false : "only meaningful inside the unpacked Phase 06 package";
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const rel = (p) => relative(root, p).split("\\").join("/");
const lf = (s) => s.replace(/\r\n/g, "\n");
const TEXT = /\.(ts|tsx|mjs|js|json|md|css|txt|sql|toml|example)$/i;
const hash = (r) => createHash("sha256").update(TEXT.test(r) ? Buffer.from(lf(readFileSync(join(root, r), "utf8"))) : readFileSync(join(root, r))).digest("hex");

test("P1 every file in the package is in the manifest with the right hash, and vice versa", { skip }, () => {
  const mf = JSON.parse(readFileSync(join(root, "phase06-manifest.json"), "utf8"));
  const listed = new Map(mf.files.map((f) => [f.path, f]));
  const actual = walk(root).map(rel).filter((r) => r !== "phase06-manifest.json" && r !== "SHA256SUMS.txt");
  for (const r of actual) { assert.ok(listed.has(r), `not in manifest: ${r}`); assert.equal(hash(r), listed.get(r).sha256, `hash: ${r}`); }
  for (const p of listed.keys()) assert.ok(actual.includes(p), `missing from package: ${p}`);
});
test("P2 no secrets, env files, git data, build output or dependencies are packaged", { skip }, () => {
  for (const r of walk(root).map(rel)) {
    assert.ok(!r.split("/").some((s) => /^\.env/i.test(s) || ["node_modules", ".git", ".next", ".temp", ".phase04-backup", ".phase06-backup"].includes(s)), r);
    assert.ok(!/\.(pem|key|p12|pfx)$/i.test(r), r);
  }
});
test("P3 no file contains a key-like secret", { skip }, () => {
  const re = [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/, /sb_secret_[A-Za-z0-9_-]{10,}/, /-----BEGIN (RSA |EC )?PRIVATE KEY-----/, /service_role['"]?\s*[:=]\s*['"][A-Za-z0-9._-]{30,}/];
  for (const r of walk(root).map(rel).filter((x) => TEXT.test(x))) { const s = readFileSync(join(root, r), "utf8"); for (const x of re) assert.ok(!x.test(s), `secret-like text in ${r}`); }
});
test("P4 the three Phase 06 migrations, their rollbacks, precheck and required seed are present", { skip }, () => {
  for (const f of ["supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql", "supabase/migrations/20261124120100_phase06_canonical_identifier.sql", "supabase/migrations/20261124120200_phase06_storage.sql", "supabase/rollback/20261124120000_phase06_rollback.sql", "supabase/prechecks/phase06-precheck.sql", "supabase/seed/phase06_required_services_seed.sql", "scripts/phase06-integrate.mjs"]) assert.ok(existsSync(join(root, f)), f);
});
