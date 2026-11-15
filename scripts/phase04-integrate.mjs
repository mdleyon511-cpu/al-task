#!/usr/bin/env node
// AL Task Phase 04 — safe integration helper (two phases).
//
//   node <patch>/scripts/phase04-integrate.mjs --root <project>            # dry run: read-only report
//   node <patch>/scripts/phase04-integrate.mjs --root <project> --apply    # apply ONLY if nothing blocks
//
// Phase A (always, read-only): inspects every patch file, every target path, the Phase 03 prerequisites,
//   middleware/proxy, route collisions, package.json, tsconfig.json and the three Phase 03 files that need a
//   small, fully-explained edit. All new file contents are computed in memory. Nothing is written.
// Phase B (only with --apply AND zero blocking conflicts): copies NEW files, skips identical files,
//   applies the four approved edits. Originals of edited files are saved under <root>/.phase04-backup/.
//   If anything blocks, NOTHING is written and the exit code is 1. If a write fails midway the script rolls back
//   (see the rollback rules above PHASE B: it only ever deletes what this run created).
//
// Never: overwrites an existing patch file, reads or writes .env.local, touches package-lock.json,
//   dependencies, layout, globals.css, the home page or Phase 01/02 files.
// Exit codes: 0 ok, 1 blocked/conflicts (or failed write, rolled back), 2 bad arguments.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : dflt; };
const APPLY = args.includes("--apply");
const here = dirname(fileURLToPath(import.meta.url));
const patchDir = resolve(arg("--patch", join(here, "..")));
const root = resolve(arg("--root", process.cwd()));

const OLD_TEST = 'node --test "tests/auth/*.test.mjs"';
const NEW_TEST = 'node --test "tests/auth/*.test.mjs" "tests/dashboard/*.test.mjs"';
const REQUIRED_DEPS = ["next", "react", "react-dom", "@supabase/ssr", "@supabase/supabase-js"];
const TEXT_EXT = /\.(ts|tsx|mjs|js|json|md|css|txt|sql)$/i;
const toPosix = (p) => p.split(sep).join("/");
const readBuf = (p) => readFileSync(p);
const readText = (p) => readFileSync(p, "utf8");
const lf = (s) => s.replace(/\r\n/g, "\n");

if (!existsSync(join(root, "package.json"))) { console.error(`No package.json in ${root}. Pass --root <your project folder>.`); process.exit(2); }
if (!existsSync(patchDir) || !statSync(patchDir).isDirectory()) { console.error(`Patch folder not found: ${patchDir}`); process.exit(2); }

if (["package.json", "node_modules", ".git", ".next"].some((n) => existsSync(join(patchDir, n)))) {
  console.error(`The patch folder ${patchDir} looks like a project (package.json / node_modules / .git / .next found).\nUnzip the Phase 04 patch into a SEPARATE empty folder and run the script from there.`);
  process.exit(2);
}

// ================================================================ PHASE A (read-only)
const conflicts = [], warnings = [], notes = [], todo = [];
const copies = [];   // { rel, to, data: Buffer }
const skips = [];
const edits = [];    // { rel, label, path, before: Buffer, after: string }

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p); else yield p;
  }
}
const patchRels = new Set();

// Project line-ending convention (from package.json): new text files follow it.
const pkgRaw = readText(join(root, "package.json"));
const projectCRLF = pkgRaw.includes("\r\n");

// ---- 1. patch files vs targets
for (const file of walk(patchDir)) {
  const rel = toPosix(relative(patchDir, file));
  if (rel.split("/")[0] === "scripts") continue;
  patchRels.add(rel);
  const target = join(root, rel);
  let data = readBuf(file);
  const isText = TEXT_EXT.test(rel);
  if (isText && projectCRLF) data = Buffer.from(lf(data.toString("utf8")).replace(/\n/g, "\r\n"));
  if (!existsSync(target)) copies.push({ rel, to: target, data });
  else if (isText ? lf(readText(target)) === lf(data.toString("utf8")) : readBuf(target).equals(data)) skips.push(rel);
  else conflicts.push(`File exists and differs: ${rel}  (not overwritten; merge by hand; patch copy: ${file})`);
}

