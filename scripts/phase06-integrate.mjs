#!/usr/bin/env node
// AL Task Phase 06 — safe integration helper.
//
//   node <patch>/scripts/phase06-integrate.mjs --root <project>             dry run (default): read-only report, nothing is written
//   node <patch>/scripts/phase06-integrate.mjs --root <project> --apply     apply, only when nothing blocks
//   node <patch>/scripts/phase06-integrate.mjs --root <project> --rollback  undo the last applied run (or --rollback <backup folder>)
//
// The patch folder holds phase06-manifest.json: every file with its SHA-256 and whether it is NEW or MODIFIED (with the SHA-256 of
// the Phase 05 original it was based on). Per file:
//   new, absent            -> create
//   same content (any CRLF/LF)  -> skip
//   modified, equals the Phase 05 original -> replace (the original is backed up first)
//   anything else (owner-modified file, or a new file that already exists with other content) -> CONFLICT, nothing is written
// package.json: only the "scripts" keys named in the manifest are set, and only when they still hold the Phase 05 value.
// Never: reads or writes .env*, executes SQL, runs git, installs packages, deploys, or touches Production.
// Exit codes: 0 ok, 1 conflicts / failure (rolled back), 2 bad arguments or invalid patch.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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

// ---------------------------------------------------------------- rollback
const BACKUP_ROOT = join(root, ".phase06-backup");
function rollback(dir, quiet = false) {
  const log = quiet ? () => {} : console.log;
  const jf = join(dir, "rollback.json");
  if (!existsSync(jf)) die(2, `No rollback.json in ${dir}.`);
  const j = JSON.parse(readFileSync(jf, "utf8"));
  let restored = 0, removed = 0; const kept = [];
  for (const r of j.replaced) { const b = abs(dir, "files/" + r.rel); if (existsSync(b)) { mkdirSync(dirname(abs(root, r.rel)), { recursive: true }); writeFileSync(abs(root, r.rel), readFileSync(b)); restored++; } }
  if (j.package && existsSync(join(dir, j.package))) { writeFileSync(join(root, "package.json"), readFileSync(join(dir, j.package))); restored++; }
  for (const c of j.created) {
    const t = abs(root, c.rel);
    if (!existsSync(t)) continue;
    if (hashOf(c.rel, readFileSync(t)) !== c.sha) { kept.push(c.rel); continue; } // the owner changed it since: never delete their work
    rmSync(t); removed++;
  }
  log(`Rollback: ${restored} file(s) restored, ${removed} created file(s) removed.`);
  if (kept.length) log(`Kept (changed after the apply): ${kept.join(", ")}`);
  return kept.length === 0;
}
if (ROLLBACK) {
  let dir = opt("--rollback");
  if (!dir) {
    if (!existsSync(BACKUP_ROOT)) die(2, "Nothing to roll back (.phase06-backup not found).");
    const runs = readdirSync(BACKUP_ROOT).filter((n) => existsSync(join(BACKUP_ROOT, n, "rollback.json"))).sort();
    if (!runs.length) die(2, "Nothing to roll back.");
    dir = join(BACKUP_ROOT, runs[runs.length - 1]);
  }
  process.exit(rollback(resolve(dir)) ? 0 : 1);
}

// ---------------------------------------------------------------- phase A: read-only inspection
const mfPath = join(patchDir, "phase06-manifest.json");
if (!existsSync(mfPath)) die(2, `phase06-manifest.json not found in ${patchDir}. Run the script from the unpacked Phase 06 package (--patch <folder>).`);
if (["package.json", "node_modules", ".git", ".next"].some((n) => existsSync(join(patchDir, n)))) die(2, `${patchDir} looks like a project, not the unpacked Phase 06 package. Unzip the package into a SEPARATE empty folder.`);
let manifest;
try { manifest = JSON.parse(readFileSync(mfPath, "utf8")); } catch { die(2, "phase06-manifest.json is not valid JSON."); }
if (!manifest || manifest.phase !== "06" || !Array.isArray(manifest.files)) die(2, "phase06-manifest.json has an unexpected shape.");

const conflicts = [], warnings = [], plan = [];
const seen = new Set();
for (const f of manifest.files) {
  const rel = safeRel(f.path);
  if (!rel) { conflicts.push(`Unsafe or forbidden path in the package: ${JSON.stringify(f.path)}`); continue; }
  if (seen.has(rel)) { conflicts.push(`Duplicate entry: ${rel}`); continue; }
  seen.add(rel);
  const src = abs(patchDir, rel);
  if (hasSymlink(patchDir, rel) || hasSymlink(root, rel)) { conflicts.push(`${rel}: a symbolic link is on this path (refused).`); continue; }
  if (!existsSync(src)) { conflicts.push(`Package file missing: ${rel}`); continue; }
  const data = readFileSync(src);
  if (hashOf(rel, data) !== f.sha256) { conflicts.push(`Package file is damaged (hash mismatch): ${rel}`); continue; }
  const dst = abs(root, rel);
  if (!existsSync(dst)) {
    if (f.status === "modified") conflicts.push(`${rel}: expected an existing Phase 05 file, but it is missing. Is --root the right project?`);
    else plan.push({ rel, action: "create", data });
    continue;
  }
  const cur = readFileSync(dst);
  const ch = hashOf(rel, cur);
  if (ch === f.sha256) plan.push({ rel, action: "skip" });
  else if (f.status === "modified" && f.baseSha256 && ch === f.baseSha256) plan.push({ rel, action: "replace", data, crlf: isText(rel) && cur.includes("\r\n") });
  else conflicts.push(f.status === "modified" ? `${rel}: changed in your project since Phase 05 (kept untouched). Merge it by hand: see docs/phase-06-integration.md.` : `${rel}: already exists with different content (kept untouched).`);
}

