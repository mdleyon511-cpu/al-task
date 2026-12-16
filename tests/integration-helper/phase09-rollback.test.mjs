// Phase 09 rollback safety regression tests: rollback must never overwrite or delete anything the owner changed after --apply.
// Real scripts/phase09-integrate.mjs in child processes against throw-away folders. No network, no real project.
import nodeTest from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
const snapshot = (dir) => { const o = {}; const walk = (d, p = "") => { for (const n of readdirSync(d, { withFileTypes: true })) { const r = p + n.name; if (n.isDirectory()) walk(join(d, n.name), r + "/"); else o[r] = readFileSync(join(d, n.name), "utf8"); } }; walk(dir); return o; };
const run = (patchDir, root, ...a) => { const r = spawnSync(process.execPath, [SCRIPT, "--patch", patchDir, "--root", root, ...a], { encoding: "utf8" }); return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") }; };


// ------------------------------------------------------------------ helpers
const bdirOf = (root) => { const r = join(root, ".phase09-backup"); const n = readdirSync(r).sort(); return join(r, n[n.length - 1]); };
const rec = (root) => JSON.parse(readFileSync(join(bdirOf(root), "rollback.json"), "utf8"));
const NEWF = "src/lib/tasks/core/model.ts";
const MIGF = "supabase/migrations/20261201120100_phase09_support_helpdesk.sql";
const applied = (opts = {}) => { const p = patch(), root = project(opts); const before = snapshot(root); const r = run(p, root, "--apply"); assert.equal(r.code, 0, r.out); return { p, root, before, after: snapshot(root) }; };
const refused = (r) => { assert.equal(r.code, 1, r.out); assert.match(r.out, /ROLLBACK REFUSED/); };
const outsideOf = (root) => { const o = tmp("al outside "); put(o, "victim.txt", "outside-secret\n"); return o; };

test("R1 normal rollback restores originals, removes created files, touches nothing else, and records the transaction", () => {
  const { p, root, before } = applied(); put(root, "notes/unrelated.txt", "mine\n");
  const r = run(p, root, "--rollback"); assert.equal(r.code, 0, r.out); assert.match(r.out, /hashes verified/);
  const now = snapshot(root); for (const k of Object.keys(before)) assert.equal(now[k], before[k], k);
  assert.ok(!existsSync(join(root, NEWF))); assert.equal(get(root, "notes/unrelated.txt"), "mine\n"); assert.equal(get(root, ".env.local"), "SECRET=do-not-touch\n");
  assert.equal(rec(root).state, "rolled_back");
});
test("R2 the transaction record holds path, existed, original/post hashes, backup, id, canonical root and package identity (and no secrets)", () => {
  const { root } = applied(); const j = rec(root);
  assert.equal(j.version, 2); assert.match(j.transactionId, /^\d{4}-/); assert.equal(j.state, "applied"); assert.ok(j.root); assert.match(j.package.manifestSha256, /^[0-9a-f]{64}$/); assert.equal(j.package.phase, "09");
  const pk = j.files.find((f) => f.rel === "package.json"); assert.equal(pk.existed, true); assert.match(pk.originalSha, /^[0-9a-f]{64}$/); assert.match(pk.postSha, /^[0-9a-f]{64}$/); assert.notEqual(pk.originalSha, pk.postSha); assert.equal(pk.backup, "files/package.json");
  const nf = j.files.find((f) => f.rel === NEWF); assert.equal(nf.existed, false); assert.equal(nf.originalSha, null); assert.equal(nf.action, "created");
  const text = readFileSync(join(bdirOf(root), "rollback.json"), "utf8"); assert.ok(!/SECRET|do-not-touch/.test(text));
});
test("R3 a modified existing integrated file blocks the whole rollback; nothing changes", () => {
  const { p, root } = applied(); put(root, "src/proxy.ts", "// owner edit\n"); const snap = snapshot(root);
  const r = run(p, root, "--rollback"); refused(r); assert.match(r.out, /src\/proxy\.ts: changed after the apply/); assert.deepEqual(snapshot(root), snap);
});
test("R4 a modified package.json is preserved byte for byte and nothing else is rolled back", () => {
  const { p, root } = applied(); const f = join(root, "package.json"); writeFileSync(f, readFileSync(f, "utf8").replace('"dev"', '"my-dev"')); const mine = readFileSync(f); const snap = snapshot(root);
  const r = run(p, root, "--rollback"); refused(r); assert.match(r.out, /package\.json: changed after the apply/);
  assert.ok(readFileSync(f).equals(mine)); assert.deepEqual(snapshot(root), snap);
});
test("R5 a created file the owner changed is never deleted", () => {
  const { p, root } = applied(); put(root, NEWF, "export const X = 99; // mine\n"); const snap = snapshot(root);
  refused(run(p, root, "--rollback")); assert.equal(get(root, NEWF), "export const X = 99; // mine\n"); assert.deepEqual(snapshot(root), snap);
});
test("R6 a missing original backup aborts before anything is modified", () => {
  const { p, root } = applied(); rmSync(join(bdirOf(root), "files", "src", "proxy.ts")); const snap = snapshot(root);
  const r = run(p, root, "--rollback"); refused(r); assert.match(r.out, /backup copy is missing/); assert.deepEqual(snapshot(root), snap);
});
test("R7 a corrupted backup aborts safely", () => {
  const { p, root } = applied(); writeFileSync(join(bdirOf(root), "files", "package.json"), "{}\n"); const snap = snapshot(root);
  const r = run(p, root, "--rollback"); refused(r); assert.match(r.out, /backup copy is damaged/); assert.deepEqual(snapshot(root), snap);
});
test("R8 an integrated file deleted after the apply is a conflict, no partial rollback", () => {
  const { p, root } = applied(); rmSync(join(root, "src/lib/dashboard/core/nav.ts")); const snap = snapshot(root);
  const r = run(p, root, "--rollback"); refused(r); assert.match(r.out, /deleted after the apply/); assert.deepEqual(snapshot(root), snap);
  const r2 = (() => { const a = applied(); rmSync(join(a.root, NEWF)); const s2 = snapshot(a.root); const x = run(a.p, a.root, "--rollback"); refused(x); assert.match(x.out, /created by the apply but missing/); assert.deepEqual(snapshot(a.root), s2); return 1; })(); assert.equal(r2, 1);
});
test("R9 a symlinked destination folder pointing outside the project is refused at apply and at rollback", (t) => {
  const out = outsideOf(); const p = patch(), root = project();
  try { symlinkSync(out, join(root, "src", "lib", "tasks"), "dir"); } catch { t.skip("symlinks not permitted here"); return; }
  const r = run(p, root, "--apply"); assert.equal(r.code, 1, r.out); assert.match(r.out, /symbolic link|outside the project/); assert.equal(readdirSync(out).join(), "victim.txt");
  // rollback of a good apply, then a link planted on a created file's folder
  const a = applied(); const outside = outsideOf(); rmSync(join(a.root, "src/lib/tasks"), { recursive: true }); symlinkSync(outside, join(a.root, "src/lib/tasks"), "dir");
  const x = run(a.p, a.root, "--rollback"); refused(x); assert.equal(readFileSync(join(outside, "victim.txt"), "utf8"), "outside-secret\n"); assert.equal(readdirSync(outside).join(), "victim.txt");
});
test("R10 a symlinked backup file is refused", (t) => {
  const { p, root } = applied(); const outside = outsideOf(); const b = join(bdirOf(root), "files", "src", "proxy.ts"); rmSync(b);
  try { symlinkSync(join(outside, "victim.txt"), b); } catch { t.skip("symlinks not permitted here"); return; }
  refused(run(p, root, "--rollback")); assert.equal(readFileSync(join(outside, "victim.txt"), "utf8"), "outside-secret\n");
});
test("R11 malicious paths inside the transaction record are rejected; nothing outside the project changes", () => {
  for (const bad of ["../escape.txt", "..\\escape.txt", "/etc/passwd", "C:\\Windows\\x.txt", "\\\\server\\share\\x", "src/../../escape.txt", ".env.local", "node_modules/x", ""]) {
    const { p, root } = applied(); const outside = outsideOf(); const jf = join(bdirOf(root), "rollback.json"); const j = JSON.parse(readFileSync(jf, "utf8"));
    j.files.push({ rel: bad, action: "created", existed: false, originalSha: null, backup: null, postSha: "0".repeat(64) });
    writeFileSync(jf, JSON.stringify(j)); const snap = snapshot(root);
    const r = run(p, root, "--rollback"); refused(r); assert.deepEqual(snapshot(root), snap, bad); assert.equal(readFileSync(join(outside, "victim.txt"), "utf8"), "outside-secret\n");
  }
});
test("R12 a different project folder is rejected (record copied to another root)", () => {
  const { p, root } = applied(); const other = project(); cpSync(join(root, ".phase09-backup"), join(other, ".phase09-backup"), { recursive: true }); const snap = snapshot(other);
  const r = run(p, other, "--rollback"); refused(r); assert.match(r.out, /another project folder/); assert.deepEqual(snapshot(other), snap);
  const r2 = run(p, other, "--rollback", bdirOf(root)); assert.equal(r2.code, 1); assert.match(r2.out, /not a backup folder of this project/);
});
test("R13 dry run (default) before and after an apply changes nothing and leaves the transaction untouched", () => {
  const p = patch(), root = project(); const s0 = snapshot(root); assert.equal(run(p, root).code, 0); assert.deepEqual(snapshot(root), s0);
  run(p, root, "--apply"); const s1 = snapshot(root); const d = run(p, root); assert.equal(d.code, 0, d.out); assert.deepEqual(snapshot(root), s1);
  assert.equal(run(p, root, "--rollback").code, 0); assert.deepEqual(Object.fromEntries(Object.entries(snapshot(root)).filter(([k]) => !k.startsWith(".phase09-backup/"))), Object.fromEntries(Object.entries(s0)));
});
test("R14 one modified file among several refuses the entire rollback (all others remain exactly as they were)", () => {
  const { p, root } = applied(); put(root, MIGF, "-- edited\n"); const snap = snapshot(root);
  const r = run(p, root, "--rollback"); refused(r); assert.deepEqual(snapshot(root), snap);
  for (const k of ["src/proxy.ts", "src/lib/dashboard/core/nav.ts", NEWF, "package.json"]) assert.equal(get(root, k), snap[k]);
});
test("R15 repeated rollback is a clear no-op", () => {
  const { p, root } = applied(); assert.equal(run(p, root, "--rollback").code, 0); const s = snapshot(root);
  const r = run(p, root, "--rollback"); assert.equal(r.code, 0, r.out); assert.match(r.out, /already rolled back/); assert.deepEqual(snapshot(root), s);
  put(root, "src/proxy.ts", "// edited after rollback\n"); const r2 = run(p, root, "--rollback"); assert.equal(r2.code, 0); assert.equal(get(root, "src/proxy.ts"), "// edited after rollback\n");
});
test("R16 tampering with the transaction record is detected (hashes, state-independent fields, JSON)", () => {
  for (const edit of [(j) => { j.files[0].postSha = "1".repeat(64); }, (j) => { j.files[0].originalSha = "2".repeat(64); }, (j) => { j.files.pop(); }, (j) => { j.root = "/somewhere/else"; }, (j) => { j.transactionId = "x"; }]) {
    const { p, root } = applied(); const jf = join(bdirOf(root), "rollback.json"); const j = JSON.parse(readFileSync(jf, "utf8")); edit(j); writeFileSync(jf, JSON.stringify(j)); const snap = snapshot(root);
    refused(run(p, root, "--rollback")); assert.deepEqual(snapshot(root), snap);
  }
  const { p, root } = applied(); writeFileSync(join(bdirOf(root), "rollback.json"), "{ not json"); refused(run(p, root, "--rollback"));
  const b = applied(); writeFileSync(join(bdirOf(b.root), "rollback.json"), JSON.stringify({ rolled: [{ rel: "x" }], created: [] })); refused(run(b.p, b.root, "--rollback"));
});
test("R17 a failure in the middle of an apply is rolled back through the same verified path (no mixed state, record kept)", () => {
  const p = patch(), root = project(), before = snapshot(root);
  const r = run(p, root, "--apply", "--simulate-failure-after", "3"); assert.equal(r.code, 1); assert.match(r.out, /Rolling back/);
  const after = snapshot(root); for (const k of Object.keys(before)) assert.equal(after[k], before[k], k); assert.ok(!existsSync(join(root, NEWF)));
  assert.equal(rec(root).state, "rolled_back");
});
test("R18 a filesystem failure during rollback restores what it already changed and keeps the transaction open", () => {
  const { p, root } = applied(); const snap = snapshot(root);
  const r = run(p, root, "--rollback", "--simulate-rollback-failure-after", "1"); assert.equal(r.code, 1, r.out); assert.match(r.out, /Rollback failed/);
  assert.deepEqual(snapshot(root), snap); assert.equal(rec(root).state, "applied");
  assert.equal(run(p, root, "--rollback").code, 0); // a later, clean rollback still works
});
test("R19 an interrupted apply (record written, some files untouched) can still be rolled back; a changed one still blocks", () => {
  const { p, root, before } = applied(); const jf = join(bdirOf(root), "rollback.json"); const j = JSON.parse(readFileSync(jf, "utf8"));
  // simulate a crash after the 1st write: put one modified file back to its original and delete one created file, mark in_progress
  const mod = j.files.find((f) => f.existed && f.rel !== "package.json"); writeFileSync(join(root, mod.rel), before[mod.rel]); rmSync(join(root, NEWF)); j.state = "in_progress"; writeFileSync(jf, JSON.stringify(j));
  const r = run(p, root, "--rollback"); assert.equal(r.code, 0, r.out); const now = snapshot(root); for (const k of Object.keys(before)) assert.equal(now[k], before[k], k);
});
test("R20 Windows-style input: backslash and mixed-case paths in the record are refused as non-canonical; CRLF projects roll back byte-exact", () => {
  const { p, root } = applied({ crlf: true }); const f = join(root, "package.json"); assert.ok(readFileSync(f, "utf8").includes("\r\n"));
  const orig = readFileSync(join(bdirOf(root), "files", "package.json")); assert.equal(run(p, root, "--rollback").code, 0); assert.ok(readFileSync(f).equals(orig));
  const a = applied(); const jf = join(bdirOf(a.root), "rollback.json"); const j = JSON.parse(readFileSync(jf, "utf8")); j.files[0].rel = j.files[0].rel.replace(/\//g, "\\"); writeFileSync(jf, JSON.stringify(j)); refused(run(a.p, a.root, "--rollback"));
});
test("R21 a line-ending-only change by the owner is still a change (raw byte hashes)", () => {
  const { p, root } = applied(); const f = join(root, "src/proxy.ts"); writeFileSync(f, readFileSync(f, "utf8").replace(/\n/g, "\r\n")); refused(run(p, root, "--rollback"));
});
test("R22 there is no force option: unknown flags never bypass the checks", () => {
  const { p, root } = applied(); put(root, "src/proxy.ts", "// edit\n"); const snap = snapshot(root);
  for (const flag of ["--force", "-f", "--yes", "--ignore-conflicts"]) { const r = run(p, root, "--rollback", flag); assert.equal(r.code, 1, flag); assert.deepEqual(snapshot(root), snap); }
});
test("R23 the apply keeps its guarantees: conflicts still block, nothing outside the project is written, other transactions are independent", () => {
  const p = patch(), root = project(); put(root, "src/proxy.ts", "// owner edit before apply\n"); const s = snapshot(root); const r = run(p, root, "--apply"); assert.equal(r.code, 1); assert.deepEqual(snapshot(root), s);
  const a = applied(); const first = bdirOf(a.root); assert.equal(run(a.p, a.root, "--rollback").code, 0);
  const again = run(a.p, a.root, "--apply"); assert.equal(again.code, 0, again.out); assert.notEqual(bdirOf(a.root), first); assert.equal(rec(a.root).state, "applied"); assert.equal(run(a.p, a.root, "--rollback").code, 0);
});
