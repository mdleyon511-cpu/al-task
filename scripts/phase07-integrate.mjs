#!/usr/bin/env node
// AL Task Phase 07 — safe integration helper.
//
//   node <patch>/scripts/phase07-integrate.mjs --root <project>                      dry run (default): read-only report, nothing is written
//   node <patch>/scripts/phase07-integrate.mjs --root <project> --apply              apply, only when nothing blocks
//   node <patch>/scripts/phase07-integrate.mjs --root <project> --rollback --check   read-only: would the rollback be safe? (writes nothing)
//   node <patch>/scripts/phase07-integrate.mjs --root <project> --rollback           undo the last applied run (or --rollback <backup folder>)
//
// The patch folder holds phase07-manifest.json: every file with its SHA-256 and whether it is NEW or MODIFIED (with the SHA-256 of
// the Phase 06 original it was based on). Per file:
//   new, absent            -> create
//   same content (any CRLF/LF)  -> skip
//   modified, equals the Phase 06 original -> replace (the original is backed up first)
//   anything else (owner-modified file, or a new file that already exists with other content) -> CONFLICT, nothing is written
// package.json: only the "scripts" keys named in the manifest are set, and only when they still hold the Phase 06 value.
//
// Transaction (format 2): every --apply writes <project>/.phase07-backup/<id>/rollback.json BEFORE each file is touched: per file its
// path, whether it existed, the SHA-256 of the original, the backup location and the SHA-256 the file must have right after the apply.
// --rollback verifies ALL of it first (current hashes, backups, paths, symbolic links, project identity, metadata checksum) and changes
// NOTHING unless every file passes. A file you edited, replaced or deleted after the apply is a conflict: the whole rollback is refused
// and your file stays exactly as it is. There is deliberately no --force option.
// Never: reads or writes .env*, executes SQL, runs git, installs packages, deploys, or touches Production.
// Exit codes: 0 ok, 1 conflicts / failure, 2 bad arguments or invalid patch.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null; };
const has = (n) => argv.includes(n);
const here = dirname(fileURLToPath(import.meta.url));
const patchDir = resolve(opt("--patch") ?? join(here, ".."));
const root = resolve(opt("--root") ?? process.cwd());
const APPLY = has("--apply"), ROLLBACK = has("--rollback"), CHECK = has("--check");
const failAfter = Number(opt("--simulate-failure-after") ?? "-1"); // test hook only (apply)
const rbFailAfter = Number(opt("--simulate-rollback-failure-after") ?? "-1"); // test hook only (rollback)