// package.json scripts
const pkgPath = join(root, "package.json");
const pkgRaw = readFileSync(pkgPath, "utf8");
let pkg; try { pkg = JSON.parse(pkgRaw); } catch { die(2, "package.json in the project is not valid JSON."); }
const scriptEdits = [];
for (const [k, v] of Object.entries(manifest.packageScripts ?? {})) {
  const cur = pkg.scripts?.[k];
  if (cur === v.new) continue;
  if (cur === undefined || cur === v.old) scriptEdits.push({ key: k, from: cur ?? null, to: v.new });
  else conflicts.push(`package.json: script "${k}" was customised (kept). Set it by hand to: ${v.new}`);
}
for (const rel of ["src/lib/auth/session.ts", "supabase/migrations/20261117120000_phase05_network_account_management.sql", "src/proxy.ts"]) if (!existsSync(abs(root, rel))) conflicts.push(`Prerequisite missing: ${rel} (Phase 05 must be installed first).`);
if (existsSync(abs(root, "supabase/migrations/20261124120000_phase06_tasks_campaigns_admin.sql")) && !plan.some((p) => p.rel.includes("20261124120000") && p.action === "skip")) warnings.push("A Phase 06 migration file already exists with different content.");

const n = (a) => plan.filter((p) => p.action === a).length;
console.log(`AL Task Phase 06 integration — ${APPLY ? "APPLY" : "DRY RUN (nothing is written)"}`);
console.log(`  package: ${patchDir}\n  project: ${root}`);
console.log(`  create ${n("create")} · replace ${n("replace")} · identical ${n("skip")} · package.json scripts ${scriptEdits.length} · conflicts ${conflicts.length}`);
for (const p of plan.filter((x) => x.action !== "skip")) console.log(`    ${p.action === "create" ? "+" : "~"} ${p.rel}`);
for (const e of scriptEdits) console.log(`    ~ package.json scripts.${e.key}`);
if (warnings.length) { console.log("WARNINGS"); warnings.forEach((w) => console.log("  - " + w)); }
if (conflicts.length) { console.log("CONFLICTS (nothing was written)"); conflicts.forEach((c) => console.log("  - " + c)); }
console.log("This script never executes SQL, never reads .env files, never runs git and never deploys. Database files are only copied: review them, test them on a scratch database first, and apply them yourself.");

if (conflicts.length) process.exit(1);
if (!APPLY) { console.log("\nDry run finished. Re-run with --apply to write the files."); process.exit(0); }

// ---------------------------------------------------------------- phase B: apply (backup first, rollback on any failure)
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
let bdir = join(BACKUP_ROOT, stamp);
for (let i = 2; existsSync(bdir); i++) bdir = join(BACKUP_ROOT, `${stamp}-${i}`); // an existing backup is never reused or overwritten
const record = { created: [], replaced: [], package: null };
const writeText = (rel, data, crlf) => (isText(rel) ? Buffer.from(crlf ? lf(data.toString("utf8")).replace(/\n/g, "\r\n") : data.toString("utf8")) : data);
try {
  mkdirSync(bdir, { recursive: true });
  let done = 0;
  const tick = () => { if (failAfter >= 0 && ++done > failAfter) throw new Error("simulated failure"); };
  for (const p of plan) {
    if (p.action === "skip") continue;
    const dst = abs(root, p.rel);
    if (p.action === "replace") { const b = abs(bdir, "files/" + p.rel); mkdirSync(dirname(b), { recursive: true }); writeFileSync(b, readFileSync(dst)); record.replaced.push({ rel: p.rel }); }
    writeFileSync(join(bdir, "rollback.json"), JSON.stringify(record, null, 2));
    mkdirSync(dirname(dst), { recursive: true });
    const out = writeText(p.rel, p.data, p.action === "replace" ? p.crlf : (pkgRaw.includes("\r\n") && isText(p.rel)));
    writeFileSync(dst, out);
    if (p.action === "create") record.created.push({ rel: p.rel, sha: hashOf(p.rel, out) });
    writeFileSync(join(bdir, "rollback.json"), JSON.stringify(record, null, 2));
    tick();
  }
  if (scriptEdits.length) {
    writeFileSync(join(bdir, "package.json.original"), pkgRaw);
    record.package = "package.json.original";
    const next = structuredClone(pkg); next.scripts = next.scripts ?? {};
    for (const e of scriptEdits) next.scripts[e.key] = e.to;
    const eol = pkgRaw.includes("\r\n") ? "\r\n" : "\n";
    writeFileSync(pkgPath, JSON.stringify(next, null, 2).replace(/\n/g, eol) + (pkgRaw.endsWith("\n") ? eol : ""));
    writeFileSync(join(bdir, "rollback.json"), JSON.stringify(record, null, 2));
  }
  writeFileSync(join(bdir, "rollback.json"), JSON.stringify(record, null, 2));
} catch (e) {
  console.error(`\nFAILED while writing (${e instanceof Error ? e.message : "error"}). Rolling back…`);
  try { writeFileSync(join(bdir, "rollback.json"), JSON.stringify(record, null, 2)); rollback(bdir, true); } catch (e2) { console.error("Rollback problem: " + (e2 instanceof Error ? e2.message : "error")); }
  process.exit(1);
}
console.log(`\nApplied. Backup + rollback data: ${bdir}\nUndo with: node ${join(patchDir, "scripts", "phase06-integrate.mjs")} --root "${root}" --rollback`);
console.log("Next: npm install (only if you want automatic OCR: npm install tesseract.js), then follow docs/phase-06-integration.md. Database files were NOT applied.");
