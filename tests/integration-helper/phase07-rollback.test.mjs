// Rollback safety regression tests (NOT part of the app test glob).
// Run: node --test tests/integration-helper/phase07-rollback.test.mjs
// Every test runs the real scripts/phase07-integrate.mjs in a child process against throw-away folders created under the OS temp
// directory (names contain a space, like a Windows path). No network, no real project, no .env file is ever read.
//
// What these tests protect: --rollback must never overwrite, delete or partially undo anything the owner changed after --apply.
// Rollback is ALL-OR-NOTHING: one conflict anywhere refuses the whole rollback before any file is touched.
import nodeTest from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, lstatSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, "..", "..");
const SCRIPT = join(REPO, "scripts", "phase07-integrate.mjs");
const test = nodeTest;
const lf = (s) => s.replace(/\r\n/g, "\n");
const h = (s) => createHash("sha256").update(lf(s)).digest("hex");
const raw = (b) => createHash("sha256").update(b).digest("hex");
const made = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); made.push(d); return d; };
nodeTest.after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const put = (base, rel, text) => { const f = join(base, ...rel.split("/")); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
const get = (base, rel) => readFileSync(join(base, ...rel.split("/")), "utf8");

const PREREQ = ["src/lib/auth/session.ts", "src/proxy.ts", "supabase/migrations/20261117120000_phase05_network_account_management.sql", "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql", "supabase/migrations/20261124120100_phase06_canonical_identifier.sql", "supabase/migrations/20261124120200_phase06_storage.sql", "src/lib/admin/core/actions.ts", "src/lib/admin/core/sections.ts", "src/app/admin/layout.tsx", "src/app/admin/evidence/route.ts", "src/lib/phase06/server.ts"];
const OLD = { "src/proxy.ts": 'const P = ["/a"];\n', "src/lib/dashboard/core/nav.ts": "// old nav\n" };
const NEW = { "src/proxy.ts": 'const P = ["/a", "/admin"];\n', "src/lib/dashboard/core/nav.ts": "// new nav\n", "src/lib/tasks/core/model.ts": "export const X = 1;\n", "supabase/migrations/20261124120000_phase07_tasks_campaigns_admin.sql": "-- migration\n" };
const PKG = (t) => JSON.stringify({ name: "al-task", scripts: { dev: "next dev", test: t } }, null, 2) + "\n";
const OLD_TEST = 'node --test "tests/dashboard/*.test.mjs"', NEW_TEST = 'node --test "tests/dashboard/*.test.mjs" "tests/support/*.test.mjs"';
const MIG = "supabase/migrations/20261124120000_phase07_tasks_campaigns_admin.sql";
const INTEGRATED = ["src/proxy.ts", "src/lib/dashboard/core/nav.ts", "src/lib/tasks/core/model.ts", MIG, "package.json"]; // every file one apply touches

function patch() {
  const dir = tmp("al patch ");
  const list = [];
  for (const [rel, text] of Object.entries(NEW)) { put(dir, rel, text); list.push({ path: rel, sha256: h(text), status: rel in OLD ? "modified" : "new", baseSha256: rel in OLD ? h(OLD[rel]) : null }); }
  put(dir, "phase07-manifest.json", JSON.stringify({ phase: "07", base: "test", files: list, packageScripts: { test: { old: OLD_TEST, new: NEW_TEST } } }));
  return dir;
}
function project({ crlf = false } = {}) {
  const dir = tmp("al task proj ");
  const w = (t) => (crlf ? t.replace(/\n/g, "\r\n") : t);
  for (const rel of PREREQ) put(dir, rel, "x\n");
  put(dir, "package.json", w(PKG(OLD_TEST)));
  for (const [rel, t] of Object.entries(OLD)) put(dir, rel, w(t));
  put(dir, ".env.local", "SECRET=do-not-touch\n");
  put(dir, "src/unrelated.ts", "// the owner's own file, not part of Phase 07\n");
  put(dir, "docs/mine.md", "# my notes\n");
  return dir;
}
/** Complete picture of a folder: files (content), folders and symbolic links (never followed). */
function snap(dir) {
  const o = {};
  const walk = (d, p = "") => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const r = p + n.name, full = join(d, n.name);
      if (n.isSymbolicLink()) o[r] = `-> ${readlinkSync(full)}`;
      else if (n.isDirectory()) { o[r + "/"] = "<dir>"; walk(full, r + "/"); } else o[r] = readFileSync(full).toString("base64");
    }
  };
  walk(dir); return o;
}
const withoutBackups = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith(".phase07-backup")));
const run = (patchDir, root, ...a) => { const r = spawnSync(process.execPath, [SCRIPT, "--patch", patchDir, "--root", root, ...a], { encoding: "utf8" }); return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") }; };
const txDir = (root) => { const b = join(root, ".phase07-backup"); const n = readdirSync(b).filter((x) => existsSync(join(b, x, "rollback.json"))).sort(); return join(b, n[n.length - 1]); };
const readTx = (root) => JSON.parse(readFileSync(join(txDir(root), "rollback.json"), "utf8"));
const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((q) => [q, x[q]])) : x));
const seal = (tx) => { const { integrity, ...b } = tx; return { ...b, integrity: raw(Buffer.from(canon(b))) }; };
/** Edits rollback.json. reseal:true recomputes a VALID checksum (proves path/field validation does not rely on the checksum alone). */
function tamper(root, fn, { reseal = true } = {}) {
  const f = join(txDir(root), "rollback.json"); const tx = JSON.parse(readFileSync(f, "utf8")); fn(tx);
  writeFileSync(f, JSON.stringify(reseal ? seal(tx) : tx, null, 2));
}
/** Fresh project + package, apply done; returns the pieces every test needs. */
function applied(opts) {
  const p = patch(), root = project(opts), before = snap(root);
  const r = run(p, root, "--apply"); assert.equal(r.code, 0, r.out);
  return { p, root, before, afterApply: snap(root) };
}
const backupFile = (root, rel) => join(txDir(root), ...(rel === "package.json" ? ["package.json.original"] : ["files", ...rel.split("/")]));