const die = (code, msg) => { console.error(msg); process.exit(code); };
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const lf = (s) => s.replace(/\r\n/g, "\n");
const TEXT = /\.(ts|tsx|mjs|js|json|md|css|txt|sql|toml|example)$/i;
const isText = (rel) => TEXT.test(rel);
const hashOf = (rel, buf) => sha(isText(rel) ? Buffer.from(lf(buf.toString("utf8"))) : buf); // content hash (line-ending insensitive): package files vs project files
const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Path safety: POSIX relative paths only; Windows separators are normalised first. Never an .env file, a drive/stream (:), a reserved Windows device name, or a segment ending in "." or " ". */
function safeRel(p) {
  if (typeof p !== "string") return null;
  const n = p.replace(/\\/g, "/");
  if (!n || n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.includes(":") || n.split("/").some((s) => s === ".." || s === "." || s === "")) return null;
  if (n.split("/").some((s) => /^\.env/i.test(s)) || /(^|\/)(node_modules|\.git|\.next)(\/|$)/.test(n)) return null;
  if (n.split("/").some((s) => /[. ]$/.test(s) || WIN_RESERVED.test(s))) return null;
  if (/[\u0000-\u001f]/.test(n)) return null;
  return n;
}
/** Paths read back from transaction metadata must already be in canonical POSIX form (no backslashes, nothing to normalise). */
const strictRel = (p) => { const n = safeRel(p); return n !== null && n === p ? n : null; };
const abs = (base, rel) => join(base, ...rel.split("/"));
const lstatSafe = (p) => { try { return lstatSync(p); } catch { return null; } };
/** True when the file, or any folder on the way from base to it, is a symbolic link / junction (never followed: it could point outside the project). */
function hasSymlink(base, rel) {
  let cur = base;
  for (const seg of rel.split("/")) { cur = join(cur, seg); const st = lstatSafe(cur); if (!st) return false; if (st.isSymbolicLink()) return true; }
  return false;
}
const sameName = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
/** Containment by path arithmetic on REAL paths (not a string-prefix test). */
function within(baseReal, targetReal) {
  const r = relative(baseReal, targetReal);
  return r === "" || (!isAbsolute(r) && r !== ".." && !r.startsWith(".." + sep));
}
/** The real path of the file (or of its nearest existing ancestor) must stay inside baseReal. */
function resolvesInside(baseReal, file) {
  let cur = file;
  for (;;) {
    try { return within(baseReal, realpathSync(cur)); } catch { const up = dirname(cur); if (up === cur) return false; cur = up; }
  }
}
/** Reads a path without following links: absent | file (with bytes and SHA-256) | other (folder, link, device...). */
function probe(p) {
  const st = lstatSafe(p);
  if (!st) return { state: "absent" };
  if (!st.isFile() || st.isSymbolicLink()) return { state: "other" };
  const buf = readFileSync(p);
  return { state: "file", buf, hash: sha(buf) };
}
/** Write through a temporary file in the same folder, then rename: a file is never left half-written. */
function atomicWrite(file, buf, mode) {
  const tmp = `${file}.p07tmp-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmp, buf, { flag: "wx" });
    if (mode !== undefined) { try { chmodSync(tmp, mode); } catch { /* not supported on this file system */ } }
    renameSync(tmp, file);
  } catch (e) { try { rmSync(tmp, { force: true }); } catch { /* best effort */ } throw e; }
}

if (APPLY && ROLLBACK) die(2, "Use either --apply or --rollback, not both.");
let rootReal;
try { rootReal = realpathSync(root); } catch { die(2, `Cannot resolve ${root}.`); }

// ---------------------------------------------------------------- transaction store (format 2)
const BACKUP_ROOT = join(root, ".phase07-backup");
const TX_FORMAT = 2;
const TX_STATUS = new Set(["applying", "applied", "rolling-back", "rolled-back"]);
/** Canonical JSON (sorted keys) so the checksum does not depend on key order. */
const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((q) => [q, x[q]])) : x));
const sealed = (tx) => { const { integrity: _drop, ...body } = tx; return { ...body, integrity: sha(Buffer.from(canon(body))) }; };
const saveTx = (dir, tx) => atomicWrite(join(dir, "rollback.json"), Buffer.from(JSON.stringify(sealed(tx), null, 2)));

/** Returns { tx } or { errors }. Every field is validated; a failure of any kind means the transaction is not trusted. */
function readTx(dir) {
  let raw; try { raw = readFileSync(join(dir, "rollback.json"), "utf8"); } catch { return { errors: ["rollback.json cannot be read"] }; }
  let tx; try { tx = JSON.parse(raw); } catch { return { errors: ["rollback.json is not valid JSON"] }; }
  if (!tx || typeof tx !== "object" || Array.isArray(tx)) return { errors: ["rollback.json has an unexpected shape"] };
  if (tx.format !== TX_FORMAT) return { errors: [tx.format === undefined ? "legacy transaction without hash records (written by an earlier version of this script): it cannot be verified, so it is not rolled back automatically. Restore by hand from the backup folder, comparing files first." : `unsupported transaction format ${JSON.stringify(tx.format)}`] };
  const errors = [];
  const { integrity, ...body } = tx;
  if (typeof integrity !== "string" || integrity !== sha(Buffer.from(canon(body)))) errors.push("integrity checksum does not match: the transaction file was modified or damaged");
  if (typeof tx.transactionId !== "string" || !UUID.test(tx.transactionId)) errors.push("invalid transaction id");
  if (tx.dir !== basename(dir)) errors.push("transaction folder name does not match the recorded one");
  if (tx.phase !== "07") errors.push("not a Phase 07 transaction");
  if (typeof tx.rootReal !== "string" || !tx.rootReal) errors.push("destination root is missing");
  if (!TX_STATUS.has(tx.status)) errors.push("invalid status");
  if (!tx.package || typeof tx.package !== "object" || !HEX64.test(String(tx.package.manifestSha256))) errors.push("package identity (manifest hash) is missing or invalid");
  if (!Array.isArray(tx.entries) || !Array.isArray(tx.createdDirs)) return { errors: [...errors, "entries / createdDirs are missing"] };
  const seenRel = new Set();
  tx.entries.forEach((e, i) => {
    const w = `entry ${i}`;
    if (!e || typeof e !== "object") { errors.push(`${w}: not an object`); return; }
    if (strictRel(e.rel) === null) { errors.push(`${w}: unsafe or malformed path ${JSON.stringify(e.rel)}`); return; }
    if (seenRel.has(e.rel.toLowerCase())) errors.push(`${w}: duplicate path ${e.rel}`); seenRel.add(e.rel.toLowerCase());
    if (e.kind !== "created" && e.kind !== "modified") errors.push(`${w} (${e.rel}): invalid kind`);
    if (e.existedBefore !== (e.kind === "modified")) errors.push(`${w} (${e.rel}): existedBefore does not match kind`);
    if (e.kind === "modified") {
      if (!HEX64.test(String(e.originalSha256))) errors.push(`${w} (${e.rel}): original hash missing`);
      if (e.backup !== (e.rel === "package.json" ? "package.json.original" : `files/${e.rel}`)) errors.push(`${w} (${e.rel}): unexpected backup location ${JSON.stringify(e.backup)}`);
    } else {
      if (e.rel === "package.json") errors.push(`${w}: package.json cannot be a created file`);
      if (e.originalSha256 !== null || e.backup !== null) errors.push(`${w} (${e.rel}): a created file has no original or backup`);
    }
    if (!HEX64.test(String(e.postSha256))) errors.push(`${w} (${e.rel}): post-apply hash missing`);
    if (e.state !== "pending" && e.state !== "written") errors.push(`${w} (${e.rel}): invalid state`);
    if ((tx.status === "applied" || tx.status === "rolled-back") && e.state !== "written") errors.push(`${w} (${e.rel}): a finished transaction cannot hold a pending file`);
  });
  tx.createdDirs.forEach((d, i) => { if (strictRel(d) === null) errors.push(`createdDirs ${i}: unsafe or malformed path ${JSON.stringify(d)}`); });
  return errors.length ? { errors } : { tx };
}

/** Finds the transaction folder. Only a direct child of <project>/.phase07-backup that is a real folder is accepted. */
function resolveTxDir(arg) {
  const bk = lstatSafe(BACKUP_ROOT);
  if (!bk) die(2, "Nothing to roll back (.phase07-backup not found).");
  if (bk.isSymbolicLink() || !bk.isDirectory()) die(1, ".phase07-backup is a symbolic link or not a folder (refused).");
  let dir;
  if (arg) dir = resolve(arg);
  else {
    const runs = readdirSync(BACKUP_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(BACKUP_ROOT, d.name, "rollback.json"))).map((d) => d.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!runs.length) die(2, "Nothing to roll back.");
    dir = join(BACKUP_ROOT, runs[runs.length - 1]);
  }
  const st = lstatSafe(dir);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) die(2, `${dir} is not a transaction folder (missing, a link, or not a folder).`);
  if (!existsSync(join(dir, "rollback.json"))) die(2, `No rollback.json in ${dir}.`);
  if (!sameName(dirname(realpathSync(dir)), realpathSync(BACKUP_ROOT))) die(2, `${dir} is not a transaction folder inside ${BACKUP_ROOT}.`);
  return dir;
}

// ---------------------------------------------------------------- rollback
/** Phase 1 reads and checks EVERYTHING (writes nothing) and returns every conflict. Phase 2 runs only when there is none. */
function preflight(dir, tx) {
  const conflicts = [], actions = [];
  const rootNow = realpathSync(root);
  if (!sameName(rootNow, tx.rootReal)) { conflicts.push(`destination root mismatch: the transaction was created for ${tx.rootReal}, but --root resolves to ${rootNow}`); return { conflicts, actions }; }
  const strict = tx.status === "applied"; // a finished apply: every file must still be exactly as the apply left it. (applying / rolling-back = interrupted: a file may legitimately still be in its original state)
  for (const e of tx.entries) {
    const label = e.rel === "package.json" ? "package.json (high-risk file)" : e.rel;
    const dst = abs(root, e.rel);
    if (hasSymlink(root, e.rel) || !resolvesInside(rootNow, dst)) { conflicts.push(`${label}: a symbolic link, or a path leading outside the project, is on this path (refused).`); continue; }
    const cur = probe(dst);
    if (cur.state === "other") { conflicts.push(`${label}: is no longer a regular file (kept as it is).`); continue; }
    let backupBuf = null, backupOk = true;
    if (e.kind === "modified") {
      if (hasSymlink(dir, e.backup)) { conflicts.push(`${label}: the backup path contains a symbolic link (refused).`); backupOk = false; }
      else {
        const b = probe(abs(dir, e.backup));
        if (b.state === "absent") { conflicts.push(`${label}: the original backup is missing (${e.backup}).`); backupOk = false; }
        else if (b.state === "other") { conflicts.push(`${label}: the original backup is not a regular file (${e.backup}).`); backupOk = false; }
        else if (b.hash !== e.originalSha256) { conflicts.push(`${label}: the original backup is corrupted (its SHA-256 differs from the recorded original).`); backupOk = false; }
        else backupBuf = b.buf;
      }
    }
    const curHash = cur.state === "file" ? cur.hash : null;
    if (curHash === e.postSha256) { if (backupOk) actions.push({ e, dst, op: e.kind === "modified" ? "restore" : "remove", buf: backupBuf }); }
    else if (!strict && (e.kind === "modified" ? curHash === e.originalSha256 : cur.state === "absent")) { if (backupOk) actions.push({ e, dst, op: "done" }); }
    else conflicts.push(cur.state === "absent" ? `${label}: missing, it was deleted after the apply (nothing was changed).` : `${label}: changed after the apply (your current file is kept exactly as it is).`);
  }
  return { conflicts, actions };
}

function rollbackTx(dir, { quiet = false, check = false } = {}) {
  const log = quiet ? () => {} : console.log, err = quiet ? () => {} : console.error;
  const r = readTx(dir);
  if (r.errors) { err(`Rollback REJECTED: the transaction metadata is not valid. Nothing was changed.\n${r.errors.map((x) => "  - " + x).join("\n")}`); return false; }
  const tx = r.tx;
  if (tx.status === "rolled-back") { log(`Transaction ${tx.transactionId} was already rolled back${tx.rolledBackAt ? ` at ${tx.rolledBackAt}` : ""}. Nothing to do; no file was touched.`); return true; }
  const { conflicts, actions } = preflight(dir, tx);
  if (conflicts.length) {
    err(`Rollback REFUSED: ${conflicts.length} conflict(s). NO file was changed (all-or-nothing).`);
    conflicts.forEach((c) => err("  - " + c));
    err("See docs/phase-07-integration.md, section \"If a rollback is refused\".");
    return false;
  }
  const todo = actions.filter((a) => a.op !== "done");
  if (check) { log(`Rollback check passed: ${todo.filter((a) => a.op === "restore").length} file(s) would be restored, ${todo.filter((a) => a.op === "remove").length} created file(s) would be removed. Nothing was changed.`); return true; }
  let restored = 0, removed = 0, dirs = 0, ops = 0;
  try {
    tx.status = "rolling-back"; saveTx(dir, tx);
    for (const a of [...actions].reverse()) {
      if (a.op === "done") continue;
      if (rbFailAfter >= 0 && ops >= rbFailAfter) throw new Error("simulated failure");
      const now = probe(a.dst); // re-check right before touching the file
      if (now.state !== "file" || now.hash !== a.e.postSha256) throw new Error(`${a.e.rel} changed while the rollback was running (left as it is)`);
      if (a.op === "restore") {
        atomicWrite(a.dst, a.buf, statSync(a.dst).mode & 0o777);
        const v = probe(a.dst); if (v.state !== "file" || v.hash !== a.e.originalSha256) throw new Error(`verification failed for ${a.e.rel}`);
        restored++;
      } else {
        rmSync(a.dst);
        if (lstatSafe(a.dst)) throw new Error(`verification failed for ${a.e.rel}`);
        removed++;
      }
      ops++;
    }
    for (const d of [...tx.createdDirs].reverse()) { // folders the apply created: removed only when empty, never followed through a link
      const p = abs(root, d), st = lstatSafe(p);
      if (st && st.isDirectory() && !st.isSymbolicLink() && !hasSymlink(root, d) && resolvesInside(rootReal, p)) { try { rmdirSync(p); dirs++; } catch { /* not empty: left alone */ } }
    }
    tx.status = "rolled-back"; tx.rolledBackAt = new Date().toISOString(); saveTx(dir, tx);
  } catch (e) {
    err(`Rollback INTERRUPTED (${e instanceof Error ? e.message : "error"}): ${ops} of ${todo.length} file operation(s) were completed, the rest were not touched.`);
    err("The transaction stays open (status rolling-back) and its backups are intact. Fix the cause and run the same --rollback command again: it resumes safely and never overwrites a file you changed.");
    return false;
  }
  log(`Rollback: ${restored} file(s) restored, ${removed} created file(s) removed${dirs ? `, ${dirs} empty folder(s) removed` : ""}. Every restored file was verified against its recorded SHA-256.`);
  return true;
}
if (ROLLBACK) process.exit(rollbackTx(resolveTxDir(opt("--rollback")), { check: CHECK }) ? 0 : 1);

// A missing package.json is checked here (not earlier): a rollback must still be able to report it as a conflict instead of stopping.
if (!existsSync(join(root, "package.json"))) die(2, `No package.json in ${root}. Pass --root <your project folder>.`);

// ---------------------------------------------------------------- phase A: read-only inspection
const mfPath = join(patchDir, "phase07-manifest.json");
if (!existsSync(mfPath)) die(2, `phase07-manifest.json not found in ${patchDir}. Run the script from the unpacked Phase 07 package (--patch <folder>).`);
if (["package.json", "node_modules", ".git", ".next"].some((n) => existsSync(join(patchDir, n)))) die(2, `${patchDir} looks like a project, not the unpacked Phase 07 package. Unzip the package into a SEPARATE empty folder.`);
const mfBytes = readFileSync(mfPath);
let manifest;
try { manifest = JSON.parse(mfBytes.toString("utf8")); } catch { die(2, "phase07-manifest.json is not valid JSON."); }
if (!manifest || manifest.phase !== "07" || !Array.isArray(manifest.files)) die(2, "phase07-manifest.json has an unexpected shape.");

const conflicts = [], warnings = [], plan = [];
const seen = new Set();
const bk0 = lstatSafe(BACKUP_ROOT);
if (bk0 && (bk0.isSymbolicLink() || !bk0.isDirectory())) conflicts.push(".phase07-backup: is a symbolic link or not a folder (refused).");
else if (bk0) { // an unfinished earlier transaction must be finished or undone first
  for (const d of readdirSync(BACKUP_ROOT, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    try { const t = JSON.parse(readFileSync(join(BACKUP_ROOT, d.name, "rollback.json"), "utf8")); if (t && t.format === TX_FORMAT && (t.status === "applying" || t.status === "rolling-back")) conflicts.push(`.phase07-backup/${d.name}: an earlier transaction is unfinished (${t.status}). Run --rollback first.`); } catch { /* no transaction in this folder */ }
  }
}
for (const f of manifest.files) {
  const rel = safeRel(f.path);
  if (!rel) { conflicts.push(`Unsafe or forbidden path in the package: ${JSON.stringify(f.path)}`); continue; }
  if (seen.has(rel)) { conflicts.push(`Duplicate entry: ${rel}`); continue; }
  seen.add(rel);
  if (rel === "package.json") { conflicts.push("package.json must not be shipped as a file (only its scripts are edited)."); continue; }
  const src = abs(patchDir, rel);
  if (hasSymlink(patchDir, rel) || hasSymlink(root, rel)) { conflicts.push(`${rel}: a symbolic link is on this path (refused).`); continue; }
  if (!resolvesInside(rootReal, abs(root, rel))) { conflicts.push(`${rel}: the path leads outside the project (refused).`); continue; }
  if (!existsSync(src)) { conflicts.push(`Package file missing: ${rel}`); continue; }
  const data = readFileSync(src);
  if (hashOf(rel, data) !== f.sha256) { conflicts.push(`Package file is damaged (hash mismatch): ${rel}`); continue; }
  const dst = abs(root, rel);
  if (!existsSync(dst)) {
    if (f.status === "modified") conflicts.push(`${rel}: expected an existing Phase 06 file, but it is missing. Is --root the right project?`);
    else plan.push({ rel, action: "create", data });
    continue;
  }
  const cur = readFileSync(dst);
  const ch = hashOf(rel, cur);
  if (ch === f.sha256) plan.push({ rel, action: "skip" });
  else if (f.status === "modified" && f.baseSha256 && ch === f.baseSha256) plan.push({ rel, action: "replace", data, ch, crlf: isText(rel) && cur.includes("\r\n") });
  else conflicts.push(f.status === "modified" ? `${rel}: changed in your project since Phase 06 (kept untouched). Merge it by hand: see docs/phase-07-integration.md.` : `${rel}: already exists with different content (kept untouched).`);
}

// package.json scripts
const pkgPath = join(root, "package.json");
const pkgBuf = readFileSync(pkgPath);
const pkgRaw = pkgBuf.toString("utf8");
let pkg; try { pkg = JSON.parse(pkgRaw); } catch { die(2, "package.json in the project is not valid JSON."); }
const scriptEdits = [];
for (const [k, v] of Object.entries(manifest.packageScripts ?? {})) {
  const cur = pkg.scripts?.[k];
  if (cur === v.new || (k === "test" && typeof cur === "string" && cur.includes("tests/support/"))) continue;
  if (cur === undefined || cur === v.old) scriptEdits.push({ key: k, from: cur ?? null, to: v.new });
  else conflicts.push(`package.json: script "${k}" was customised (kept). Set it by hand to: ${v.new}`);
}
const PREREQ = ["src/lib/auth/session.ts", "src/proxy.ts", "supabase/migrations/20261117120000_phase05_network_account_management.sql", "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql",
  "supabase/migrations/20261124120100_phase06_canonical_identifier.sql", "supabase/migrations/20261124120200_phase06_storage.sql", "src/lib/admin/core/actions.ts", "src/lib/admin/core/sections.ts", "src/app/admin/layout.tsx", "src/app/admin/evidence/route.ts", "src/lib/phase06/server.ts"];
for (const rel of PREREQ) if (!existsSync(abs(root, rel))) conflicts.push(`Prerequisite missing: ${rel} (Phase 06 must be installed first).`);
// A later migration than Phase 07 must not already exist before the Phase 07 files (ordering): warn only.
const migDir = abs(root, "supabase/migrations");
if (existsSync(migDir)) { const later = readdirSync(migDir).filter((f) => /^\d{14}_/.test(f) && f.slice(0, 14) > "20261201120000" && !f.includes("phase07")); if (later.length) warnings.push(`Migrations newer than the Phase 07 ones already exist: ${later.join(", ")}. Check the order before applying the database files.`); }
const n = (a) => plan.filter((p) => p.action === a).length;
console.log(`AL Task Phase 07 integration — ${APPLY ? "APPLY" : "DRY RUN (nothing is written)"}`);
console.log(`  package: ${patchDir}\n  project: ${root}`);
console.log(`  create ${n("create")} · replace ${n("replace")} · identical ${n("skip")} · package.json scripts ${scriptEdits.length} · conflicts ${conflicts.length}`);
for (const p of plan.filter((x) => x.action !== "skip")) console.log(`    ${p.action === "create" ? "+" : "~"} ${p.rel}`);
for (const e of scriptEdits) console.log(`    ~ package.json scripts.${e.key}`);
if (warnings.length) { console.log("WARNINGS"); warnings.forEach((w) => console.log("  - " + w)); }
if (conflicts.length) { console.log("CONFLICTS (nothing was written)"); conflicts.forEach((c) => console.log("  - " + c)); }
console.log("This script never executes SQL, never reads .env files, never runs git and never deploys. Database files are only copied: review them, test them on a scratch database first, and apply them yourself.");

if (conflicts.length) process.exit(1);
if (!APPLY) { console.log("\nDry run finished. Re-run with --apply to write the files."); process.exit(0); }
if (!plan.some((p) => p.action !== "skip") && !scriptEdits.length) { console.log("\nNothing to change: everything is already identical. No transaction or backup was created."); process.exit(0); }

// ---------------------------------------------------------------- phase B: apply (transaction recorded BEFORE each write; automatic rollback on any failure)
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
let bdir = join(BACKUP_ROOT, stamp);
for (let i = 2; existsSync(bdir); i++) bdir = join(BACKUP_ROOT, `${stamp}-${i}`); // an existing backup is never reused or overwritten
const tx = { format: TX_FORMAT, transactionId: randomUUID(), dir: basename(bdir), phase: "07", package: { base: manifest.base ?? null, manifestSha256: sha(mfBytes) }, rootReal, createdAt: new Date().toISOString(), status: "applying", entries: [], createdDirs: [] };
const writeText = (rel, data, crlf) => (isText(rel) ? Buffer.from(crlf ? lf(data.toString("utf8")).replace(/\n/g, "\r\n") : data.toString("utf8")) : data);
const missingDirs = (rel) => { const out = []; let cur = root, acc = ""; for (const s of rel.split("/").slice(0, -1)) { cur = join(cur, s); acc = acc ? `${acc}/${s}` : s; if (!lstatSafe(cur)) out.push(acc); } return out; };
const backupOf = (dstRel, backupRel, buf) => { const b = abs(bdir, backupRel); mkdirSync(dirname(b), { recursive: true }); writeFileSync(b, buf, { flag: "wx" }); if (sha(readFileSync(b)) !== sha(buf)) throw new Error(`backup of ${dstRel} could not be verified`); };
try {
  mkdirSync(bdir, { recursive: true });
  saveTx(bdir, tx);
  let done = 0;
  const tick = () => { if (failAfter >= 0 && ++done > failAfter) throw new Error("simulated failure"); };
  for (const p of plan) {
    if (p.action === "skip") continue;
    const dst = abs(root, p.rel);
    let entry;
    if (p.action === "replace") {
      const nowBuf = readFileSync(dst); // re-check right before replacing: the file must still be the Phase 06 original
      if (hashOf(p.rel, nowBuf) !== p.ch) throw new Error(`${p.rel} changed while the apply was running`);
      backupOf(p.rel, `files/${p.rel}`, nowBuf);
      const out = writeText(p.rel, p.data, p.crlf);
      entry = { rel: p.rel, kind: "modified", existedBefore: true, originalSha256: sha(nowBuf), backup: `files/${p.rel}`, postSha256: sha(out), state: "pending" };
      tx.entries.push(entry); saveTx(bdir, tx); // recorded BEFORE the file is touched
      atomicWrite(dst, out, statSync(dst).mode & 0o777);
    } else {
      if (lstatSafe(dst)) throw new Error(`${p.rel} appeared while the apply was running`);
      const out = writeText(p.rel, p.data, pkgRaw.includes("\r\n") && isText(p.rel));
      for (const d of missingDirs(p.rel)) if (!tx.createdDirs.includes(d)) tx.createdDirs.push(d);
      entry = { rel: p.rel, kind: "created", existedBefore: false, originalSha256: null, backup: null, postSha256: sha(out), state: "pending" };
      tx.entries.push(entry); saveTx(bdir, tx);
      mkdirSync(dirname(dst), { recursive: true });
      atomicWrite(dst, out);
    }
    entry.state = "written"; saveTx(bdir, tx);
    tick();
  }
  if (scriptEdits.length) {
    const nowPkg = readFileSync(pkgPath);
    if (!nowPkg.equals(pkgBuf)) throw new Error("package.json changed while the apply was running");
    backupOf("package.json", "package.json.original", nowPkg);
    const next = structuredClone(pkg); next.scripts = next.scripts ?? {};
    for (const e of scriptEdits) next.scripts[e.key] = e.to;
    const eol = pkgRaw.includes("\r\n") ? "\r\n" : "\n";
    const out = Buffer.from(JSON.stringify(next, null, 2).replace(/\n/g, eol) + (pkgRaw.endsWith("\n") ? eol : ""));
    const entry = { rel: "package.json", kind: "modified", existedBefore: true, originalSha256: sha(nowPkg), backup: "package.json.original", postSha256: sha(out), state: "pending" };
    tx.entries.push(entry); saveTx(bdir, tx);
    atomicWrite(pkgPath, out, statSync(pkgPath).mode & 0o777);
    entry.state = "written"; saveTx(bdir, tx);
  }
  tx.status = "applied"; saveTx(bdir, tx);
} catch (e) {
  console.error(`\nFAILED while writing (${e instanceof Error ? e.message : "error"}). Rolling back…`);
  if (existsSync(join(bdir, "rollback.json"))) { if (!rollbackTx(bdir)) console.error(`The automatic rollback could not finish. Nothing you changed was overwritten. Run --rollback (see docs/phase-07-integration.md). Transaction folder: ${bdir}`); }
  else console.error("No file had been written yet.");
  process.exit(1);
}
console.log(`\nApplied. Backup + rollback data: ${bdir}\nUndo with: node ${join(patchDir, "scripts", "phase07-integrate.mjs")} --root "${root}" --rollback`);
console.log("Next: follow docs/phase-07-integration.md (test on a scratch database first). Database files were NOT applied.");