// ---- 2. Phase 03 prerequisites
const need = [
  ["src/proxy.ts", null],
  ["src/lib/auth/session.ts", /requireVerifiedUser/],
  ["src/lib/auth/core/validation.ts", /profileCompletion/],
  ["src/lib/auth/core/redirect.ts", /SAFE_REDIRECT_PREFIXES/],
  ["src/components/auth/Avatar.tsx", /Avatar/],
  ["src/app/(auth)/actions.ts", /logoutAction/],
  ["src/app/(protected)/account/page.tsx", null],
];
for (const [rel, re] of need) {
  const p = join(root, rel);
  if (!existsSync(p)) conflicts.push(`Phase 03 is not integrated: ${rel} is missing. Integrate Phase 03 first.`);
  else if (re && !re.test(readText(p))) conflicts.push(`Phase 03 prerequisite looks different: ${rel} does not contain ${re}. Check by hand.`);
}

// ---- 3. middleware / proxy
const mw = ["middleware.ts", "middleware.js", "middleware.mjs", "src/middleware.ts", "src/middleware.js", "src/middleware.mjs"].filter((f) => existsSync(join(root, f)));
if (mw.length) conflicts.push(`Existing ${mw.join(", ")}: Next.js 16 uses src/proxy.ts. Merge it into src/proxy.ts and delete the middleware file (exactly one request handler may remain).`);
for (const f of ["proxy.ts", "proxy.js", "src/proxy.js"]) if (existsSync(join(root, f))) conflicts.push(`Existing ${f} is not the expected src/proxy.ts location. Merge by hand so only one proxy remains.`);

// ---- 4. route collisions: /worker and /advertiser must not already exist elsewhere
const appDir = join(root, "src", "app");
if (existsSync(appDir)) {
  for (const file of walk(appDir)) {
    const rel = toPosix(relative(root, file));
    if (patchRels.has(rel)) continue;
    const segs = toPosix(relative(appDir, file)).split("/").slice(0, -1).filter((s) => !/^\(.*\)$/.test(s));
    if (/^(page|route|layout|default)\.(t|j)sx?$/.test(file.split(sep).pop()) && (segs[0] === "worker" || segs[0] === "advertiser"))
      conflicts.push(`Route collision: ${rel} already serves /${segs[0]}. Phase 04 adds /worker and /advertiser. Resolve by hand.`);
  }
}

// ---- 5. package.json
let pkg = null;
try { pkg = JSON.parse(pkgRaw.replace(/^﻿/, "")); } catch (e) { conflicts.push(`package.json is not valid JSON (${e.message}). Fix it first.`); }
if (pkg) {
  const missing = REQUIRED_DEPS.filter((d) => !(pkg.dependencies?.[d] ?? pkg.devDependencies?.[d]));
  if (missing.length) conflicts.push(`Missing dependencies in package.json: ${missing.join(", ")}. (This script never changes dependencies.)`);
  if (!pkg.devDependencies?.typescript && !pkg.dependencies?.typescript) warnings.push("typescript is not in package.json: tests/dashboard/render.test.mjs will be skipped (all other tests still run).");
  const t = pkg.scripts?.test;
  if (!t) conflicts.push('package.json has no "test" script (Phase 03 adds it). Integrate Phase 03 first.');
  else if (t.includes("tests/dashboard")) notes.push('package.json: "test" script already runs tests/dashboard');
  else if (t === OLD_TEST) {
    const eol = pkgRaw.includes("\r\n") ? "\r\n" : "\n";
    const bom = pkgRaw.startsWith("﻿") ? "﻿" : "";
    pkg.scripts.test = NEW_TEST;
    edits.push({ rel: "package.json", label: 'package.json: "test" script also runs tests/dashboard', path: join(root, "package.json"), before: Buffer.from(pkgRaw), after: bom + JSON.stringify(pkg, null, 2).replace(/\n/g, eol) + eol });
  } else conflicts.push(`package.json "test" script is custom ("${t}"). Not changed. Append:  "tests/dashboard/*.test.mjs"  to the node --test command yourself.`);
}