test("R0 --apply records the full transaction: hashes, backups, root identity, package identity, no secrets", () => {
  const { p, root } = applied();
  const tx = readTx(root), dir = txDir(root);
  assert.equal(tx.format, 2); assert.equal(tx.status, "applied"); assert.match(tx.transactionId, /^[0-9a-f-]{36}$/);
  assert.equal(tx.rootReal, realpathSync(root)); assert.equal(tx.dir, basename(dir));
  assert.equal(tx.package.manifestSha256, raw(readFileSync(join(p, "phase07-manifest.json"))));
  assert.deepEqual(tx.entries.map((e) => e.rel).sort(), [...INTEGRATED].sort());
  for (const e of tx.entries) {
    assert.equal(e.state, "written"); assert.equal(e.postSha256, raw(readFileSync(join(root, ...e.rel.split("/")))), `post hash of ${e.rel}`);
    if (e.kind === "modified") { assert.equal(e.existedBefore, true); assert.equal(e.originalSha256, raw(readFileSync(backupFile(root, e.rel))), `original hash of ${e.rel}`); assert.notEqual(e.originalSha256, e.postSha256); }
    else { assert.equal(e.existedBefore, false); assert.equal(e.originalSha256, null); assert.equal(e.backup, null); }
  }
  const pk = tx.entries.find((e) => e.rel === "package.json"); assert.equal(pk.kind, "modified"); assert.equal(pk.backup, "package.json.original");
  assert.deepEqual(tx.createdDirs, ["src/lib/tasks", "src/lib/tasks/core"]);
  const text = readFileSync(join(dir, "rollback.json"), "utf8"); assert.ok(!/SECRET|do-not-touch/.test(text), "no secret content in the metadata");
  assert.ok(!existsSync(join(dir, ".env.local")) && !Object.keys(snap(dir)).some((k) => /\.env/.test(k)), "no .env file copied into the backup");
});

