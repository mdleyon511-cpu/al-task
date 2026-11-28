// Integration-helper test (kept OUT of the app test glob; run with `npm run test:integration-helper`). Regression tests for scripts/phase04-integrate.mjs. They run the real script in child
// processes against throw-away project folders (no network, no real project).
import nodeTest from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PATCH = resolve(here, "..", "..");
const SCRIPT = join(PATCH, "scripts", "phase04-integrate.mjs");
const FIX = join(here, "fixtures", "phase03");
// Inside a real project the folder two levels up is the whole project, not an unpacked patch: skip there.
// It also does not apply inside the Phase 06 package: this file tests the historical Phase 04 patch (its own package layout).
const IN_PROJECT = existsSync(join(PATCH, "package.json")) || existsSync(join(PATCH, "phase06-manifest.json"));
const test = IN_PROJECT ? Object.assign((name) => nodeTest.skip(name + " (skipped inside a project)"), { after: nodeTest.after }) : nodeTest;
const fx = (rel) => readFileSync(join(FIX, rel + ".txt"), "utf8");

const PKG = (test = 'node --test "tests/auth/*.test.mjs"') => JSON.stringify({
  name: "al-task", version: "0.1.0", private: true,
  scripts: { dev: "next dev", build: "next build", lint: "eslint", typecheck: "tsc --noEmit", ...(test ? { test } : {}) },
  dependencies: { "@supabase/ssr": "^0.12.7", "@supabase/supabase-js": "^2.119.0", next: "16.4.5", react: "19.3.0", "react-dom": "19.3.0" },
  devDependencies: { typescript: "^5" },
}, null, 2) + "\n";
const TSCONFIG = '{\n  "compilerOptions": {\n    "strict": true,\n    "noEmit": true,\n    "allowImportingTsExtensions": true\n  }\n}\n';
const STUBS = {
  "src/lib/auth/session.ts": "export async function requireVerifiedUser() {}\n",
  "src/lib/auth/core/validation.ts": "export function profileCompletion() {}\n",
  "src/components/auth/Avatar.tsx": "export function Avatar() { return null; }\n",
  "src/app/(auth)/actions.ts": "export async function logoutAction() {}\n",
  "src/app/layout.tsx": "export default function L({children}){return children}\n",
  "src/app/globals.css": "body{}\n",
  "package-lock.json": '{"lockfileVersion":3}\n',
};

const made = [];
function project(over = {}, { crlf = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "al task proj ")); // space in the path on purpose (Windows-style)
  made.push(dir);
  const files = {
    "package.json": PKG(), "tsconfig.json": TSCONFIG,
    "src/proxy.ts": fx("src/proxy.ts"), "src/lib/auth/core/redirect.ts": fx("src/lib/auth/core/redirect.ts"),
    "src/app/(protected)/account/page.tsx": fx("src/app/(protected)/account/page.tsx"),
    "tests/auth/integrate-script.test.mjs": fx("integrate-script.test.mjs").replace("../../src", "../../src"),
    ...STUBS, ...over,
  };
  for (const [rel, content] of Object.entries(files)) {
    if (content === null) continue;
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, crlf && /\.(ts|tsx|json|css)$/.test(rel) ? content.replace(/\r?\n/g, "\r\n") : content);
  }
  return dir;
}
test.after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

function snapshot(dir) {
  const out = {};
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const rel = p.slice(dir.length + 1).split("\\").join("/"); if (statSync(p).isDirectory()) { out[rel + "/"] = "dir"; walk(p); } else out[rel] = createHash("sha256").update(readFileSync(p)).digest("hex"); } };
  walk(dir);
  return out;
}
const run = (root, ...flags) => runEnv(root, {}, ...flags);
const runEnv = (root, env, ...flags) => { const r = spawnSync(process.execPath, [SCRIPT, "--root", root, "--patch", PATCH, ...flags], { encoding: "utf8", env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("NODE_TEST"))), ...env } }); return { code: r.status, out: r.stdout + r.stderr }; };
const NEW_FILES = ["src/lib/dashboard/access.ts", "src/lib/dashboard/core/data.ts", "src/app/(dashboard)/worker/page.tsx", "src/app/(dashboard)/advertiser/page.tsx", "src/components/dashboard/Brand.tsx", "tests/dashboard/data.test.mjs", "docs/phase-04-plan.md"];