// ---- 6. tsconfig
const tsPath = join(root, "tsconfig.json");
if (!existsSync(tsPath)) conflicts.push("tsconfig.json not found.");
else if (!/"allowImportingTsExtensions"\s*:\s*true/.test(readText(tsPath))) conflicts.push('tsconfig.json: "allowImportingTsExtensions" is not true (Phase 03 sets it; the dashboard core imports use .ts extensions).');

// ---- 7. the three small edits to Phase 03 files
function planTextEdit({ rel, label, applied, anchor, replace, optional = false }) {
  const path = join(root, rel);
  if (!existsSync(path)) { if (optional) notes.push(`${rel}: not present, nothing to adjust`); return; } // required files are reported as missing prerequisites
  const raw = readText(path);
  const crlf = raw.includes("\r\n");
  if (crlf && /(^|[^\r])\n/.test(raw)) { conflicts.push(`${rel}: mixed line endings. Normalise the file, then re-run.`); return; }
  const text = lf(raw);
  if (applied(text)) { notes.push(`${label}: already applied`); return; }
  const after = replace(text);
  if ((after === null || after === text) && optional) { warnings.push(`${rel}: not in the expected Phase 03 form (${anchor}). Not changed. ${label}`); return; }
  if (after === null || after === text) { conflicts.push(`${rel}: expected Phase 03 text not found (${anchor}). Not changed. Make this change by hand: ${label}`); return; }
  edits.push({ rel, label, path, before: Buffer.from(raw), after: crlf ? after.replace(/\n/g, "\r\n") : after });
}

planTextEdit({
  rel: "src/proxy.ts",
  label: 'proxy.ts: add "/worker", "/advertiser" to PROTECTED (anonymous visitors are redirected to /login at the first line of defence)',
  anchor: 'const PROTECTED = ["/account", "/profile"];',
  applied: (t) => /const PROTECTED\s*=\s*\[[^\]]*"\/worker"[^\]]*"\/advertiser"/.test(t),
  replace: (t) => (t.includes('const PROTECTED = ["/account", "/profile"];') ? t.replace('const PROTECTED = ["/account", "/profile"];', 'const PROTECTED = ["/account", "/profile", "/worker", "/advertiser"];') : null),
});
planTextEdit({
  rel: "src/lib/auth/core/redirect.ts",
  label: 'redirect.ts: allow "/worker" and "/advertiser" as post-login `next` targets (same strict allow-list rules)',
  anchor: 'SAFE_REDIRECT_PREFIXES = [ "/account", "/profile", ]',
  applied: (t) => /SAFE_REDIRECT_PREFIXES[^=]*=\s*\[[^\]]*"\/worker"[^\]]*"\/advertiser"/.test(t),
  replace: (t) => {
    const re = /^([ \t]*)"\/profile",\n([ \t]*\];)/m;
    return re.test(t) && /SAFE_REDIRECT_PREFIXES[^=]*=\s*\[\s*"\/account",\s*"\/profile",\s*\]/.test(t) ? t.replace(re, '$1"/profile",\n$1"/worker",\n$1"/advertiser",\n$2') : null;
  },
});

const OLD_PANELS = `      <section className="grid gap-4 sm:grid-cols-2" aria-label="Panels">
        {["Worker panel", "Advertiser panel"].map((name) => (
          <div key={name} className="rounded-2xl border border-dashed border-slate-300 bg-white p-5">
            <h2 className="text-base font-semibold text-slate-900">{name}</h2>
            <p className="mt-1 text-sm text-slate-600">Coming in a later phase.</p>
            <span className="mt-3 inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">Upcoming</span>
          </div>
        ))}
      </section>`;