test("R1 normal rollback restores every original, removes every created file and touches nothing else", () => {
  const { p, root, before } = applied();
  const r = run(p, root, "--rollback"); assert.equal(r.code, 0, r.out); assert.match(r.out, /2 file\(s\) restored|3 file\(s\) restored/);
  assert.deepEqual(withoutBackups(snap(root)), before, "files AND folders are exactly as before the apply (hashes included)");
  assert.equal(get(root, ".env.local"), "SECRET=do-not-touch\n");
  assert.equal(get(root, "src/unrelated.ts"), "// the owner's own file, not part of Phase 07\n");
  assert.equal(readTx(root).status, "rolled-back");
});

test("R1b normal rollback works for CRLF projects and restores the original bytes exactly", () => {
  const { p, root, before } = applied({ crlf: true });
  assert.equal(run(p, root, "--rollback").code, 0);
  assert.deepEqual(withoutBackups(snap(root)), before);
});

test("R2 a modified existing integrated file is a conflict: it is kept, and nothing else is partially rolled back", () => {
  const { p, root } = applied();
  put(root, "src/proxy.ts", "// owner edit after the apply\n"); const now = snap(root);
  const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /src\/proxy\.ts: changed after the apply/); assert.match(r.out, /NO file was changed/);
  assert.deepEqual(snap(root), now, "the whole project AND the backup folder are untouched");
  assert.equal(readTx(root).status, "applied", "the transaction was not marked rolled back");
});

test("R3 a package.json modified after the apply is reported and stays byte-for-byte unchanged", () => {
  const { p, root } = applied();
  const pk = JSON.parse(get(root, "package.json")); pk.dependencies = { left: "1.0.0" }; pk.scripts.mine = "echo mine";
  writeFileSync(join(root, "package.json"), JSON.stringify(pk, null, 2) + "\n");
  const bytes = readFileSync(join(root, "package.json")), now = snap(root);
  const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /package\.json \(high-risk file\): changed after the apply/);
  assert.ok(readFileSync(join(root, "package.json")).equals(bytes));
  assert.deepEqual(snap(root), now, "no other target file was modified");
  // the user's file can never be replaced by --rollback: the only way back is by hand (docs/phase-07-integration.md)
  assert.equal(run(p, root, "--rollback").code, 1);
  assert.ok(readFileSync(join(root, "package.json")).equals(bytes));
});

test("R4 a newly created file the owner changed is never deleted", () => {
  const { p, root } = applied();
  put(root, "src/lib/tasks/core/model.ts", "export const X = 'mine';\n"); const bytes = readFileSync(join(root, "src/lib/tasks/core/model.ts")), now = snap(root);
  const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /src\/lib\/tasks\/core\/model\.ts: changed after the apply/);
  assert.ok(readFileSync(join(root, "src/lib/tasks/core/model.ts")).equals(bytes)); assert.deepEqual(snap(root), now);
});

test("R5 a missing original backup aborts before any target file is modified (replaced file and package.json)", () => {
  for (const rel of ["src/proxy.ts", "package.json"]) {
    const { p, root } = applied(); rmSync(backupFile(root, rel)); const now = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, rel + r.out); assert.match(r.out, /original backup is missing/, rel); assert.deepEqual(snap(root), now, rel);
  }
});

test("R6 a corrupted backup (SHA-256 differs from the recorded original) aborts safely", () => {
  for (const rel of ["src/lib/dashboard/core/nav.ts", "package.json"]) {
    const { p, root } = applied(); writeFileSync(backupFile(root, rel), "// not the original\n"); const now = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, rel + r.out); assert.match(r.out, /backup is corrupted/, rel); assert.deepEqual(snap(root), now, rel);
  }
});

