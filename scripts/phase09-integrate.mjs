#!/usr/bin/env node
// AL Task Phase 09 — safe integration helper.
//
//   node <patch>/scripts/phase09-integrate.mjs --root <project>             dry run (default): read-only report, nothing is written
//   node <patch>/scripts/phase09-integrate.mjs --root <project> --apply     apply, only when nothing blocks
//   node <patch>/scripts/phase09-integrate.mjs --root <project> --rollback  undo the last applied run (or --rollback <backup folder>)
//
// The patch folder holds phase09-manifest.json: every file with its SHA-256 and whether it is NEW or MODIFIED (with the SHA-256 of
// the Phase 08 original it was based on). Per file:
//   new, absent            -> create
//   same content (any CRLF/LF)  -> skip
//   modified, equals the Phase 08 original -> replace (the original is backed up first)
//   anything else (owner-modified file, or a new file that already exists with other content) -> CONFLICT, nothing is written
// package.json: only the "scripts" keys named in the manifest are set, and only when they still hold the Phase 08 value.
// Never: reads or writes .env*, executes SQL, runs git, installs packages, deploys, or touches Production.
// Exit codes: 0 ok, 1 conflicts / failure (rolled back), 2 bad arguments or invalid patch.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null; };
const has = (n) => argv.includes(n);
const here = dirname(fileURLToPath(import.meta.url));
const patchDir = resolve(opt("--patch") ?? join(here, ".."));
const root = resolve(opt("--root") ?? process.cwd());
const APPLY = has("--apply"), ROLLBACK = has("--rollback");
const failAfter = Number(opt("--simulate-failure-after") ?? "-1"); // test hook only

const die = (code, msg) => { console.error(msg); process.exit(code); };
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const lf = (s) => s.replace(/\r\n/g, "\n");
const TEXT = /\.(ts|tsx|mjs|js|json|md|css|txt|sql|toml|example)$/i;
const isText = (rel) => TEXT.test(rel);
const hashOf = (rel, buf) => sha(isText(rel) ? Buffer.from(lf(buf.toString("utf8"))) : buf);

/** Path safety: POSIX relative paths only; Windows separators are normalised first. Never an .env file. */
function safeRel(p) {
  if (typeof p !== "string") return null;
  const n = p.replace(/\\/g, "/");
  if (!n || n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.split("/").some((s) => s === ".." || s === "." || s === "")) return null;
  if (n.split("/").some((s) => /^\.env/i.test(s)) || /(^|\/)(node_modules|\.git|\.next)(\/|$)/.test(n)) return null;
  if (/[\u0000-\u001f]/.test(n)) return null;
  return n;
}
const abs = (base, rel) => join(base, ...rel.split("/"));
/** True when the file, or any folder on the way from base to it, is a symbolic link (never followed: it could point outside the project). */
function hasSymlink(base, rel) {
  let cur = base;
  for (const seg of rel.split("/")) { cur = join(cur, seg); try { if (lstatSync(cur).isSymbolicLink()) return true; } catch { return false; } }
  return false;
}

if (!existsSync(join(root, "package.json"))) die(2, `No package.json in ${root}. Pass --root <your project folder>.`);

// ---------------------------------------------------------------- transaction record + rollback
// Every --apply writes ONE transaction record (rollback.json, version 2) into its own backup folder BEFORE it touches a project file:
// for each affected file: path, whether it existed, its original SHA-256, the backup copy, and the SHA-256 it will have after the apply.
// Rollback is all-or-nothing: it first checks EVERY file (current hash == recorded post-apply hash, backup present and hash == original,
// safe paths, no symlinks, same project root, intact record) and only when nothing is wrong does it change anything. Hashes are raw byte
// hashes (a line-ending change by the owner counts as a change). There is deliberately no --force.
const rawSha = (buf) => sha(buf);
const BACKUP_ROOT = join(root, ".phase09-backup");
const canon = (o) => JSON.stringify(o, Object.keys(o).sort());
const HEX64 = /^[0-9a-f]{64}$/;
const sameRoot = (x, y) => (process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y);
/** True when `target` (an existing path) really lives inside `base` after resolving every link. */
function insideReal(base, target) {
  try { const r = relative(realpathSync(base), realpathSync(target)); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); } catch { return false; }
}
/** The nearest existing ancestor of project/rel must resolve inside the project (a symlinked folder could redirect a write outside). */
function parentContained(base, rel) {
  let cur = dirname(abs(base, rel));
  while (!existsSync(cur)) { const up = dirname(cur); if (up === cur) return false; cur = up; }
  return insideReal(base, cur);
}
const recordHash = (rec) => sha(Buffer.from(JSON.stringify({ ...rec, integrity: undefined, state: undefined })));
function saveRecord(dir, rec) { rec.integrity = recordHash(rec); writeFileSync(join(dir, "rollback.json"), JSON.stringify(rec, null, 2)); }

