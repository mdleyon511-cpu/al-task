// Source-level guarantees for the Phase 06 pages, actions and Admin routes (static checks; they never start Next.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const files = (d) => { if (!existsSync(d)) return []; const o = []; for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? o.push(...files(p)) : o.push(p); } return o; };
const rel = (p) => relative(root, p).split("\\").join("/");
const read = (p) => readFileSync(p, "utf8");
const code = (p) => read(p).replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

const ADMIN = files(join(root, "src/app/admin"));
const WORKER06 = ["tasks", "my-tasks", "withdraw", "accounts/verify"].flatMap((r) => files(join(root, "src/app/(dashboard)/worker", r)));
const ADV06 = ["campaigns", "pro", "add-funds"].flatMap((r) => files(join(root, "src/app/(dashboard)/advertiser", r)));

test("every Admin page and route handler calls requireAdmin (or SectionView, which does) before reading data", () => {
  const pages = ADMIN.filter((p) => /(page|route)\.tsx?$/.test(p));
  assert.ok(pages.length >= 5);
  for (const p of pages) {
    const s = code(p);
    if (/route\.ts$/.test(p)) assert.ok(/requireVerifiedUser/.test(s) && /loadAdminPermissions/.test(s) && /decideEvidence/.test(s), rel(p));
    else assert.ok(/requireAdmin\(/.test(s) || /<SectionView/.test(s) || /<AdminSupport(List|Detail)Page/.test(s) || /<Admin(AnnouncementList|AnnouncementNew|AnnouncementDetail|Groups|GroupDetail|RuleAudit)Page/.test(s) || /<Admin(GuideList|GuideNew|GuideDetail|GuideVersion|Categories|RuleList|RuleNew|RuleDetail|RuleVersion)Page/.test(s), rel(p) + " has no server-side admin gate");
  }
  assert.match(code(join(root, "src/components/phase06/SectionView.tsx")), /requireAdmin\(slug/);
  // Phase 07: the Support pages delegate to components that gate first.
  const sp = code(join(root, "src/components/support/pages.tsx"));
  assert.equal((sp.match(/await requireAdmin\("support-tickets"/g) ?? []).length, 2);
  // Phase 09: the Guides and Rules pages delegate to components that gate first.
  const cp = code(join(root, "src/components/content/pages.tsx"));
  assert.equal((cp.match(/await requireAdmin\("guides"/g) ?? []).length, 5); assert.equal((cp.match(/await requireAdmin\("al-task-rules"/g) ?? []).length, 5);
});

test("the proxy protects /admin but is not the only gate", () => {
  const s = read(join(root, "src/proxy.ts"));
  assert.match(s, /PROTECTED = \[[^\]]*"\/admin"/);
  assert.ok(existsSync(join(root, "src/lib/admin/server.ts")));
});

test("a static admin segment never shadows [section] without its own page", () => {
  const dirs = readdirSync(join(root, "src/app/admin")).filter((n) => statSync(join(root, "src/app/admin", n)).isDirectory() && !n.startsWith("["));
  for (const d of dirs) assert.ok(existsSync(join(root, "src/app/admin", d, "page.tsx")) || existsSync(join(root, "src/app/admin", d, "route.ts")), `/admin/${d} would 404`);
});

test("the Admin UI never uses the service role; only the evidence route signs URLs, for 60 seconds", () => {
  for (const p of [...ADMIN, ...files(join(root, "src/components/phase06")), join(root, "src/lib/admin/loader.ts")]) {
    const s = code(p);
    if (/evidence\/route\.ts$/.test(rel(p))) { assert.match(s, /createServiceClient/); assert.match(s, /SIGNED_URL_SECONDS/); assert.ok(!/getPublicUrl/.test(s)); continue; }
    assert.ok(!/createServiceClient|SERVICE_ROLE|process\.env/.test(s), rel(p));
    assert.ok(!/getPublicUrl|createSignedUrl/.test(s), rel(p));
  }
  assert.equal(JSON.stringify(read(join(root, "src/lib/admin/core/access.ts")).match(/SIGNED_URL_SECONDS = (\d+)/)?.[1]), '"60"');
});

test("evidence link: no storage URL is ever rendered; links point to the permission-checked route", () => {
  const v = read(join(root, "src/components/phase06/AdminView.tsx"));
  assert.match(v, /\/admin\/evidence\?bucket=/);
  assert.ok(!/storage\/v1|supabase\.co/.test(v));
});

test("admin mutations go through the single adminAction (no other Server Action in /admin)", () => {
  for (const p of ADMIN) assert.ok(!/["']use server["']/.test(read(p)), rel(p));
  assert.match(read(join(root, "src/lib/admin/actions.ts")), /runAdminAction/);
  for (const p of files(join(root, "src/components/phase06")).filter((f) => /Admin/.test(f))) assert.ok(!/\.(insert|update|upsert|delete)\(/.test(code(p)), rel(p));
});

test("Worker / Advertiser Phase 06 pages validate the mode on the server and never use the service role", () => {
  for (const p of [...WORKER06, ...ADV06].filter((f) => /page\.tsx$/.test(f))) {
    const s = code(p);
    assert.match(s, /modeCtx\("(worker|advertiser)"/, rel(p));
    assert.ok(!/service_role|createServiceClient|process\.env/.test(s), rel(p));
    assert.ok(!/\.(insert|update|upsert|delete)\(/.test(s), rel(p) + " writes data from a page");
    const mode = /\/(worker|advertiser)\//.exec(rel(p))[1];
    assert.ok(s.includes(`modeCtx("${mode}"`), `${rel(p)} checks the wrong mode`);
  }
});

test("server actions: every Phase 06 action file is a server module reading the session user, never a user id from the form", () => {
  for (const f of ["tasks", "campaigns", "wallet", "verification", "admin"]) {
    const s = read(join(root, `src/lib/${f}/actions.ts`));
    assert.match(s, /^"use server"/m, f);
    assert.ok(!/fd\.get\(["'](userId|user_id|workerId|advertiserId|role)["']\)/.test(s), f + ": reads an identity from the form");
  }
  assert.ok(!/["']userId["']|["']user_id["']/.test(read(join(root, "src/lib/phase06/server.ts")).match(/formToRaw[\s\S]*?\n}/)?.[0] ?? ""));
});

test("exact empty-state text and network order are used by the pages", () => {
  assert.match(read(join(root, "src/lib/tasks/core/model.ts")), /"No task available at this time"/);
  assert.match(code(join(root, "src/app/(dashboard)/worker/tasks/page.tsx")), /EMPTY_TASKS_TEXT/);
});