test("R7 an integrated file deleted after the apply is a conflict and nothing is partially rolled back", () => {
  for (const rel of ["src/lib/tasks/core/model.ts", "src/proxy.ts", "package.json"]) {
    const { p, root } = applied(); rmSync(join(root, ...rel.split("/"))); const now = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, rel + r.out); assert.match(r.out, /missing, it was deleted after the apply/, rel); assert.deepEqual(snap(root), now, rel);
  }
});

test("R8 symbolic links: a linked destination folder, a linked destination file and a linked backup are refused; nothing outside is touched", (t) => {
  // (a) the folder the apply created is replaced by a link to a folder outside the project that holds an identical-looking file
  { const { p, root } = applied(); const outside = tmp("al outside "); put(outside, "core/model.ts", NEW["src/lib/tasks/core/model.ts"]);
    rmSync(join(root, "src/lib/tasks"), { recursive: true });
    try { symlinkSync(outside, join(root, "src/lib/tasks"), "junction"); } catch { t.skip("symlinks not permitted on this machine"); return; }
    const outBefore = snap(outside), rootBefore = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /symbolic link/);
    assert.deepEqual(snap(outside), outBefore, "nothing outside the project was removed or written"); assert.deepEqual(snap(root), rootBefore); }
  // (b) a replaced file is swapped for a link to an outside file with the post-apply content
  { const { p, root } = applied(); const outside = tmp("al outside "); put(outside, "proxy.ts", NEW["src/proxy.ts"]);
    rmSync(join(root, "src/proxy.ts"));
    try { symlinkSync(join(outside, "proxy.ts"), join(root, "src/proxy.ts"), "file"); } catch { /* file links need a privilege on some Windows machines */ }
    if (lstatSync(join(root, "src/proxy.ts"), { throwIfNoEntry: false })?.isSymbolicLink()) {
      const outBefore = snap(outside), rootBefore = snap(root);
      const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /symbolic link/);
      assert.deepEqual(snap(outside), outBefore); assert.deepEqual(snap(root), rootBefore); } }
  // (c) a backup file is replaced by a link to an outside file holding the correct original bytes
  { const { p, root } = applied(); const outside = tmp("al outside "); put(outside, "orig.ts", OLD["src/proxy.ts"]);
    const b = backupFile(root, "src/proxy.ts"); rmSync(b);
    try { symlinkSync(join(outside, "orig.ts"), b, "file"); } catch { return; }
    const rootBefore = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /backup path contains a symbolic link|not a regular file/); assert.deepEqual(snap(root), rootBefore); }
  // (d) apply: .phase07-backup itself is a link to a folder outside the project
  { const p = patch(), root = project(), outside = tmp("al outside ");
    try { symlinkSync(outside, join(root, ".phase07-backup"), "junction"); } catch { return; }
    const before = snap(root); const r = run(p, root, "--apply"); assert.equal(r.code, 1, r.out); assert.match(r.out, /\.phase07-backup: is a symbolic link/);
    assert.deepEqual(readdirSync(outside), [], "no backup was written through the link"); assert.deepEqual(snap(root), before); }
});

