// Integration-helper test (NOT part of the app test glob; run with `npm run test:integration-helper`).
// Runs the real scripts/phase09-integrate.mjs in child processes against throw-away folders. No network, no real project.
import nodeTest from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, "..", "..");
const SCRIPT = join(REPO, "scripts", "phase09-integrate.mjs");
const test = nodeTest;
const lf = (s) => s.replace(/\r\n/g, "\n");
const h = (s) => createHash("sha256").update(lf(s)).digest("hex");
const made = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); made.push(d); return d; }; // folder names contain a space (Windows-like)
nodeTest.after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const put = (base, rel, text) => { const f = join(base, ...rel.split("/")); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
const get = (base, rel) => readFileSync(join(base, ...rel.split("/")), "utf8");

const PREREQ = ["src/lib/auth/session.ts", "src/proxy.ts", "supabase/migrations/20261117120000_phase05_network_account_management.sql", "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql",
  "supabase/migrations/20261124120100_phase06_canonical_identifier.sql", "supabase/migrations/20261124120200_phase06_storage.sql", "supabase/migrations/20261201120100_phase07_support_helpdesk.sql", "src/lib/support/server.ts", "src/lib/common/core/flow.ts", "src/components/phase06/ui.tsx", "src/components/dashboard/DashboardShell.tsx", "src/components/dashboard/ModeShell.tsx", "src/lib/admin/core/actions.ts", "src/lib/admin/core/sections.ts", "src/app/admin/layout.tsx", "src/app/admin/evidence/route.ts", "src/lib/phase06/server.ts",
  "supabase/migrations/20261208120100_phase08_notifications_announcements.sql", "src/lib/notifications/core/model.ts", "src/lib/notifications/core/flows.ts", "src/components/notifications/pages.tsx", "src/app/api/cron/announcements/route.ts", "scripts/phase08-integrate.mjs"];
const OLD = { "src/proxy.ts": 'const P = ["/a"];\n', "src/lib/dashboard/core/nav.ts": "// old nav\n" };
const NEW = { "src/proxy.ts": 'const P = ["/a", "/admin"];\n', "src/lib/dashboard/core/nav.ts": "// new nav\n", "src/lib/tasks/core/model.ts": "export const X = 1;\n", "supabase/migrations/20261124120000_phase09_tasks_campaigns_admin.sql": "-- migration\n" };
const PKG = (test) => JSON.stringify({ name: "al-task", scripts: { dev: "next dev", test } }, null, 2) + "\n";
const OLD_TEST = 'node --test "tests/dashboard/*.test.mjs"', NEW_TEST = 'node --test "tests/dashboard/*.test.mjs" "tests/content/*.test.mjs"';

function patch(files = NEW, extra = {}) {
  const dir = tmp("al patch ");
  const list = [];
  for (const [rel, text] of Object.entries(files)) { put(dir, rel, text); list.push({ path: rel, sha256: h(text), status: rel in OLD ? "modified" : "new", baseSha256: rel in OLD ? h(OLD[rel]) : null }); }
  put(dir, "phase09-manifest.json", JSON.stringify({ phase: "09", files: list, packageScripts: { test: { old: OLD_TEST, new: NEW_TEST } }, ...extra }));
  return dir;
}
function project({ crlf = false, over = {} } = {}) {
  const dir = tmp("al task proj ");
  const w = (t) => (crlf ? t.replace(/\n/g, "\r\n") : t);
  for (const rel of PREREQ) put(dir, rel, "x\n");
  put(dir, "package.json", w(PKG(OLD_TEST)));
  for (const [rel, t] of Object.entries(OLD)) put(dir, rel, w(t));
  put(dir, ".env.local", "SECRET=do-not-touch\n");
  for (const [rel, t] of Object.entries(over)) put(dir, rel, t);
  return dir;
}
const snapshot = (dir) => { const o = {}; const walk = (d, p = "") => { for (const n of readdirSync(d, { withFileTypes: true })) { const r = p + n.name; if (n.isDirectory()) walk(join(d, n.name), r + "/"); else o[r] = readFileSync(join(d, n.name), "utf8"); } }; walk(dir); return o; };
const run = (patchDir, root, ...a) => { const r = spawnSync(process.execPath, [SCRIPT, "--patch", patchDir, "--root", root, ...a], { encoding: "utf8" }); return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") }; };

test("H1 dry run is the default and writes nothing", () => {
  const p = patch(), root = project(), before = snapshot(root);
  const r = run(p, root); assert.equal(r.code, 0, r.out); assert.match(r.out, /DRY RUN/); assert.match(r.out, /create 2 · replace 2/);
  assert.deepEqual(snapshot(root), before);
});
test("H2 --apply creates, replaces, edits only the named package.json script, and keeps .env.local untouched", () => {
  const p = patch(), root = project();
  const r = run(p, root, "--apply"); assert.equal(r.code, 0, r.out);
  assert.equal(get(root, "src/proxy.ts"), NEW["src/proxy.ts"]); assert.equal(get(root, "src/lib/tasks/core/model.ts"), NEW["src/lib/tasks/core/model.ts"]);
  const pkg = JSON.parse(get(root, "package.json")); assert.equal(pkg.scripts.test, NEW_TEST); assert.equal(pkg.scripts.dev, "next dev");
  assert.equal(get(root, ".env.local"), "SECRET=do-not-touch\n");
  const backups = readdirSync(join(root, ".phase09-backup")); assert.equal(backups.length, 1);
  assert.equal(get(join(root, ".phase09-backup", backups[0]), "files/src/proxy.ts"), OLD["src/proxy.ts"]);
});
test("H3 re-running --apply is idempotent (everything identical)", () => {
  const p = patch(), root = project(); run(p, root, "--apply");
  const r = run(p, root, "--apply"); assert.equal(r.code, 0, r.out); assert.match(r.out, /create 0 · replace 0 · identical 4/);
});
test("H3b a second --apply with nothing to do creates no backup or transaction, so --rollback still undoes the real apply", () => {
  const p = patch(), root = project(); run(p, root, "--apply");
  const before = readdirSync(join(root, ".phase09-backup"));
  const r = run(p, root, "--apply"); assert.equal(r.code, 0, r.out); assert.match(r.out, /Nothing to apply/);
  assert.deepEqual(readdirSync(join(root, ".phase09-backup")), before);
});
test("H4 an owner-modified file blocks the whole run and nothing is written", () => {
  const p = patch(), root = project({ over: { "src/proxy.ts": 'const P = ["/a", "/billing"];\n' } }), before = snapshot(root);
  const r = run(p, root, "--apply"); assert.equal(r.code, 1, r.out); assert.match(r.out, /src\/proxy\.ts: changed in your project since Phase 08/);
  assert.deepEqual(snapshot(root), before);
});
test("H5 a NEW file that already exists with other content is a conflict", () => {
  const p = patch(), root = project({ over: { "src/lib/tasks/core/model.ts": "// mine\n" } });
  const r = run(p, root, "--apply"); assert.equal(r.code, 1, r.out); assert.match(r.out, /already exists with different content/);
  assert.equal(get(root, "src/lib/tasks/core/model.ts"), "// mine\n");
});
test("H6 a customised package.json script is kept and reported", () => {
  const p = patch(), root = project({ over: { "package.json": PKG("my own test command") } });
  const r = run(p, root, "--apply"); assert.equal(r.code, 1, r.out); assert.match(r.out, /script "test" was customised/);
});
test("H7 CRLF projects stay CRLF; LF projects stay LF; content compares ignoring line endings", () => {
  const p = patch(), root = project({ crlf: true });
  const r = run(p, root, "--apply"); assert.equal(r.code, 0, r.out);
  assert.ok(get(root, "src/proxy.ts").includes("\r\n")); assert.ok(get(root, "package.json").includes("\r\n"));
  assert.equal(lf(get(root, "src/proxy.ts")), NEW["src/proxy.ts"]);
  const root2 = project(); run(p, root2, "--apply"); assert.ok(!get(root2, "src/proxy.ts").includes("\r"));
});
test("H8 Windows-style separators in the manifest are normalised; traversal, absolute, drive and .env paths are refused", () => {
  const p = patch(); const mf = JSON.parse(get(p, "phase09-manifest.json"));
  mf.files[2].path = mf.files[2].path.replace(/\//g, "\\"); put(p, "phase09-manifest.json", JSON.stringify(mf));
  const ok = run(p, project(), "--apply"); assert.equal(ok.code, 0, ok.out);
  for (const bad of ["..\\evil.txt", "../evil.txt", "/etc/passwd", "C:\\Windows\\x", ".env.local", "src/.env", "node_modules/x/y.js", ".git/config"]) {
    const q = patch(); const m = JSON.parse(get(q, "phase09-manifest.json")); m.files.push({ path: bad, sha256: "0".repeat(64), status: "new", baseSha256: null }); put(q, "phase09-manifest.json", JSON.stringify(m));
    const r = run(q, project()); assert.equal(r.code, 1, bad); assert.match(r.out, /Unsafe or forbidden path/, bad);
  }
});
test("H9 a damaged package file (hash mismatch) is refused", () => {
  const p = patch(); put(p, "src/lib/tasks/core/model.ts", "tampered\n");
  const r = run(p, project(), "--apply"); assert.equal(r.code, 1); assert.match(r.out, /damaged/);
});
test("H10 failure midway rolls everything back", () => {
  const p = patch(), root = project(), before = snapshot(root);
  const r = run(p, root, "--apply", "--simulate-failure-after", "2"); assert.equal(r.code, 1, r.out); assert.match(r.out, /Rolling back/);
  const after = snapshot(root); for (const k of Object.keys(after)) if (!k.startsWith(".phase09-backup/")) assert.equal(after[k], before[k], k);
  for (const k of Object.keys(before)) assert.ok(k in after, k);
  assert.ok(!existsSync(join(root, "src/lib/tasks/core/model.ts")));
});
test("H11 --rollback restores originals and removes created files; if the owner changed any file afterwards the WHOLE rollback is refused", () => {
  const p = patch(), root = project(), before = snapshot(root); run(p, root, "--apply");
  const r0 = run(p, root, "--rollback"); assert.equal(r0.code, 0, r0.out);
  assert.equal(get(root, "src/proxy.ts"), before["src/proxy.ts"]); assert.equal(get(root, "package.json"), before["package.json"]);
  assert.ok(!existsSync(join(root, "src/lib/tasks/core/model.ts")));
  // (Phase 09 rollback fix: before this fix a changed file was "kept" while the others were rolled back = a mixed state.)
  const root2 = project(); run(p, root2, "--apply");
  put(root2, "supabase/migrations/20261124120000_phase09_tasks_campaigns_admin.sql", "-- owner edited after apply\n");
  const snap = snapshot(root2);
  const r = run(p, root2, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /ROLLBACK REFUSED/); assert.deepEqual(snapshot(root2), snap, "nothing at all was changed");
});
test("H12 prerequisites: a project without Phase 05 is blocked", () => {
  const root = project(); rmSync(join(root, "supabase"), { recursive: true });
  const r = run(patch(), root, "--apply"); assert.equal(r.code, 1); assert.match(r.out, /Prerequisite missing/);
});
test("H13 refuses a --patch folder that is a project, and a project folder without package.json", () => {
  const proj = project(); const r = run(proj, project()); assert.equal(r.code, 2, r.out);
  const empty = tmp("al empty "); const r2 = run(patch(), empty); assert.equal(r2.code, 2);
});
test("H14 the script never reads .env files, never executes SQL, never runs git or a package manager", () => {
  const s = readFileSync(SCRIPT, "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/readFileSync\([^)]*\.env/.test(s));
  assert.ok(!/node:child_process|\bspawn|\bexec(Sync|File)?\(|\bfetch\(|node:https?|node:net|\bimport\(/.test(s));
});

test("H15 a symbolic link on the project path is refused (it could point outside the project)", (t) => {
  const p = patch(), root = project(), outside = tmp("al outside ");
  try { rmSync(join(root, "src", "lib"), { recursive: true }); symlinkSync(outside, join(root, "src", "lib"), "junction"); } catch { t.skip("symlinks not permitted on this machine"); return; }
  const r = run(p, root, "--apply"); assert.equal(r.code, 1, r.out); assert.match(r.out, /symbolic link/);
  assert.deepEqual(readdirSync(outside), [], "nothing was written through the link");
});
test("H16 an existing backup is never overwritten (a second apply that changes files gets its own folder)", () => {
  const p = patch(), root = project(); run(p, root, "--apply");
  const first = readdirSync(join(root, ".phase09-backup"))[0];
  const marker = join(root, ".phase09-backup", first, "files", "src", "proxy.ts"); const keep = readFileSync(marker, "utf8");
  const p2 = patch({ ...NEW, "src/lib/tasks/core/model.ts": "export const X = 2;\n" }); // changed NEW file -> conflict (owner copy differs): kept
  const r = run(p2, root, "--apply"); assert.equal(r.code, 1);
  assert.equal(readFileSync(marker, "utf8"), keep); assert.equal(readdirSync(join(root, ".phase09-backup")).length, 1);
});
test("H17 Windows drive-letter and UNC style paths in the manifest are refused", () => {
  for (const bad of ["D:\\proj\\x.ts", "D:/proj/x.ts", "\\\\server\\share\\x.ts", "src\\..\\..\\x.ts"]) {
    const q = patch(); const m = JSON.parse(get(q, "phase09-manifest.json")); m.files.push({ path: bad, sha256: "0".repeat(64), status: "new", baseSha256: null }); put(q, "phase09-manifest.json", JSON.stringify(m));
    const r = run(q, project()); assert.equal(r.code, 1, bad); assert.match(r.out, /Unsafe or forbidden path/, bad);
  }
});
test("H18 SQL files are copied as plain files and never executed; .env.local content is identical afterwards", () => {
  const p = patch(), root = project(); const before = get(root, ".env.local");
  assert.equal(run(p, root, "--apply").code, 0);
  assert.equal(get(root, "supabase/migrations/20261124120000_phase09_tasks_campaigns_admin.sql"), "-- migration\n");
  assert.equal(get(root, ".env.local"), before);
});
