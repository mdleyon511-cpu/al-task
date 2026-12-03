import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { navFor } from "../../src/lib/dashboard/core/nav.ts";
import { SECTIONS } from "../../src/lib/admin/core/sections.ts";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const MIG = "supabase/migrations/20261201120100_phase07_support_helpdesk.sql";
const mig = read(MIG);
const walk = (dir) => readdirSync(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const SUPPORT_SRC = [...walk("src/lib/support"), ...walk("src/components/support"), "src/app/support-download/route.ts", ...walk("src/app/admin/support-tickets"), ...walk("src/app/(dashboard)/worker/support"), ...walk("src/app/(dashboard)/advertiser/support")];

test("migrations: unique later timestamps, additive (no drop table / truncate / delete)", () => {
  const files = readdirSync(new URL("../../supabase/migrations", import.meta.url)).filter((f) => f.endsWith(".sql")).sort();
  const stamps = files.map((f) => f.slice(0, 14)); assert.equal(new Set(stamps).size, stamps.length, "timestamps are unique");
  const p7 = files.filter((f) => f.includes("phase07")); assert.equal(p7.length, 3);
  for (const f of p7) assert.ok(f.slice(0, 14) > "20261124120200");
  for (const f of p7) { const t = read(`supabase/migrations/${f}`).replace(/--.*$/gm, ""); assert.ok(!/\bdrop\s+table\b|\btruncate\b|\bdelete\s+from\b/i.test(t), f); }
});
test("every support function: SECURITY DEFINER with a fixed search_path, execute only for authenticated", () => {
  const fns = [...mig.matchAll(/create or replace function (public\.\w+)\(/g)].map((m) => m[1]);
  assert.ok(fns.length >= 15);
  for (const f of fns) {
    const body = mig.slice(mig.indexOf(`create or replace function ${f}(`)); const head = body.slice(0, body.indexOf("$$;"));
    assert.match(head, /security definer/); assert.match(head, /set search_path = ''/);
    assert.ok(mig.includes(`revoke all on function`) && new RegExp(`${f}\\(`).test(mig.slice(mig.indexOf("-- 8. Privileges"))), `${f} has explicit privileges`);
  }
  const priv = mig.slice(mig.indexOf("-- 8. Privileges")); assert.ok(!/\bto anon\b|\bto public\b/.test(priv.replace(/from public, anon, authenticated/g, "")));
  for (const fn of ["support_create_ticket", "support_reply", "support_close_ticket", "support_my_tickets", "support_my_ticket"]) {
    const h = mig.slice(mig.indexOf(`function public.${fn}(`)); assert.match(h.slice(0, 900), /require_active_user\(\)/, `${fn} derives the actor from the session`);
  }
});
test("no support function accepts an actor, sender or role argument", () => {
  const sigs = [...mig.matchAll(/create or replace function public\.((?:admin_)?support_\w+)\(([^)]*)\)/g)];
  for (const [, name, args] of sigs) assert.ok(!/p_(user|actor|sender|admin|owner|role_id|permission)\b/.test(args), `${name}(${args})`);
});
test("tables: RLS on, browsers hold no direct privileges, notes/events/attachments append-only", () => {
  for (const t of ["support_internal_notes", "support_attachments", "support_ticket_events"]) assert.match(mig, new RegExp(`alter table public\\.${t}\\s+enable row level security`));
  assert.match(mig, /revoke all on public\.support_tickets, public\.support_messages from public, anon, authenticated/);
  for (const t of ["sin_append_only", "sa_append_only", "ste_append_only"]) assert.ok(mig.includes(t));
  assert.ok(!/grant (select|insert|update|delete)[^;]*public\.support_(tickets|messages|internal_notes|attachments|ticket_events)[^;]*to[^;]*authenticated/i.test(mig));
});
test("storage: private bucket, 5 MB, images only, no browser write policies", () => {
  const t = read("supabase/migrations/20261201120200_phase07_support_storage.sql");
  assert.match(t, /'support-attachments', 'support-attachments', false, 5242880/); assert.ok(!/for (insert|update|delete)/i.test(t)); assert.ok(!/public\s*=\s*true|, true,/i.test(t));
  assert.ok(!/image\/svg|text\/html|application\//.test(t));
});
test("the ticket table cannot be reopened or edited by a raw UPDATE", () => { assert.match(mig, /invalid_ticket_transition/); assert.match(mig, /al\.support_op/); assert.match(mig, /'The original support ticket cannot be modified'/); });
test("sources: no service key or secret in client code, no raw error exposure, no dangerouslySetInnerHTML", () => {
  for (const f of SUPPORT_SRC) {
    const t = read(f);
    assert.ok(!/dangerouslySetInnerHTML/.test(t), f);
    if (/^"use client"/.test(t)) assert.ok(!/service|SERVICE_ROLE|createServiceClient|server-only/.test(t), `${f} (client file)`);
    assert.ok(!/process\.env\.(SUPABASE_SERVICE|.*SECRET|.*KEY)/.test(t) || f.endsWith("server.ts"), f);
    assert.ok(!/console\.(log)\(/.test(t), f);
  }
});
test("server actions only read allow-listed form keys; none reads user/role/permission from the form", () => {
  const t = read("src/lib/support/actions.ts");
  const keys = [...t.matchAll(/formToRaw\(fd, \[([^\]]*)\]/g)].flatMap((m) => m[1].split(",").map((x) => x.trim().replace(/"/g, "")));
  assert.deepEqual([...new Set(keys)].sort(), ["body", "category", "description", "expected", "key", "kind", "mode", "subject", "ticketId", "value"]);
  assert.ok(!/userId|user_id|role|permission|sender/i.test(keys.join(" ")));
  assert.match(t, /^"use server";/);
});
test("download route: session, UUID ids, database access check, fixed bucket shape, 60 s signed URL, no-store", () => {
  const t = read("src/app/support-download/route.ts");
  for (const needle of ["requireVerifiedUser", "parseDownload", "support_attachment_access", "isSupportPath", "SIGNED_URL_SECONDS", "no-store"]) assert.ok(t.includes(needle), needle);
  assert.ok(!/searchParams\.get\("(path|bucket)"\)/.test(t), "a storage path is never read from the URL");
  assert.ok(t.indexOf("support_attachment_access") < t.indexOf("createSignedUrl"), "access is checked before signing");
  assert.equal(read("src/lib/admin/core/access.ts").match(/SIGNED_URL_SECONDS\s*=\s*(\d+)/)[1], "60");
});
test("owner-facing pages never call admin or note functions", () => {
  for (const f of SUPPORT_SRC.filter((x) => x.includes("(dashboard)"))) { const t = read(f); assert.ok(!/admin_support|internal_note|support_internal/.test(t), f); }
  const pg = read("src/components/support/pages.tsx"); const owner = pg.slice(0, pg.indexOf("// ---- Admin") > 0 ? pg.indexOf("// ---- Admin") : pg.indexOf("const ADMIN_BASE"));
  assert.ok(!/admin_support|support_internal|notes/.test(owner.replace(/\/\/.*$/gm, "")));
});
test("navigation: Support for Worker and Advertiser; Admin section is the operational one (no later-phase note)", () => {
  assert.ok(navFor("worker").some((i) => i.href === "/worker/support")); assert.ok(navFor("advertiser").some((i) => i.href === "/advertiser/support"));
  const s = SECTIONS.find((x) => x.id === "support"); assert.equal(s.slug, "support-tickets"); assert.ok(!s.scopeNote); assert.deepEqual(s.viewAny, ["support.view"]);
  assert.equal(SECTIONS.length, 22);
  assert.ok(existsSync(new URL("../../src/app/admin/support-tickets/page.tsx", import.meta.url)));
});
test("no Phase 08 or later feature leaked in (no notification centre, announcements, guides, appeals)", () => {
  for (const f of SUPPORT_SRC) assert.ok(!/announcement|knowledge[- ]base|appeal|achievement/i.test(read(f)), f);
  assert.ok(!/create table public\.(announcements|appeals|guides|notification)/i.test(mig));
});