test("R9 malicious or malformed paths in the transaction are rejected even when the metadata checksum is valid", () => {
  const bad = ["../victim.txt", "/etc/passwd", "C:\\Windows\\x.txt", "D:/x.txt", "\\\\server\\share\\x", "src\\..\\..\\x.txt", "src/../../x.txt", ".env.local", "src/.env", "node_modules/x/y.js", ".git/config", "src\\proxy.ts", "src/a.ts:stream", "src/con.ts", "src/x.", ""];
  for (const evil of bad) {
    const { p, root } = applied(); const victim = tmp("al victim "); put(victim, "victim.txt", "keep me\n");
    const target = evil === "../victim.txt" ? relative(root, join(victim, "victim.txt")).split("\\").join("/") : evil;
    tamper(root, (tx) => { tx.entries.push({ rel: target, kind: "created", existedBefore: false, originalSha256: null, backup: null, postSha256: raw("keep me\n"), state: "written" }); });
    const now = snap(root), outside = snap(victim);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, JSON.stringify(evil) + r.out); assert.match(r.out, /REJECTED/); assert.match(r.out, /unsafe or malformed path/, evil);
    assert.deepEqual(snap(root), now, evil); assert.deepEqual(snap(victim), outside, "nothing outside the project changed");
  }
  { // a backup location pointing outside the transaction folder, and a created-folder entry pointing outside the project
    const { p, root } = applied(); const victim = tmp("al victim "); put(victim, "sub/keep.txt", "keep\n");
    tamper(root, (tx) => { tx.entries.find((e) => e.rel === "src/proxy.ts").backup = "../../src/proxy.ts"; });
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /unexpected backup location/);
    const a2 = applied(); const rel = relative(a2.root, join(victim, "sub")).split("\\").join("/");
    tamper(a2.root, (tx) => { tx.createdDirs.push(rel); });
    const r2 = run(a2.p, a2.root, "--rollback"); assert.equal(r2.code, 1, r2.out); assert.match(r2.out, /createdDirs/); assert.ok(existsSync(join(victim, "sub", "keep.txt")));
  }
});

test("R10 a different destination root is rejected (a copy of the project, or another project's transaction folder)", () => {
  const { p, root } = applied(); const copy = tmp("al copy "); cpSync(root, copy, { recursive: true });
  const copyBefore = snap(copy), rootBefore = snap(root);
  const r = run(p, copy, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /destination root mismatch/);
  assert.deepEqual(snap(copy), copyBefore); assert.deepEqual(snap(root), rootBefore);
  const other = project(); assert.equal(run(p, other, "--apply").code, 0); const otherBefore = snap(other);
  const r2 = run(p, other, "--rollback", txDir(root)); assert.equal(r2.code, 2, r2.out); assert.match(r2.out, /not a transaction folder inside/);
  assert.deepEqual(snap(other), otherBefore);
  // a tampered recorded root with a valid checksum is also caught (identity is compared with the real path of --root)
  tamper(root, (tx) => { tx.rootReal = join(tx.rootReal, "elsewhere"); }); const now = snap(root);
  const r3 = run(p, root, "--rollback"); assert.equal(r3.code, 1, r3.out); assert.match(r3.out, /destination root mismatch/); assert.deepEqual(snap(root), now);
});

test("R11 dry run (apply default and --rollback --check) writes nothing and never corrupts rollback state", () => {
  const p = patch(), root = project(), before = snap(root);
  assert.equal(run(p, root).code, 0); assert.deepEqual(snap(root), before, "dry run before the apply");
  assert.equal(run(p, root, "--apply").code, 0); const afterApply = snap(root);
  const d = run(p, root); assert.equal(d.code, 0, d.out); assert.match(d.out, /identical 4/); assert.deepEqual(snap(root), afterApply, "dry run after the apply (backup folder included)");
  const c = run(p, root, "--rollback", "--check"); assert.equal(c.code, 0, c.out); assert.match(c.out, /Rollback check passed/); assert.deepEqual(snap(root), afterApply, "--rollback --check writes nothing");
  put(root, "src/proxy.ts", "// edit\n"); const edited = snap(root);
  const c2 = run(p, root, "--rollback", "--check"); assert.equal(c2.code, 1, c2.out); assert.match(c2.out, /REFUSED/); assert.deepEqual(snap(root), edited, "a refused check changes nothing either");
  writeFileSync(join(root, "src/proxy.ts"), NEW["src/proxy.ts"]);
  const r = run(p, root, "--rollback"); assert.equal(r.code, 0, r.out); assert.deepEqual(withoutBackups(snap(root)), before, "rollback state was intact: the real rollback still succeeds");
});