const NEW_PANELS = `      <section className="grid gap-4 sm:grid-cols-2" aria-label="Panels">
        {[["Worker panel", "/worker"], ["Advertiser panel", "/advertiser"]].map(([name, href]) => (
          <div key={name} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">{name}</h2>
            <p className="mt-3 text-sm"><Link className={linkClass} href={href}>Open {name.toLowerCase()}</Link></p>
          </div>
        ))}
      </section>`;
planTextEdit({
  rel: "src/app/(protected)/account/page.tsx",
  label: 'account page: replace the two "Coming in a later phase" placeholders with links to /worker and /advertiser',
  anchor: 'the Phase 03 "Panels" section',
  applied: (t) => t.includes('href="/worker"') || t.includes('["Worker panel", "/worker"]'),
  replace: (t) => (t.includes(OLD_PANELS) ? t.replace(OLD_PANELS, NEW_PANELS) : null),
});

planTextEdit({
  rel: "tests/auth/integrate-script.test.mjs",
  optional: true,
  label: "Phase 03's integration-script tests treat the folder above scripts/ as the patch. Inside a real project that folder is the whole project, so five of them fail in `npm test`. They are made to skip there (they still run from an unpacked patch folder).",
  anchor: 'import test from "node:test"; … const SCRIPT = join(PATCH, "scripts", "phase03-integrate.mjs");',
  applied: (t) => t.includes("nodeTest"),
  replace: (t) => {
    const imp = /^import test from "node:test";[ \t]*$/m;
    const scr = 'const SCRIPT = join(PATCH, "scripts", "phase03-integrate.mjs");';
    if (!imp.test(t) || !t.includes(scr) || !/const PATCH = resolve\(here, "\.\.", "\.\."\);/.test(t)) return null;
    return t.replace(imp, 'import nodeTest from "node:test";').replace(scr, scr + `
// Phase 04 integration: inside a real project (package.json at the patch root) these tests would treat the
// whole project as a patch folder, so they only run from an unpacked patch folder.
const IN_PROJECT = existsSync(join(PATCH, "package.json"));
const test = IN_PROJECT ? Object.assign((name) => nodeTest.skip(name + " (skipped inside a project: run from the unpacked Phase 03 patch folder)"), { after: nodeTest.after }) : nodeTest;`);
  },
});

// ---- 8. informational
const logoExt = ["png", "jpg", "jpeg", "webp", "svg"].find((e) => existsSync(join(root, "public", "logos", `al-task-logo.${e}`)));
if (!logoExt) todo.push("OFFICIAL LOGO MISSING: copy the original, unchanged logo image to public/logos/al-task-logo.png (SOCIAL MEDIA EXCHANGE logo). Until then the browser shows only the alt text. Never replace it with a recreated logo.");
else if (logoExt !== "png") todo.push(`Logo found as public/logos/al-task-logo.${logoExt}: change LOGO_SRC in src/components/dashboard/Brand.tsx to match the extension (the image itself stays untouched).`);
else notes.push("Official logo file found at public/logos/al-task-logo.png (not modified by this script)");
for (const f of ["src/app/layout.tsx", "src/app/globals.css", "src/app/page.tsx", ".env.local", "package-lock.json"]) notes.push(`${f}: not read or modified by Phase 04${f === ".env.local" ? " (never opened)" : ""}`);
todo.push("Run: npm test, npm run lint, npm run typecheck, npm run build, then the manual checklist in docs/phase-04-manual-checklist.md.");