/** The backup folder must be a REAL folder of this project. lstat never follows links, so a broken or outside-pointing link is seen. Returns a problem text or null. */
function backupRootProblem() {
  let st;
  try { st = lstatSync(BACKUP_ROOT); } catch (e) { return e && e.code === "ENOENT" ? null : "the .phase09-backup path cannot be inspected safely (refused)."; }
  if (st.isSymbolicLink()) return ".phase09-backup is a symbolic link (refused: it could point outside the project).";
  if (!st.isDirectory()) return ".phase09-backup exists but is not a folder (refused).";
  let want, got; try { want = join(realpathSync(root), ".phase09-backup"); got = realpathSync(BACKUP_ROOT); } catch { return ".phase09-backup cannot be resolved (refused)."; }
  return sameRoot(want, got) ? null : ".phase09-backup resolves outside the project folder (refused).";
}
/** A transaction folder must be a real folder directly inside the real backup folder, and its rollback.json must be a real file. */
function transactionDirProblem(dir) {
  let st;
  try { st = lstatSync(dir); } catch { return `${dir} cannot be inspected (missing?).`; }
  if (st.isSymbolicLink()) return "The transaction folder is a symbolic link (refused).";
  if (!st.isDirectory()) return "The transaction path is not a folder (refused).";
  try { if (!sameRoot(dirname(realpathSync(dir)), realpathSync(BACKUP_ROOT)) || !insideReal(root, dir)) return `${dir} is not a backup folder of this project (${BACKUP_ROOT}).`; } catch { return "The transaction folder cannot be resolved (refused)."; }
  try { const j = lstatSync(join(dir, "rollback.json")); if (j.isSymbolicLink() || !j.isFile()) return "rollback.json is a symbolic link or not a regular file (refused)."; } catch { /* a missing record is reported by loadRecord */ }
  return null;
}

/** Loads + validates a record. Returns { rec } or { problems }. Never modifies anything. */
function loadRecord(dir) {
  const problems = [];
  const unsafe = backupRootProblem() || transactionDirProblem(dir);
  if (unsafe) return { problems: [unsafe] };
  if (!existsSync(BACKUP_ROOT) || !insideReal(BACKUP_ROOT, dir) || dirname(realpathSync(dir)) !== realpathSync(BACKUP_ROOT)) return { problems: [`${dir} is not a backup folder of this project (${BACKUP_ROOT}).`] };
  if (hasSymlink(root, relative(root, join(dir, "rollback.json")).split(sep).join("/"))) return { problems: ["The transaction record path contains a symbolic link (refused)."] };
  const jf = join(dir, "rollback.json");
  if (!existsSync(jf)) return { problems: [`No rollback.json in ${dir}.`] };
  let rec; try { rec = JSON.parse(readFileSync(jf, "utf8")); } catch { return { problems: ["rollback.json is not valid JSON (damaged or edited)."] }; }
  if (!rec || rec.version !== 2 || !Array.isArray(rec.files) || typeof rec.root !== "string" || !["in_progress", "applied", "rolled_back"].includes(rec.state)) return { problems: ["rollback.json has an unexpected shape (a record from an older script version cannot be used safely)."] };
  if (rec.integrity !== recordHash(rec)) problems.push("rollback.json was altered after the apply (integrity check failed).");
  let here; try { here = realpathSync(root); } catch { here = root; }
  if (!sameRoot(rec.root, here)) problems.push(`The apply was made on another project folder (${rec.root}); this one is ${here}. Rollback refused.`);
  const seen = new Set();
  for (const f of rec.files) {
    const rel = safeRel(f?.rel);
    if (!rel || rel !== f.rel) { problems.push(`Invalid path in the record: ${JSON.stringify(f?.rel)}`); continue; }
    if (seen.has(rel)) { problems.push(`Duplicate path in the record: ${rel}`); continue; }
    seen.add(rel);
    if (typeof f.existed !== "boolean" || !HEX64.test(f.postSha ?? "") || (f.existed && (!HEX64.test(f.originalSha ?? "") || f.backup !== "files/" + rel)) || (!f.existed && (f.originalSha || f.backup))) problems.push(`Malformed entry for ${rel}.`);
  }
  return problems.length ? { problems } : { rec };
}