test("1. dry run on a normal project writes nothing and reports the plan", () => {
  const root = project(); const before = snapshot(root);
  const r = run(root);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /DRY RUN/); assert.match(r.out, /edit proxy\.ts/);
  assert.deepEqual(snapshot(root), before);
});

test("2. apply integrates: new files copied, the 5 approved edits made, everything else untouched", () => {
  const root = project(); const before = snapshot(root);
  const r = run(root, "--apply");
  assert.equal(r.code, 0, r.out);
  for (const f of NEW_FILES) assert.ok(existsSync(join(root, f)), f);
  const after = snapshot(root);
  const changed = Object.keys(after).filter((k) => before[k] !== undefined && before[k] !== after[k]).sort();
  assert.deepEqual(changed, ["package.json", "src/app/(protected)/account/page.tsx", "src/lib/auth/core/redirect.ts", "src/proxy.ts", "tests/auth/integrate-script.test.mjs"]);
  for (const k of ["package-lock.json", "src/app/layout.tsx", "src/app/globals.css", "tsconfig.json", "src/lib/auth/session.ts"]) assert.equal(after[k], before[k], k);
  assert.match(readFileSync(join(root, "package.json"), "utf8"), /"test": "node --test \\"tests\/auth\/\*\.test\.mjs\\" \\"tests\/dashboard\/\*\.test\.mjs\\""/);
  // originals are saved
  assert.equal(readFileSync(join(root, ".phase04-backup", "src", "proxy.ts"), "utf8"), fx("src/proxy.ts"));
});