test("R12 one conflict among all integrated files refuses the complete rollback, whichever file it is", () => {
  for (const rel of INTEGRATED) {
    const { p, root } = applied();
    if (rel === "package.json") { const pk = JSON.parse(get(root, rel)); pk.scripts.extra = "x"; put(root, rel, JSON.stringify(pk, null, 2) + "\n"); } else put(root, rel, `// owner edit of ${rel}\n`);
    const now = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, rel + r.out); assert.match(r.out, /1 conflict\(s\)/, rel); assert.match(r.out, /NO file was changed/);
    assert.deepEqual(snap(root), now, `${rel}: every other file is exactly as it was before the attempt`);
  }
});

test("R12b ALL conflicts are listed in one report (not just the first)", () => {
  const { p, root } = applied();
  put(root, "src/proxy.ts", "// e1\n"); rmSync(join(root, "src/lib/tasks/core/model.ts")); writeFileSync(backupFile(root, "src/lib/dashboard/core/nav.ts"), "bad\n");
  const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /3 conflict\(s\)/);
  assert.match(r.out, /src\/proxy\.ts: changed/); assert.match(r.out, /model\.ts: missing/); assert.match(r.out, /nav\.ts: the original backup is corrupted/);
});

test("R13 repeated rollback is a clear no-op and never destroys the owner's later work", () => {
  const { p, root } = applied();
  assert.equal(run(p, root, "--rollback").code, 0); const afterFirst = snap(root);
  const r = run(p, root, "--rollback"); assert.equal(r.code, 0, r.out); assert.match(r.out, /already rolled back/); assert.deepEqual(snap(root), afterFirst);
  put(root, "src/proxy.ts", "// owner work after the rollback\n"); put(root, "src/lib/tasks/core/model.ts", "// owner file with the same name\n"); const later = snap(root);
  const r2 = run(p, root, "--rollback"); assert.equal(r2.code, 0, r2.out); assert.match(r2.out, /already rolled back/); assert.deepEqual(snap(root), later, "nothing was restored or deleted a second time");
});

test("R14 transaction metadata tampering is detected and the rollback is rejected", () => {
  const cases = {
    "a recorded hash edited": (root) => tamper(root, (tx) => { tx.entries[0].postSha256 = "0".repeat(64); }, { reseal: false }),
    "status forged to rolled-back (must NOT pass as a harmless no-op)": (root) => tamper(root, (tx) => { tx.status = "rolled-back"; }, { reseal: false }),
    "an entry removed": (root) => tamper(root, (tx) => { tx.entries.pop(); }, { reseal: false }),
    "invalid JSON": (root) => writeFileSync(join(txDir(root), "rollback.json"), "{ not json"),
    "truncated file": (root) => { const f = join(txDir(root), "rollback.json"); writeFileSync(f, readFileSync(f, "utf8").slice(0, 200)); },
    "legacy format without hash records": (root) => writeFileSync(join(txDir(root), "rollback.json"), JSON.stringify({ created: [{ rel: "src/lib/tasks/core/model.ts", sha: "x" }], replaced: [{ rel: "src/proxy.ts" }], package: "package.json.original" })),
    "unknown format number": (root) => tamper(root, (tx) => { tx.format = 99; }),
    "transaction id replaced by junk (valid checksum)": (root) => tamper(root, (tx) => { tx.transactionId = "not-a-uuid"; }),
    "inconsistent entry (created file with an original hash), valid checksum": (root) => tamper(root, (tx) => { tx.entries.find((e) => e.kind === "created").originalSha256 = "1".repeat(64); }),
    "duplicate entry, valid checksum": (root) => tamper(root, (tx) => { tx.entries.push({ ...tx.entries[0] }); }),
  };
  for (const [name, doIt] of Object.entries(cases)) {
    const { p, root } = applied(); doIt(root); const now = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, name + "\n" + r.out); assert.match(r.out, /REJECTED/, name); assert.deepEqual(snap(root), now, name);
  }
  { // the transaction folder renamed: the recorded folder name no longer matches
    const { p, root } = applied(); const d = txDir(root); renameSync(d, join(dirname(d), "renamed-copy")); const now = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /folder name does not match/); assert.deepEqual(snap(root), now);
  }
  { // no rollback.json at all
    const { p, root } = applied(); rmSync(join(txDir(root), "rollback.json")); const r = run(p, root, "--rollback"); assert.equal(r.code, 2, r.out);
  }
});