/** Checks everything; returns the list of conflicts (empty = safe). Reads only. */
function preflight(dir, rec) {
  const conflicts = [];
  const progressive = rec.state === "in_progress"; // an interrupted apply: a file may still be untouched
  for (const f of rec.files) {
    const rel = f.rel, t = abs(root, rel);
    if (hasSymlink(root, rel)) { conflicts.push(`${rel}: a symbolic link is on this path (refused).`); continue; }
    if (!parentContained(root, rel)) { conflicts.push(`${rel}: resolves outside the project (refused).`); continue; }
    let cur = null; if (existsSync(t)) { try { cur = rawSha(readFileSync(t)); } catch { conflicts.push(`${rel}: cannot be read.`); continue; } }
    if (f.existed) {
      const b = abs(dir, f.backup);
      if (hasSymlink(dir, f.backup)) { conflicts.push(`${rel}: its backup path contains a symbolic link (refused).`); continue; }
      if (!existsSync(b)) conflicts.push(`${rel}: the backup copy is missing.`);
      else if (rawSha(readFileSync(b)) !== f.originalSha) conflicts.push(`${rel}: the backup copy is damaged (hash differs from the recorded original).`);
      if (cur === null) conflicts.push(`${rel}: the file was deleted after the apply (kept as is).`);
      else if (cur !== f.postSha && !(progressive && cur === f.originalSha)) conflicts.push(`${rel}: changed after the apply (kept untouched).`);
    } else if (cur === null) { if (!progressive) conflicts.push(`${rel}: created by the apply but missing now.`); }
    else if (cur !== f.postSha) conflicts.push(`${rel}: created by the apply but changed since (kept untouched).`);
  }
  return conflicts;
}

/** Applies a rollback that already passed preflight. Any failure restores what was changed and reports it. */
function executeRollback(dir, rec, log) {
  const undo = []; let restored = 0, removed = 0;
  const failAt = Number(opt("--simulate-rollback-failure-after") ?? "-1"); let n = 0;
  try {
    for (const f of rec.files) {
      const t = abs(root, f.rel); const now = existsSync(t) ? readFileSync(t) : null;
      if (f.existed) {
        if (now && rawSha(now) === f.originalSha) continue; // interrupted apply: never written
        undo.push({ t, now }); writeFileSync(t, readFileSync(abs(dir, f.backup))); restored++;
        if (rawSha(readFileSync(t)) !== f.originalSha) throw new Error(`verification failed for ${f.rel}`);
      } else if (now) { undo.push({ t, now }); rmSync(t); removed++; if (existsSync(t)) throw new Error(`could not remove ${f.rel}`); }
      if (failAt >= 0 && ++n > failAt) throw new Error("simulated rollback failure");
    }
  } catch (e) {
    for (const u of undo.reverse()) { try { if (u.now) { mkdirSync(dirname(u.t), { recursive: true }); writeFileSync(u.t, u.now); } else if (existsSync(u.t)) rmSync(u.t); } catch { /* reported below */ } }
    console.error(`Rollback failed (${e instanceof Error ? e.message : "error"}). Files already changed were put back as they were before this rollback attempt; the transaction stays open.`);
    return false;
  }
  rec.state = "rolled_back"; saveRecord(dir, rec);
  log(`Rollback: ${restored} file(s) restored, ${removed} created file(s) removed. All hashes verified.`);
  return true;
}
function rollback(dir, quiet = false) {
  const log = quiet ? () => {} : console.log;
  const r = loadRecord(dir);
  if (r.problems) { console.error("ROLLBACK REFUSED (nothing was changed):"); r.problems.forEach((p) => console.error("  - " + p)); return false; }
  if (r.rec.state === "rolled_back") { log("This transaction was already rolled back. Nothing to do."); return true; }
  const conflicts = preflight(dir, r.rec);
  if (conflicts.length) {
    console.error("ROLLBACK REFUSED: nothing was changed. These files are not in the state the apply left them:");
    conflicts.forEach((c) => console.error("  - " + c));
    console.error(`Inspect them, decide by hand what to keep (the original copies are in ${join(dir, "files")}), then run --rollback again. There is no --force.`);
    return false;
  }
  return executeRollback(dir, r.rec, log);
}
if (ROLLBACK) {
  let dir = opt("--rollback");
  if (!dir) {
    const unsafe = backupRootProblem();
    if (unsafe) { console.error("ROLLBACK REFUSED (nothing was changed):\n  - " + unsafe); process.exit(1); }
    if (!existsSync(BACKUP_ROOT)) die(2, "Nothing to roll back (.phase09-backup not found).");
    const runs = readdirSync(BACKUP_ROOT).filter((n) => existsSync(join(BACKUP_ROOT, n, "rollback.json"))).sort();
    if (!runs.length) die(2, "Nothing to roll back.");
    dir = join(BACKUP_ROOT, runs[runs.length - 1]);
  }
  process.exit(rollback(resolve(dir)) ? 0 : 1);
}