test("3. integrated proxy protects /worker and /advertiser (anonymous -> /login), account page links to both panels", async () => {
  const root = project(); assert.equal(run(root, "--apply").code, 0);
  const proxy = readFileSync(join(root, "src/proxy.ts"), "utf8");
  const list = /const PROTECTED = (\[[^\]]*\]);/.exec(proxy)[1];
  const PROTECTED = JSON.parse(list);
  const matches = (path, bases) => bases.some((b) => path === b || path.startsWith(b + "/"));
  for (const p of ["/worker", "/advertiser", "/account", "/profile/setup"]) assert.ok(matches(p, PROTECTED), p);
  assert.ok(!matches("/workers", PROTECTED));
  assert.match(proxy, /redirect\(`\/login\?next=/);               // anonymous branch still redirects to login
  const acc = readFileSync(join(root, "src/app/(protected)/account/page.tsx"), "utf8");
  assert.match(acc, /"\/worker"/); assert.match(acc, /"\/advertiser"/); assert.ok(!acc.includes("Coming in a later phase"));
});

test("4. integrated redirect allow-list: dashboards allowed, all Phase 03 attack strings still rejected", async () => {
  const root = project(); assert.equal(run(root, "--apply").code, 0);
  const { safeNextPath } = await import(pathToFileURL(join(root, "src/lib/auth/core/redirect.ts")).href + "?t=" + Date.now());
  assert.equal(safeNextPath("/worker"), "/worker");
  assert.equal(safeNextPath("/advertiser?x=1"), "/advertiser?x=1");
  assert.equal(safeNextPath("/account"), "/account"); assert.equal(safeNextPath("/profile/setup"), "/profile/setup");
  const bad = ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)", "/account/../..//evil", "%2F%2Fevil.com", "/%2F/evil.com", "/login", "/api/x", "/accountx", "/workerx", "/worker/../..//evil", "", null, undefined, "/worker\n", "/http://evil.com"];
  for (const b of bad) assert.equal(safeNextPath(b), "/account", String(b));
});

test("4b. the edited Phase 03 integration test skips itself inside a project instead of failing", () => {
  const root = project(); assert.equal(run(root, "--apply").code, 0);
  const t = readFileSync(join(root, "tests/auth/integrate-script.test.mjs"), "utf8");
  assert.match(t, /import nodeTest from "node:test"/); assert.match(t, /IN_PROJECT/);
  // the edited file really runs (and skips, exit 0) next to a package.json
  const res = spawnSync(process.execPath, ["--test", join(root, "tests/auth/integrate-script.test.mjs")], { encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("NODE_TEST"))) });
  assert.equal(res.status, 0, res.stdout.slice(-800)); assert.match(res.stdout, /# fail 0/); assert.match(res.stdout, /# skipped 11/);
});

test("4c. a Phase 03 test file that was already customised is only a warning (never blocks, never edited)", () => {
  const custom = fx("integrate-script.test.mjs").replace('import test from "node:test";', 'import test from "node:test"; // mine');
  const root = project({ "tests/auth/integrate-script.test.mjs": custom }); const before = readFileSync(join(root, "tests/auth/integrate-script.test.mjs"), "utf8");
  const r = run(root, "--apply"); assert.equal(r.code, 0, r.out); assert.match(r.out, /WARNINGS[\s\S]*integrate-script\.test\.mjs/);
  assert.equal(readFileSync(join(root, "tests/auth/integrate-script.test.mjs"), "utf8"), before);
});

test("4d. the script refuses a patch folder that is itself a project", () => {
  const root = project(); const bad = project();
  const r = spawnSync(process.execPath, [SCRIPT, "--root", root, "--patch", bad], { encoding: "utf8" });
  assert.equal(r.status, 2); assert.match(r.stderr, /looks like a project/);
});

test("5. second apply is idempotent (nothing changes, exit 0)", () => {
  const root = project(); assert.equal(run(root, "--apply").code, 0);
  const once = snapshot(root);
  const r2 = run(root, "--apply");
  assert.equal(r2.code, 0, r2.out); assert.match(r2.out, /already applied/); assert.match(r2.out, /0 file\(s\) edited/);
  assert.deepEqual(snapshot(root), once);
});

test("6. existing identical patch file is skipped; existing differing file blocks everything", () => {
  const same = project({ "src/lib/dashboard/core/money.ts": readFileSync(join(PATCH, "src/lib/dashboard/core/money.ts"), "utf8") });
  const r = run(same, "--apply"); assert.equal(r.code, 0, r.out); assert.match(r.out, /skip 1 identical/);
  const diff = project({ "src/lib/dashboard/core/money.ts": "// my own file\n" }); const before = snapshot(diff);
  const r2 = run(diff, "--apply");
  assert.equal(r2.code, 1); assert.match(r2.out, /File exists and differs: src\/lib\/dashboard\/core\/money\.ts/); assert.match(r2.out, /Nothing was written/);
  assert.deepEqual(snapshot(diff), before);
});

test("7. blocking situations exit 1 and change NOTHING (no copies, edits or backups)", () => {
  const cases = {
    "middleware.ts present": { "src/middleware.ts": "export function middleware(){}\n" },
    "Phase 03 not integrated (session.ts missing)": { "src/lib/auth/session.ts": null },
    "customised proxy (anchor differs)": { "src/proxy.ts": fx("src/proxy.ts").replace('"/profile"]', '"/profile", "/billing"]') },
    "customised account page": { "src/app/(protected)/account/page.tsx": fx("src/app/(protected)/account/page.tsx").replace("Coming in a later phase.", "Soon.") },
    "custom test script": { "package.json": PKG("vitest run") },
    "no test script": { "package.json": PKG(null) },
    "route collision /worker": { "src/app/worker/page.tsx": "export default function P(){return null}\n" },
    "route collision (group) /advertiser": { "src/app/(shop)/advertiser/page.tsx": "export default function P(){return null}\n" },
    "missing dependency": { "package.json": PKG().replace('"@supabase/ssr": "^0.12.7",', "") },
    "tsconfig flag off": { "tsconfig.json": TSCONFIG.replace('"allowImportingTsExtensions": true', '"allowImportingTsExtensions": false') },
    "invalid package.json": { "package.json": "{ nope" },
    "mixed line endings": { "src/proxy.ts": fx("src/proxy.ts").replace(/\n/, "\r\n") },
  };
  for (const [name, over] of Object.entries(cases)) {
    const root = project(over); const before = snapshot(root);
    const r = run(root, "--apply");
    assert.equal(r.code, 1, `${name}: ${r.out}`);
    assert.match(r.out, /BLOCKING CONFLICTS/, name);
    assert.deepEqual(snapshot(root), before, `${name}: project changed although blocked`);
    assert.ok(!existsSync(join(root, ".phase04-backup")), name);
  }
});

test("8. .env.local is never read, written or listed (a directory named .env.local would make any file read fail)", () => {
  const root = project(); mkdirSync(join(root, ".env.local")); writeFileSync(join(root, ".env.local", "sentinel"), "SECRET=do-not-touch\n");
  const before = snapshot(root); const r = run(root, "--apply");
  assert.equal(r.code, 0, r.out);
  for (const k of Object.keys(before).filter((k) => k.startsWith(".env.local"))) assert.equal(snapshot(root)[k], before[k], k);
  assert.ok(!r.out.includes("do-not-touch"));
  const root2 = project({ ".env.local": "CAPTCHA_SECRET=keep-me\n" }); const b2 = snapshot(root2);
  assert.equal(run(root2, "--apply").code, 0); assert.equal(snapshot(root2)[".env.local"], b2[".env.local"]);
  const src = readFileSync(SCRIPT, "utf8").split(/\r?\n/);
  for (const line of src.filter((l) => l.includes(".env.local"))) assert.ok(!/readFileSync|writeFileSync|existsSync|statSync|readdirSync|readText|readBuf/.test(line), line.trim());
});

test("9. Windows project (CRLF everywhere): edits and new files follow CRLF, nothing becomes mixed", () => {
  const root = project({}, { crlf: true });
  const r = run(root, "--apply"); assert.equal(r.code, 0, r.out);
  for (const f of ["src/proxy.ts", "src/lib/auth/core/redirect.ts", "src/app/(protected)/account/page.tsx", "package.json", "src/lib/dashboard/core/money.ts", "src/app/(dashboard)/worker/page.tsx"]) {
    const t = readFileSync(join(root, f), "utf8");
    assert.ok(t.includes("\r\n"), f); assert.ok(!/(^|[^\r])\n/.test(t), `${f}: bare LF in a CRLF project`);
  }
  assert.match(readFileSync(join(root, "src/proxy.ts"), "utf8"), /"\/worker", "\/advertiser"\]/);
  assert.equal(run(root, "--apply").code, 0); // idempotent also with CRLF
});

test("10. logo: missing -> clear to-do (not blocking); present -> untouched", () => {
  const none = project(); const r = run(none, "--apply");
  assert.equal(r.code, 0); assert.match(r.out, /OFFICIAL LOGO MISSING/); assert.ok(!existsSync(join(none, "public")));
  const has = project({ "public/logos/al-task-logo.png": "PNG-BYTES" }); const b = snapshot(has);
  const r2 = run(has, "--apply"); assert.equal(r2.code, 0); assert.ok(!/LOGO MISSING/.test(r2.out));
  assert.equal(snapshot(has)["public/logos/al-task-logo.png"], b["public/logos/al-task-logo.png"]);
});

// ---------------------------------------------------------------- rollback (audit fix)
const BACKUP_MARK = "PRE-EXISTING-BACKUP-MUST-SURVIVE\n";
const withEnvFiles = { ".env.local": "CAPTCHA_SECRET=keep-me\n" };

test("R1. a backup that existed before the run survives a failed apply (and is never overwritten)", () => {
  for (const stage of ["after-backups", "after-copies", "after-edits"]) {
    const root = project({ ...withEnvFiles, ".phase04-backup/src/proxy.ts": BACKUP_MARK, ".phase04-backup/keep.txt": "x" });
    const before = snapshot(root);
    const r = runEnv(root, { PHASE04_INTERNAL_FAILPOINT: stage }, "--apply");
    assert.equal(r.code, 1, `${stage}: ${r.out}`); assert.match(r.out, /Rolled back/);
    assert.equal(readFileSync(join(root, ".phase04-backup/src/proxy.ts"), "utf8"), BACKUP_MARK, stage);
    assert.deepEqual(snapshot(root), before, `${stage}: project is not byte-identical to its pre-run state`);
  }
});

test("R2. backups created by the failed run are removed again; nothing from the run is left behind", () => {
  for (const stage of ["after-backups", "after-copies", "after-edits"]) {
    const root = project(withEnvFiles); const before = snapshot(root);
    const r = runEnv(root, { PHASE04_INTERNAL_FAILPOINT: stage }, "--apply");
    assert.equal(r.code, 1, r.out);
    assert.ok(!existsSync(join(root, ".phase04-backup")), `${stage}: new backup folder left behind`);
    for (const f of ["src/lib/dashboard", "src/components/dashboard", "src/app/(dashboard)", "tests/dashboard", "docs/phase-04-plan.md"]) assert.ok(!existsSync(join(root, f)), `${stage}: ${f} left behind`);
    assert.deepEqual(snapshot(root), before, stage);
  }
});

test("R3. edited Phase 03 files, package.json, .env.local and package-lock.json are restored byte-for-byte after a failure that happens AFTER the edits", () => {
  const root = project(withEnvFiles); const before = snapshot(root);
  const files = ["src/proxy.ts", "src/lib/auth/core/redirect.ts", "src/app/(protected)/account/page.tsx", "package.json", "tests/auth/integrate-script.test.mjs", ".env.local", "package-lock.json"];
  const raw = Object.fromEntries(files.map((f) => [f, readFileSync(join(root, f))]));
  const r = runEnv(root, { PHASE04_INTERNAL_FAILPOINT: "after-edits" }, "--apply");
  assert.equal(r.code, 1, r.out);
  for (const f of files) assert.ok(readFileSync(join(root, f)).equals(raw[f]), f);
  assert.deepEqual(snapshot(root), before);
});

test("R4. a REAL write failure (a file sits where a folder must be created) rolls everything back", () => {
  const root = project({ ...withEnvFiles, "src/lib/dashboard": "i am a file, not a folder\n", ".phase04-backup/package.json": BACKUP_MARK });
  const before = snapshot(root);
  const r = run(root, "--apply");
  assert.equal(r.code, 1, r.out); assert.match(r.out, /Rolled back/);
  assert.deepEqual(snapshot(root), before);
  assert.equal(readFileSync(join(root, ".phase04-backup/package.json"), "utf8"), BACKUP_MARK);
});

test("R5. after a failed run the project is usable: a normal apply succeeds, keeps the old backup, and re-running is idempotent", () => {
  const root = project({ ...withEnvFiles, ".phase04-backup/src/proxy.ts": BACKUP_MARK });
  assert.equal(runEnv(root, { PHASE04_INTERNAL_FAILPOINT: "after-copies" }, "--apply").code, 1);
  const ok = run(root, "--apply");
  assert.equal(ok.code, 0, ok.out); assert.match(ok.out, /backups that already existed were kept/);
  assert.equal(readFileSync(join(root, ".phase04-backup/src/proxy.ts"), "utf8"), BACKUP_MARK);        // old backup untouched
  assert.equal(readFileSync(join(root, ".phase04-backup/package.json"), "utf8"), PKG());              // new backups for the rest
  for (const f of NEW_FILES) assert.ok(existsSync(join(root, f)), f);
  assert.match(readFileSync(join(root, "src/proxy.ts"), "utf8"), /"\/worker", "\/advertiser"\]/);
  const once = snapshot(root);
  const again = run(root, "--apply"); assert.equal(again.code, 0, again.out); assert.deepEqual(snapshot(root), once);
  assert.equal(snapshot(root)[".env.local"], once[".env.local"]);
});

test("R6. the failure hook is inert unless set, and a normal apply still works with the new rollback code", () => {
  const root = project(withEnvFiles); const before = snapshot(root);
  const r = runEnv(root, { PHASE04_INTERNAL_FAILPOINT: "" }, "--apply"); assert.equal(r.code, 0, r.out);
  assert.equal(snapshot(root)["package-lock.json"], before["package-lock.json"]); assert.equal(snapshot(root)[".env.local"], before[".env.local"]);
  assert.ok(existsSync(join(root, ".phase04-backup/src/proxy.ts")));
});

test("11. (needs PHASE03_ROOT) full Phase 03 regression: integrate into the real Phase 03 tree, run its 65 auth tests", { skip: !process.env.PHASE03_ROOT && "set PHASE03_ROOT to an unpacked Phase 03 folder" }, () => {
  const root = mkdtempSync(join(tmpdir(), "p3 full ")); made.push(root);
  cpSync(process.env.PHASE03_ROOT, root, { recursive: true });
  writeFileSync(join(root, "package.json"), PKG()); writeFileSync(join(root, "tsconfig.json"), TSCONFIG);
  const r = run(root, "--apply"); assert.equal(r.code, 0, r.out);
  const t = spawnSync(process.execPath, ["--test", "tests/auth/*.test.mjs"], { cwd: root, encoding: "utf8", shell: false, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("NODE_TEST"))) });
  const out = t.stdout + t.stderr;
  assert.equal(t.status, 0, out.slice(-1500)); assert.match(out, /# fail 0/);
});