test("R15 an interrupted rollback is reported, keeps its backups, and resumes safely", () => {
  const { p, root, before } = applied();
  const r = run(p, root, "--rollback", "--simulate-rollback-failure-after", "2"); assert.equal(r.code, 1, r.out); assert.match(r.out, /INTERRUPTED/); assert.match(r.out, /2 of 5/); assert.match(r.out, /run the same --rollback command again/);
  assert.equal(readTx(root).status, "rolling-back");
  const mid = snap(root); assert.notDeepEqual(withoutBackups(mid), before, "a mixed state exists, and it was reported");
  const blocked = run(p, root, "--apply"); assert.equal(blocked.code, 1); assert.match(blocked.out, /earlier transaction is unfinished/); assert.deepEqual(snap(root), mid, "a new apply is refused while a transaction is unfinished");
  const r2 = run(p, root, "--rollback"); assert.equal(r2.code, 0, r2.out); assert.deepEqual(withoutBackups(snap(root)), before, "resumed: everything is back to the original");
  assert.equal(readTx(root).status, "rolled-back");
});

test("R15b a resumed rollback still refuses to overwrite a file the owner edited in between", () => {
  const { p, root } = applied();
  assert.equal(run(p, root, "--rollback", "--simulate-rollback-failure-after", "1").code, 1);
  // the rollback works through the entries from the last to the first: package.json is already restored, src/proxy.ts is not yet
  put(root, "src/proxy.ts", "// owner edit while the rollback was interrupted\n"); const now = snap(root);
  const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.match(r.out, /src\/proxy\.ts: changed after the apply/); assert.deepEqual(snap(root), now);
  assert.equal(readTx(root).status, "rolling-back");
});

test("R16 crash recovery: an apply that stopped before writing its last file is rolled back, a finished apply is judged strictly", () => {
  { // simulate a crash: status 'applying', the last entry still 'pending' and its file still in the original state
    const { p, root, before } = applied();
    writeFileSync(join(root, "package.json"), Buffer.from(before["package.json"], "base64"));
    tamper(root, (tx) => { tx.status = "applying"; tx.entries.find((e) => e.rel === "package.json").state = "pending"; });
    const r = run(p, root, "--rollback"); assert.equal(r.code, 0, r.out);
    assert.deepEqual(withoutBackups(snap(root)), before);
  }
  { // a FINISHED apply whose file was put back to its original state by the owner: not what the apply left, so strictly a conflict
    const { p, root } = applied(); writeFileSync(join(root, "src/proxy.ts"), OLD["src/proxy.ts"]); const now = snap(root);
    const r = run(p, root, "--rollback"); assert.equal(r.code, 1, r.out); assert.deepEqual(snap(root), now);
  }
});

test("R17 Windows path rules in manifests: streams, reserved device names and trailing dots/spaces are refused", () => {
  for (const bad of ["src/a.ts:stream", "src/CON.ts", "src/nul", "src/aux.txt", "src/com1.ts", "src/lpt9", "src/x.", "src/x ", "src/.../y.ts", "src/\u0001.ts"]) {
    const q = patch(); const m = JSON.parse(get(q, "phase07-manifest.json")); m.files.push({ path: bad, sha256: "0".repeat(64), status: "new", baseSha256: null }); put(q, "phase07-manifest.json", JSON.stringify(m));
    const root = project(), before = snap(root); const r = run(q, root, "--apply"); assert.equal(r.code, 1, JSON.stringify(bad)); assert.match(r.out, /Unsafe or forbidden path/, JSON.stringify(bad)); assert.deepEqual(snap(root), before);
  }
  { const q = patch(); const m = JSON.parse(get(q, "phase07-manifest.json")); m.files.push({ path: "package.json", sha256: "0".repeat(64), status: "new", baseSha256: null }); put(q, "phase07-manifest.json", JSON.stringify(m));
    const r = run(q, project(), "--apply"); assert.equal(r.code, 1); assert.match(r.out, /package\.json must not be shipped/); }
});