// ---------------------------------------------------------------- phase A: read-only inspection
const mfPath = join(patchDir, "phase09-manifest.json");
if (!existsSync(mfPath)) die(2, `phase09-manifest.json not found in ${patchDir}. Run the script from the unpacked Phase 09 package (--patch <folder>).`);
if (["package.json", "node_modules", ".git", ".next"].some((n) => existsSync(join(patchDir, n)))) die(2, `${patchDir} looks like a project, not the unpacked Phase 09 package. Unzip the package into a SEPARATE empty folder.`);
let manifest;
try { manifest = JSON.parse(readFileSync(mfPath, "utf8")); } catch { die(2, "phase09-manifest.json is not valid JSON."); }
if (!manifest || manifest.phase !== "09" || !Array.isArray(manifest.files)) die(2, "phase09-manifest.json has an unexpected shape.");

const conflicts = [], warnings = [], plan = [];
const seen = new Set();
for (const f of manifest.files) {
  const rel = safeRel(f.path);
  if (!rel) { conflicts.push(`Unsafe or forbidden path in the package: ${JSON.stringify(f.path)}`); continue; }
  if (seen.has(rel)) { conflicts.push(`Duplicate entry: ${rel}`); continue; }
  seen.add(rel);
  const src = abs(patchDir, rel);
  if (hasSymlink(patchDir, rel) || hasSymlink(root, rel)) { conflicts.push(`${rel}: a symbolic link is on this path (refused).`); continue; }
  if (!parentContained(root, rel)) { conflicts.push(`${rel}: its folder resolves outside the project (refused).`); continue; }
  if (!existsSync(src)) { conflicts.push(`Package file missing: ${rel}`); continue; }
  const data = readFileSync(src);
  if (hashOf(rel, data) !== f.sha256) { conflicts.push(`Package file is damaged (hash mismatch): ${rel}`); continue; }
  const dst = abs(root, rel);
  if (!existsSync(dst)) {
    if (f.status === "modified") conflicts.push(`${rel}: expected an existing Phase 08 file, but it is missing. Is --root the right project?`);
    else plan.push({ rel, action: "create", data });
    continue;
  }
  const cur = readFileSync(dst);
  const ch = hashOf(rel, cur);
  if (ch === f.sha256) plan.push({ rel, action: "skip" });
  else if (f.status === "modified" && f.baseSha256 && ch === f.baseSha256) plan.push({ rel, action: "replace", data, crlf: isText(rel) && cur.includes("\r\n") });
  else conflicts.push(f.status === "modified" ? `${rel}: changed in your project since Phase 08 (kept untouched). Merge it by hand: see docs/phase-09-integration.md.` : `${rel}: already exists with different content (kept untouched).`);
}

