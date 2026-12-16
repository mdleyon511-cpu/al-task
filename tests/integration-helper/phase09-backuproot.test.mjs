// Phase 09 backup-root safety tests: .phase09-backup (and transaction folders) must be real folders inside the project; a link, broken link or file there is refused and nothing is written outside --root.
// Symlink tests report SKIPPED (not PASS) where the OS forbids creating links. Isolated temp folders only.
import nodeTest from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readlinkSync, lstatSync, renameSync, cpSync, existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
const NEW = { "src/proxy.ts": 'const P = ["/a", "/admin"];\n', "src/lib/dashboard/core/nav.ts": "// new nav\n", "src/lib/tasks/core/model.ts": "export const X = 1;\n", "supabase/migrations/20261201120100_phase09_support_helpdesk.sql": "-- migration\n" };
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
const snapshot = (dir) => { const o = {}; const walk = (d, p = "") => { for (const n of readdirSync(d, { withFileTypes: true })) { const r = p + n.name; if (n.isSymbolicLink()) o[r] = "-> " + readlinkSync(join(d, n.name)); else if (n.isDirectory()) walk(join(d, n.name), r + "/"); else o[r] = readFileSync(join(d, n.name), "utf8"); } }; walk(dir); return o; };
const run = (patchDir, root, ...a) => { const r = spawnSync(process.execPath, [SCRIPT, "--patch", patchDir, "--root", root, ...a], { encoding: "utf8" }); return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") }; };


// ------------------------------------------------------------------ helpers
const NEWF = "src/lib/tasks/core/model.ts";
const BR = ".phase09-backup";
const link = (target, at, type) => { try { symlinkSync(target, at, type); return true; } catch { return false; } };
const SKIP = "symlinks are not permitted on this system";
const projSnap = (root) => Object.fromEntries(Object.entries(snapshot(root)).filter(([k]) => !k.startsWith(BR)));
const outDir = () => { const o = tmp("al outside "); put(o, "keep.txt", "external-original\n"); return o; };
const tdir = (root) => { const r = join(root, BR); const n = readdirSync(r).sort(); return join(r, n[n.length - 1]); };
const refusedApply = (r) => { assert.equal(r.code, 1, r.out); assert.match(r.out, /\.phase09-backup|Backup folder|APPLY REFUSED/); assert.doesNotMatch(r.out, /\nApplied\./); };
const refusedRoll = (r) => { assert.equal(r.code, 1, r.out); assert.match(r.out, /ROLLBACK REFUSED/); };

test("A .phase09-backup symlinked to an external folder: apply is refused, nothing changes anywhere", (t) => {
  const p = patch(), root = project(), out = outDir(); if (!link(out, join(root, BR), "dir")) return t.skip(SKIP);
  const s = projSnap(root), o = snapshot(out); refusedApply(run(p, root, "--apply"));
  assert.deepEqual(projSnap(root), s); assert.deepEqual(snapshot(out), o); assert.deepEqual(readdirSync(out), ["keep.txt"]); assert.ok(!existsSync(join(root, NEWF)));
});
test("A2 .phase09-backup symlinked to another folder INSIDE the project is refused too", (t) => {
  const p = patch(), root = project(); mkdirSync(join(root, "elsewhere")); if (!link(join(root, "elsewhere"), join(root, BR), "dir")) return t.skip(SKIP);
  const s = projSnap(root); refusedApply(run(p, root, "--apply")); assert.deepEqual(projSnap(root), s); assert.deepEqual(readdirSync(join(root, "elsewhere")), []);
});
test("B a BROKEN .phase09-backup symlink is not treated as absent", (t) => {
  const p = patch(), root = project(), target = join(tmp("al gone "), "does-not-exist"); if (!link(target, join(root, BR))) return t.skip(SKIP);
  const s = projSnap(root); refusedApply(run(p, root, "--apply")); assert.deepEqual(projSnap(root), s); assert.ok(!existsSync(target));
  assert.ok(lstatSync(join(root, BR)).isSymbolicLink());
});
test("C .phase09-backup that is a regular file is refused", () => {
  const p = patch(), root = project(); put(root, BR, "i am a file\n"); const s = snapshot(root);
  refusedApply(run(p, root, "--apply")); assert.deepEqual(snapshot(root), s); assert.equal(get(root, BR), "i am a file\n");
});
test("D rollback after the backup folder was replaced by a link to an external copy is refused", (t) => {
  const p = patch(), root = project(); assert.equal(run(p, root, "--apply").code, 0); const out = outDir();
  renameSync(join(root, BR), join(out, "moved")); if (!link(join(out, "moved"), join(root, BR), "dir")) { renameSync(join(out, "moved"), join(root, BR)); return t.skip(SKIP); }
  const s = projSnap(root), o = snapshot(out); refusedRoll(run(p, root, "--rollback")); assert.deepEqual(projSnap(root), s); assert.deepEqual(snapshot(out), o);
  refusedRoll(run(p, root, "--rollback", join(root, BR, readdirSync(join(out, "moved"))[0]))); assert.deepEqual(snapshot(out), o);
});
test("D2 rollback with a broken .phase09-backup link says refused (not 'nothing to roll back')", (t) => {
  const p = patch(), root = project(); if (!link(join(tmp("al gone "), "nope"), join(root, BR))) return t.skip(SKIP);
  const s = projSnap(root); refusedRoll(run(p, root, "--rollback")); assert.deepEqual(projSnap(root), s);
});
test("E dry run with an unsafe backup folder reports it and stays read-only (link, broken link, file)", (t) => {
  const kinds = [["link", (root, out) => link(out, join(root, BR), "dir")], ["broken", (root) => link(join(tmp("al gone "), "x"), join(root, BR))], ["file", (root) => { put(root, BR, "f\n"); return true; }]];
  let ran = 0;
  for (const [name, mk] of kinds) {
    const p = patch(), root = project(), out = outDir(); if (!mk(root, out)) continue; ran++;
    const s = snapshot(root), o = snapshot(out); const r = run(p, root); assert.equal(r.code, 1, name + r.out); assert.match(r.out, /Backup folder: \.phase09-backup/, name); assert.match(r.out, /nothing was written/i);
    assert.deepEqual(snapshot(root), s, name); assert.deepEqual(snapshot(out), o, name);
  }
  if (!ran) t.skip(SKIP);
});
test("E2 a dry run on a clean project does not create .phase09-backup", () => { const p = patch(), root = project(); assert.equal(run(p, root).code, 0); assert.ok(!existsSync(join(root, BR))); });
test("F a transaction folder replaced by a link to an external copy is refused", (t) => {
  const p = patch(), root = project(); assert.equal(run(p, root, "--apply").code, 0); const td = tdir(root), out = outDir();
  renameSync(td, join(out, "tx")); if (!link(join(out, "tx"), td, "dir")) { renameSync(join(out, "tx"), td); return t.skip(SKIP); }
  const s = projSnap(root), o = snapshot(out); refusedRoll(run(p, root, "--rollback")); assert.deepEqual(projSnap(root), s); assert.deepEqual(snapshot(out), o);
});
test("F2 rollback.json replaced by a link, or the files/ folder replaced by a link, is refused", (t) => {
  for (const what of ["record", "files"]) {
    const p = patch(), root = project(); assert.equal(run(p, root, "--apply").code, 0); const td = tdir(root), out = outDir();
    const target = join(td, what === "record" ? "rollback.json" : "files"); renameSync(target, join(out, "moved")); if (!link(join(out, "moved"), target, what === "files" ? "dir" : "file")) { renameSync(join(out, "moved"), target); return t.skip(SKIP); }
    const s = projSnap(root), o = snapshot(out); refusedRoll(run(p, root, "--rollback")); assert.deepEqual(projSnap(root), s, what); assert.deepEqual(snapshot(out), o, what);
  }
});
test("F3 a backup folder that is a file, or a transaction path that is a file, is refused", () => {
  const p = patch(), root = project(); assert.equal(run(p, root, "--apply").code, 0); const td = tdir(root); const s = projSnap(root);
  refusedRoll(run(p, root, "--rollback", join(td, "rollback.json"))); assert.deepEqual(projSnap(root), s);
});
test("G normal apply, rollback, modified-file and package.json protection still work", () => {
  const p = patch(), root = project(), before = snapshot(root); const a = run(p, root, "--apply"); assert.equal(a.code, 0, a.out); assert.ok(lstatSync(join(root, BR)).isDirectory());
  const r = run(p, root, "--rollback"); assert.equal(r.code, 0, r.out); const now = snapshot(root); for (const k of Object.keys(before)) assert.equal(now[k], before[k], k); assert.ok(!existsSync(join(root, NEWF)));
  const p2 = patch(), r2 = project(); run(p2, r2, "--apply"); put(r2, "src/proxy.ts", "// mine\n"); const s2 = snapshot(r2); refusedRoll(run(p2, r2, "--rollback")); assert.deepEqual(snapshot(r2), s2);
  const p3 = patch(), r3 = project(); run(p3, r3, "--apply"); const f = join(r3, "package.json"); writeFileSync(f, readFileSync(f, "utf8") + "\n"); const mine = readFileSync(f); refusedRoll(run(p3, r3, "--rollback")); assert.ok(readFileSync(f).equals(mine));
});
test("G2 an existing real .phase09-backup folder with older transactions is used normally (never reused)", () => {
  const p = patch(), root = project(); assert.equal(run(p, root, "--apply").code, 0); assert.equal(run(p, root, "--rollback").code, 0);
  assert.equal(run(p, root, "--apply").code, 0); assert.equal(readdirSync(join(root, BR)).length, 2); assert.equal(run(p, root, "--rollback").code, 0);
});
test("G3 a failed apply with a safe backup folder still rolls back automatically", () => {
  const p = patch(), root = project(), before = snapshot(root); const r = run(p, root, "--apply", "--simulate-failure-after", "2"); assert.equal(r.code, 1); const now = snapshot(root);
  for (const k of Object.keys(before)) assert.equal(now[k], before[k], k); assert.ok(!existsSync(join(root, NEWF)));
});