test("R18 apply behaviour is preserved: dry run is the default, --apply is required, owner-modified files still block, prerequisites still checked", () => {
  const p = patch(), root = project(), before = snap(root);
  assert.equal(run(p, root).code, 0); assert.deepEqual(snap(root), before);
  put(root, "src/proxy.ts", "// mine\n"); const mine = snap(root);
  const r = run(p, root, "--apply"); assert.equal(r.code, 1); assert.match(r.out, /changed in your project since Phase 06/); assert.deepEqual(snap(root), mine, "nothing written, no transaction created");
  const r2 = run(p, root, "--apply", "--rollback"); assert.equal(r2.code, 2, r2.out);
  const bare = project(); rmSync(join(bare, "supabase"), { recursive: true }); assert.match(run(p, bare, "--apply").out, /Prerequisite missing/);
});

test("R19 rollback only ever acts on its own transaction (latest one; older ones and unrelated files stay untouched)", () => {
  const { p, root, before } = applied();
  assert.equal(run(p, root, "--rollback").code, 0); const tx1 = readFileSync(join(txDir(root), "rollback.json"));
  const first = txDir(root);
  assert.equal(run(p, root, "--apply").code, 0); assert.notEqual(txDir(root), first, "the second apply has its own transaction folder");
  assert.equal(run(p, root, "--rollback").code, 0);
  assert.ok(readFileSync(join(first, "rollback.json")).equals(tx1), "the first (finished) transaction file was not rewritten");
  assert.deepEqual(withoutBackups(snap(root)), before);
  const elsewhere = tmp("al elsewhere "); cpSync(txDir(root), join(elsewhere, "tx"), { recursive: true });
  const r = run(p, root, "--rollback", join(elsewhere, "tx")); assert.equal(r.code, 2, r.out); assert.match(r.out, /not a transaction folder inside/);
});

test("R20 an apply with nothing to change creates no empty transaction (so --rollback still reaches the real one)", () => {
  const { p, root, before } = applied();
  const r = run(p, root, "--apply"); assert.equal(r.code, 0, r.out); assert.match(r.out, /Nothing to change/);
  assert.equal(readdirSync(join(root, ".phase07-backup")).length, 1);
  assert.equal(run(p, root, "--rollback").code, 0); assert.deepEqual(withoutBackups(snap(root)), before);
});

test("R21 a failure in the middle of --apply is rolled back with the same verified procedure, and the transaction is closed", () => {
  const p = patch(), root = project(), before = snap(root);
  const r = run(p, root, "--apply", "--simulate-failure-after", "2"); assert.equal(r.code, 1, r.out); assert.match(r.out, /Rolling back/);
  assert.deepEqual(withoutBackups(snap(root)), before); assert.equal(readTx(root).status, "rolled-back");
  const again = run(p, root, "--rollback"); assert.equal(again.code, 0, again.out); assert.match(again.out, /already rolled back/);
  const ok = run(p, root, "--apply"); assert.equal(ok.code, 0, ok.out); // the project is usable again
});

test("R22 the real package manifest passes the (stricter) path rules: no real Phase 07 path is rejected", { skip: existsSync(join(REPO, "phase07-manifest.json")) && !existsSync(join(REPO, "package.json")) ? false : "only meaningful inside the unpacked Phase 07 package" }, () => {
  const root = project(); const r = run(REPO, root);
  assert.doesNotMatch(r.out, /Unsafe or forbidden path/); assert.doesNotMatch(r.out, /Package file is damaged/); assert.doesNotMatch(r.out, /Package file missing/);
});