// package.json scripts
const pkgPath = join(root, "package.json");
const pkgRaw = readFileSync(pkgPath, "utf8");
let pkg; try { pkg = JSON.parse(pkgRaw); } catch { die(2, "package.json in the project is not valid JSON."); }
const scriptEdits = [];
for (const [k, v] of Object.entries(manifest.packageScripts ?? {})) {
  const cur = pkg.scripts?.[k];
  if (cur === v.new || (k === "test" && typeof cur === "string" && cur.includes("tests/content/"))) continue;
  if (cur === undefined || cur === v.old) scriptEdits.push({ key: k, from: cur ?? null, to: v.new });
  else conflicts.push(`package.json: script "${k}" was customised (kept). Set it by hand to: ${v.new}`);
}
const PREREQ = ["src/lib/auth/session.ts", "src/proxy.ts", "supabase/migrations/20261117120000_phase05_network_account_management.sql", "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql",
  "supabase/migrations/20261124120100_phase06_canonical_identifier.sql", "supabase/migrations/20261124120200_phase06_storage.sql", "supabase/migrations/20261201120100_phase07_support_helpdesk.sql", "src/lib/support/server.ts", "src/lib/common/core/flow.ts", "src/components/phase06/ui.tsx", "src/components/dashboard/DashboardShell.tsx", "src/components/dashboard/ModeShell.tsx", "src/lib/admin/core/actions.ts", "src/lib/admin/core/sections.ts", "src/app/admin/layout.tsx", "src/app/admin/evidence/route.ts", "src/lib/phase06/server.ts",
  "supabase/migrations/20261208120100_phase08_notifications_announcements.sql", "src/lib/notifications/core/model.ts", "src/lib/notifications/core/flows.ts", "src/components/notifications/pages.tsx", "src/app/api/cron/announcements/route.ts", "scripts/phase08-integrate.mjs"];
{ const bp = backupRootProblem(); if (bp) conflicts.push("Backup folder: " + bp + " Nothing was written."); }
for (const rel of PREREQ) if (!existsSync(abs(root, rel))) conflicts.push(`Prerequisite missing: ${rel} (Phase 08 must be installed first).`);
// A later migration than Phase 09 must not already exist before the Phase 09 files (ordering): warn only.
const migDir = abs(root, "supabase/migrations");
if (existsSync(migDir)) { const later = readdirSync(migDir).filter((f) => /^\d{14}_/.test(f) && f.slice(0, 14) > "20261215120000" && !f.includes("phase09")); if (later.length) warnings.push(`Migrations newer than the Phase 09 ones already exist: ${later.join(", ")}. Check the order before applying the database files.`); }
const n = (a) => plan.filter((p) => p.action === a).length;
console.log(`AL Task Phase 09 integration — ${APPLY ? "APPLY" : "DRY RUN (nothing is written)"}`);
console.log(`  package: ${patchDir}\n  project: ${root}`);
console.log(`  create ${n("create")} · replace ${n("replace")} · identical ${n("skip")} · package.json scripts ${scriptEdits.length} · conflicts ${conflicts.length}`);
for (const p of plan.filter((x) => x.action !== "skip")) console.log(`    ${p.action === "create" ? "+" : "~"} ${p.rel}`);
for (const e of scriptEdits) console.log(`    ~ package.json scripts.${e.key}`);
if (warnings.length) { console.log("WARNINGS"); warnings.forEach((w) => console.log("  - " + w)); }
if (conflicts.length) { console.log("CONFLICTS (nothing was written)"); conflicts.forEach((c) => console.log("  - " + c)); }
console.log("This script never executes SQL, never reads .env files, never runs git and never deploys. Database files are only copied: review them, test them on a scratch database first, and apply them yourself.");

if (conflicts.length) process.exit(1);
if (!APPLY) { console.log("\nDry run finished. Re-run with --apply to write the files."); process.exit(0); }
if (!plan.some((p) => p.action !== "skip") && !scriptEdits.length) { console.log("\nNothing to apply: every Phase 09 file is already in place. No backup or transaction was created, so an earlier --rollback still refers to your real apply."); process.exit(0); }

