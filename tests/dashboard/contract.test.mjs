// Source-level guarantees for the dashboard code (static checks over the patch's own files).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const files = (dir) => { const out = []; for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) out.push(...files(p)); else out.push(p); } return out; };
const rel = (p) => relative(root, p).split("\\").join("/");
const DASH = [...files(join(root, "src/lib/dashboard")), ...files(join(root, "src/components/dashboard")), ...files(join(root, "src/app/(dashboard)"))];
const read = (p) => readFileSync(p, "utf8");

test("2. anonymous access: the single gate uses Phase 03 requireVerifiedUser (redirects to /login, unverified -> /resend-confirmation)", () => {
  const access = read(join(root, "src/lib/dashboard/access.ts"));
  assert.match(access, /requireVerifiedUser\(next\)/);
  assert.match(access, /import "server-only"/);
  assert.match(access, /redirect\(decision\.to\)/);
});

test("1/3. every dashboard page and layout validates the mode on the server", () => {
  const targets = DASH.filter((p) => /app\/\(dashboard\)\/(worker|advertiser)\/(page|layout)\.tsx$/.test(rel(p)));
  assert.equal(targets.length, 4);
  for (const p of targets) {
    const src = read(p);
    const mode = /\/(worker|advertiser)\//.exec(rel(p))[1];
    assert.ok(src.includes(`requireMode("${mode}"`) || src.includes(`<ModeShell mode="${mode}"`), `${rel(p)} does not validate mode "${mode}"`);
  }
});

test("security: no service_role, no secrets, no writes, no RPC in the dashboard code", () => {
  for (const p of DASH) {
    const s = read(p).replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!/service_role|SERVICE_ROLE|SUPABASE_SERVICE|process\.env/.test(s), `${rel(p)}: secret/env access`);
    assert.ok(!/\.(insert|update|upsert|delete|rpc)\s*\(/.test(s), `${rel(p)}: data write or RPC (Phase 04 is read-only)`);
    assert.ok(!/localStorage|sessionStorage|document\.cookie/.test(s), `${rel(p)}: browser storage of role/session`);
  }
});

test("security: client components never import server data or access modules; no role value is read from the request", () => {
  for (const p of DASH.filter((f) => /\.tsx?$/.test(f))) {
    const s = read(p);
    if (/^["']use client["']/m.test(s)) {
      assert.ok(!/lib\/dashboard\/access|core\/data|supabase|server-only/.test(s), `${rel(p)}: client component imports server code`);
    }
    assert.ok(!/searchParams|headers\(\)|cookies\(\)/.test(s), `${rel(p)}: reads request input`);
    assert.ok(!/formData|"use server"/.test(s), `${rel(p)}: introduces a Server Action/form input`);
  }
});

test("no admin mode and no admin tables/permissions are referenced", () => {
  for (const p of DASH) assert.ok(!/admin_user_roles|admin_roles|has_admin_permission|is_admin/.test(read(p).replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")), rel(p));
});

test("wallet boundary: no deposit/withdrawal/payment code, only disabled placeholders", () => {
  for (const p of DASH) assert.ok(!/create_deposit_request|request_withdrawal|deposit_requests|withdrawal_requests|payment_methods|exchange_rate/.test(read(p)), rel(p));
  const parts = read(join(root, "src/components/dashboard/parts.tsx"));
  assert.match(parts, /<button type="button" disabled aria-disabled="true"/);
});

test("logo rule: official image file only (no SVG/CSS logo, wording unchanged)", () => {
  const brand = read(join(root, "src/components/dashboard/Brand.tsx"));
  assert.match(brand, /LOGO_SRC = "\/logos\/al-task-logo\.png"/);
  assert.match(brand, /LOGO_ALT = "AL Task — SOCIAL MEDIA EXCHANGE"/);
  assert.ok(!/<svg|<path|linear-gradient|background-image/.test(brand.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")));
  assert.match(brand, /<img /);
});

test("no existing Phase 01–03 file is shipped as an overwrite candidate (only new paths + fixtures)", { skip: existsSync(join(root, "package.json")) && "only meaningful in the unpacked patch folder" }, () => {
  const all = files(root).map(rel).filter((r) => !r.startsWith("tests/dashboard/fixtures/") && !r.startsWith(".phase04"));
  for (const r of all) assert.ok(/^(src\/(lib\/dashboard|components\/dashboard|app\/\(dashboard\))\/|tests\/dashboard\/|docs\/phase-04-|scripts\/phase04-integrate\.mjs$)/.test(r), `unexpected path in patch: ${r}`);
});