// ================================================================ report
const blocked = conflicts.length > 0;
console.log(`Project root : ${root}\nPatch folder : ${patchDir}\nMode         : ${APPLY ? "APPLY (only if nothing blocks)" : "DRY RUN (nothing is written)"}\n`);
const show = (title, arr) => { if (arr.length) { console.log(`== ${title} ==`); for (const l of arr) console.log("  " + l); console.log(""); } };
show("PLAN", [`copy ${copies.length} new file(s)`, `skip ${skips.length} identical file(s)`, ...edits.map((e) => `edit ${e.label}`)]);
show("Notes", notes); show("WARNINGS", warnings); show("BLOCKING CONFLICTS", conflicts); show("To do by hand", todo);

if (blocked) {
  console.log(`BLOCKED: ${conflicts.length} conflict(s). ${APPLY ? "Nothing was written (no copies, no edits, no backups)." : "Nothing would be written until they are resolved."}`);
  process.exit(1);
}
if (!APPLY) { console.log("Dry run only: no conflicts found. Re-run with --apply to perform the plan."); process.exit(0); }

// ================================================================ PHASE B (apply, with rollback)
// Rollback rules (all-or-nothing):
//   * only things THIS run created are ever deleted ("created" is filled AFTER a successful exclusive create);
//   * a backup that already existed before this run is kept and never deleted or overwritten;
//   * edited files are restored byte-for-byte from the in-memory originals;
//   * directories this run created are removed again if they are empty.
// INTERNAL_FAILPOINT is a test hook (used by tests/dashboard) that simulates a failing disk at a given stage.
const FAILPOINT = process.env.PHASE04_INTERNAL_FAILPOINT || "";
const failAt = (stage) => { if (FAILPOINT === stage) throw new Error(`simulated failure (${stage})`); };
const created = [];   // files created by this run
const madeDirs = [];  // directories created by this run (first created ancestor of each mkdir)
const restores = [];  // { path, data } for files edited by this run
const keptBackups = [];
const ensureDir = (dir) => { const first = mkdirSync(dir, { recursive: true }); if (first) madeDirs.push(first); };
function exclusiveWrite(path, data) {
  writeFileSync(path, data, { flag: "wx" }); // throws EEXIST instead of overwriting
  created.push(path);                        // recorded only after the file really was created by us
}
try {
  const backupDir = join(root, ".phase04-backup");
  for (const e of edits) {
    const b = join(backupDir, ...e.rel.split("/"));
    ensureDir(dirname(b));
    try { exclusiveWrite(b, e.before); }
    catch (err) { if (err.code !== "EEXIST") throw err; keptBackups.push(e.rel); } // pre-existing backup: keep it untouched
  }
  failAt("after-backups");
  for (const c of copies) {
    ensureDir(dirname(c.to));
    exclusiveWrite(c.to, c.data);
  }
  failAt("after-copies");
  for (const e of edits) { restores.push({ path: e.path, data: e.before }); writeFileSync(e.path, e.after); }
  failAt("after-edits");
} catch (err) {
  const problems = [];
  for (const r of restores.reverse()) { try { writeFileSync(r.path, r.data); } catch (e) { problems.push(`could not restore ${r.path}: ${e.message}`); } }
  for (const p of created.reverse()) { try { rmSync(p, { force: true }); } catch (e) { problems.push(`could not remove ${p}: ${e.message}`); } }
  for (const d of madeDirs.reverse()) { try { rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } }
  console.error(`FAILED while writing (${err.message}). Rolled back: edited files restored, files created by this run removed; pre-existing files and backups were left alone.`);
  for (const p of problems) console.error("  WARNING: " + p);
  process.exit(1);
}
if (keptBackups.length) console.log(`Note: backups that already existed were kept (not overwritten): ${keptBackups.join(", ")}`);
console.log(`Applied: ${copies.length} file(s) copied, ${skips.length} identical skipped, ${edits.length} file(s) edited${edits.length ? " (originals in .phase04-backup/)" : ""}.`);
process.exit(0);