// ---------------------------------------------------------------- phase B: apply (backups + transaction record first, rollback on any failure)
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const exists = (q) => { try { lstatSync(q); return true; } catch { return false; } }; // lstat: a broken link still counts as existing
const stop = (msg) => { console.error("APPLY REFUSED before any project file was written: " + msg); process.exit(1); };
let bp0 = backupRootProblem(); if (bp0) stop(bp0);
if (!exists(BACKUP_ROOT)) { try { mkdirSync(BACKUP_ROOT); } catch { stop("the .phase09-backup folder could not be created safely."); } }
bp0 = backupRootProblem(); if (bp0) stop(bp0);
let bdir = join(BACKUP_ROOT, stamp);
for (let i = 2; exists(bdir); i++) bdir = join(BACKUP_ROOT, `${stamp}-${i}`); // an existing backup is never reused or overwritten
try { mkdirSync(bdir); } catch { stop("the transaction folder could not be created safely."); }
{ const tp = backupRootProblem() || transactionDirProblem(bdir); if (tp) stop(tp); }
const writeText = (rel, data, crlf) => (isText(rel) ? Buffer.from(crlf ? lf(data.toString("utf8")).replace(/\n/g, "\r\n") : data.toString("utf8")) : data);
const jobs = []; // { rel, out, existed, original }
for (const p of plan) {
  if (p.action === "skip") continue;
  const dst = abs(root, p.rel);
  const out = writeText(p.rel, p.data, p.action === "replace" ? p.crlf : (pkgRaw.includes("\r\n") && isText(p.rel)));
  jobs.push({ rel: p.rel, out, existed: p.action === "replace", original: p.action === "replace" ? readFileSync(dst) : null });
}
if (scriptEdits.length) {
  const next = structuredClone(pkg); next.scripts = next.scripts ?? {};
  for (const e of scriptEdits) next.scripts[e.key] = e.to;
  const eol = pkgRaw.includes("\r\n") ? "\r\n" : "\n";
  jobs.push({ rel: "package.json", out: Buffer.from(JSON.stringify(next, null, 2).replace(/\n/g, eol) + (pkgRaw.endsWith("\n") ? eol : "")), existed: true, original: Buffer.from(pkgRaw) });
}
let manifestSha = ""; try { manifestSha = sha(readFileSync(mfPath)); } catch { /* validated above */ }
const record = { version: 2, transactionId: stamp + "-" + sha(Buffer.from(String(process.pid) + stamp + root)).slice(0, 8), root: realpathSync(root), package: { phase: manifest.phase, base: manifest.base ?? null, manifestSha256: manifestSha }, state: "in_progress",
  files: jobs.map((j) => ({ rel: j.rel, action: j.existed ? "modified" : "created", existed: j.existed, originalSha: j.existed ? rawSha(j.original) : null, backup: j.existed ? "files/" + j.rel : null, postSha: rawSha(j.out) })) };
try {
  for (const j of jobs) if (j.existed) { const b = abs(bdir, "files/" + j.rel); mkdirSync(dirname(b), { recursive: true }); writeFileSync(b, j.original); if (rawSha(readFileSync(b)) !== rawSha(j.original)) throw new Error(`backup verification failed for ${j.rel}`); }
  { const tp = backupRootProblem() || transactionDirProblem(bdir); if (tp) throw new Error(tp); } // re-check after the folders exist, before the record and project writes
  saveRecord(bdir, record); // written BEFORE any project file changes
  { const tp = backupRootProblem() || transactionDirProblem(bdir); if (tp) throw new Error(tp); }
  let done = 0;
  for (const j of jobs) {
    mkdirSync(dirname(abs(root, j.rel)), { recursive: true });
    writeFileSync(abs(root, j.rel), j.out);
    if (failAfter >= 0 && ++done > failAfter) throw new Error("simulated failure");
  }
  record.state = "applied"; saveRecord(bdir, record);
} catch (e) {
  console.error(`\nFAILED while writing (${e instanceof Error ? e.message : "error"}). Rolling back…`);
  let ok = false;
  try { ok = rollback(bdir, true); } catch (e2) { console.error("Rollback problem: " + (e2 instanceof Error ? e2.message : "error")); }
  if (!ok) console.error(`Automatic rollback could not finish. Nothing more was changed. Originals: ${join(bdir, "files")}`);
  process.exit(1);
}
console.log(`\nApplied. Transaction ${record.transactionId}. Backup + rollback data: ${bdir}\nUndo with: node ${join(patchDir, "scripts", "phase09-integrate.mjs")} --root "${root}" --rollback`);
console.log("Rollback is all-or-nothing and refuses if any file was changed after this apply. Next: follow docs/phase-09-integration.md (test on a scratch database first). Database files were NOT applied.");
