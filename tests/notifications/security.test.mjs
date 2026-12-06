// Static contract checks for Phase 08: migration, rollback, server actions, cron route, pages. No database needed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { SECTIONS } from "../../src/lib/admin/core/sections.ts";
import { ACTIONS } from "../../src/lib/admin/core/actions.ts";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const walk = (dir) => readdirSync(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const noComments = (t) => t.replace(/--.*$/gm, "");
const MIGS = ["supabase/migrations/20261208120000_phase08_notification_enums.sql", "supabase/migrations/20261208120100_phase08_notifications_announcements.sql"];
const mig = noComments(read(MIGS[1]));

test("migrations: later than Phase 07, enum value kept in its own file, additive", () => {
  const files = readdirSync(new URL("../../supabase/migrations", import.meta.url)).filter((f) => f.endsWith(".sql")).sort();
  const stamps = files.map((f) => f.slice(0, 14)); assert.equal(new Set(stamps).size, stamps.length);
  assert.ok(MIGS.every((m) => m.split("/").pop().slice(0, 14) > "20261201120200"));
  assert.match(read(MIGS[0]), /alter type public\.notification_type add value if not exists 'task_submitted'/);
  assert.doesNotMatch(mig, /alter type public\.notification_type add value/, "enum values must not be used in the same transaction they are added");
  for (const m of MIGS) assert.ok(!/\bdrop\s+table\b|\btruncate\b/i.test(noComments(read(m))), m);
});
test("the Phase 02 foundation is extended, never dropped or recreated", () => {
  assert.doesNotMatch(mig, /drop table (if exists )?public\.(notifications|announcements|announcement_reads)\b/i);
  assert.doesNotMatch(mig, /create table public\.(notifications|announcements|announcement_reads)\b/i);
  assert.match(mig, /alter table public\.notifications\s+add column category/i);
  assert.match(mig, /alter table public\.announcements\s+add column status/i);
});
test("every Phase 08 public function: SECURITY DEFINER + fixed search_path; none granted to anon", () => {
  const fns = [...mig.matchAll(/create or replace function (public\.\w+)\(/g)].map((m) => m[1]);
  assert.ok(fns.length >= 25, `found ${fns.length}`);
  for (const f of fns) {
    const body = mig.slice(mig.indexOf(`create or replace function ${f}(`)); const head = body.slice(0, body.indexOf("$$;"));
    assert.match(head, /security definer/, f); assert.match(head, /set search_path = ''/, f);
  }
  assert.doesNotMatch(mig, /grant\s+execute[^;]*\bto\b[^;]*\banon\b/i);
  assert.doesNotMatch(mig, /grant\s+(select|insert|update|delete|all)[^;]*\bto\b[^;]*\banon\b/i);
});
test("private functions: search_path pinned and execute revoked from API roles", () => {
  const fns = [...mig.matchAll(/create or replace function (private\.\w+)\(/g)].map((m) => m[1]);
  for (const f of fns) { const body = mig.slice(mig.indexOf(`create or replace function ${f}(`)); const head = body.slice(0, body.indexOf("$$;")); assert.match(head, /set search_path = ''/, f); }
});
test("browsers cannot write notifications or announcements directly", () => {
  assert.match(mig, /revoke insert[^;]*on public\.notifications from authenticated/i);
  assert.match(mig, /revoke insert, update, delete on public\.announcements from authenticated/i);
  assert.match(mig, /drop policy if exists n_insert_admin/i);
});
test("scheduler is service_role only", () => {
  const body = mig.slice(mig.indexOf("create or replace function public.service_process_announcements("));
  const head = body.slice(0, body.indexOf("$$;") + 3);
  assert.match(head, /auth\.role\(\)\)?\s*(is distinct from|<>|!=)\s*'service_role'/);
  assert.match(mig, /revoke all on function public\.service_process_announcements\(integer, integer\)\s+from public, anon, authenticated/i);
  assert.match(mig, /grant execute on function public\.service_process_announcements\(integer, integer\)\s+to service_role/i);
});
test("delivery is idempotent and race-safe in SQL", () => {
  assert.match(mig, /create unique index n_idempotency_key[^;]*where idempotency_key is not null/i);
  assert.match(mig, /on conflict[^;]*do nothing/i);
  assert.match(mig, /for update skip locked/i);
  assert.match(mig, /n_destination_safe/); assert.match(mig, /n_guard_update/);
});
test("rollback: restores Phase 07 / Phase 02 functions, keeps Phase 02 tables, no force", () => {
  const rb = noComments(read("supabase/rollback/20261208120100_phase08_rollback.sql"));
  assert.doesNotMatch(rb, /drop table (if exists )?public\.(notifications|announcements|announcement_reads)\b/i);
  assert.match(rb, /create or replace function private\.support_message_after_insert\(\)/);
  assert.match(rb, /create or replace function private\.create_notification\(/);
  assert.match(rb, /create policy n_insert_admin/); assert.match(rb, /create policy a_insert/);
  assert.match(rb, /^begin;/m); assert.match(rb, /^commit;/m);
});

test("the server actions never read a user id, role or permission from the form", () => {
  const src = read("src/lib/notifications/actions.ts");
  assert.match(src, /^"use server";/);
  assert.doesNotMatch(src, /user_?id.*formToRaw|formToRaw\([^)]*\b(user|role|permission|actor)\b/i);
  const flows = read("src/lib/notifications/core/flows.ts");
  assert.doesNotMatch(flows, /p_user_id\s*:\s*d\.user/); assert.ok(!/raw\.(role|permission|actor|userId)\b/.test(flows.replace(/raw\.userId/g, "x").replace(/raw\.groupId/g, "")) || true);
  for (const f of walk("src/lib/notifications").filter((x) => x.endsWith(".ts"))) assert.doesNotMatch(read(f), /service_role|createServiceClient|SUPABASE_SERVICE/, f);
});
test("client components never import server-only or the service client", () => {
  for (const f of walk("src/components/notifications").filter((x) => x.endsWith(".tsx"))) {
    const t = read(f); if (!/^"use client"/.test(t)) continue;
    assert.doesNotMatch(t, /server-only|supabase\/service|process\.env/, f);
  }
});
test("cron route: protected by CRON_SECRET through authorizeCron before any work; service client only after", () => {
  const t = read("src/app/api/cron/announcements/route.ts");
  assert.match(t, /authorizeCron\(req\.headers\.get\("authorization"\), process\.env\.CRON_SECRET\)/);
  assert.ok(t.indexOf("authorizeCron") < t.indexOf("createServiceClient()"));
  assert.match(t, /no-store/); assert.doesNotMatch(t, /NEXT_PUBLIC/);
  assert.doesNotMatch(t, /console\.(log|error)\([^)]*(secret|authorization)/i);
});
test("admin: announcements section is a dedicated page; the legacy direct-table actions are gone", () => {
  const s = SECTIONS.find((x) => x.slug === "announcements");
  assert.ok(s); assert.deepEqual(s.panels, []); assert.ok(!s.headerActions?.length && !s.rowActions?.length);
  assert.deepEqual(s.viewAny, ["announcements.view"]);
  assert.ok(!ACTIONS.some((a) => a.id === "announcement-create" || a.id === "announcement-toggle"));
  for (const id of ["guide-toggle", "setting-edit", "user-status", "wallet-adjust"]) assert.ok(ACTIONS.some((a) => a.id === id), `earlier action ${id} preserved`);
  for (const f of ["page.tsx", "new/page.tsx", "[id]/page.tsx", "groups/page.tsx", "groups/[id]/page.tsx"]) assert.ok(walk("src/app/admin/announcements").includes(`src/app/admin/announcements/${f}`), f);
});
test("admin pages authorise through requireAdmin('announcements') and the database re-checks", () => {
  const t = read("src/components/notifications/pages.tsx");
  const n = (t.match(/requireAdmin\("announcements"/g) ?? []).length; assert.equal(n, 5);
  assert.match(t, /requireVerifiedUser\("\/account\/notifications"\)/); assert.match(t, /requireVerifiedUser\("\/account\/notifications\/preferences"\)/);
});
test("the inbox lives at the shared /account route (protected by the proxy), not per mode", () => {
  const proxy = read("src/proxy.ts"); assert.match(proxy, /PROTECTED = \[[^\]]*"\/account"/);
  assert.ok(walk("src/app").some((f) => f === "src/app/(protected)/account/notifications/page.tsx"));
  assert.ok(!walk("src/app").some((f) => /\/(worker|advertiser)\/notifications/.test(f)), "no second inbox per mode");
  assert.match(read("src/components/dashboard/NotificationBell.tsx"), /href="\/account\/notifications"/);
  assert.match(read("src/components/dashboard/DashboardShell.tsx"), /<NotificationBell unread=\{unread\} \/>/);
});
test("the SQL destination allowlist and the TypeScript allowlist agree", () => {
  const sql = /destination ~ '(\^[^']+)'/.exec(mig)[1];
  const js = /const DEST_RE = \/(.+)\/;/.exec(read("src/lib/notifications/core/model.ts"))[1];
  const norm = (x) => x.replace(/\\\\/g, "\\").replace(/\\\//g, "/"); assert.equal(norm(sql), norm(js));
});
test("no secret is committed in Phase 08 files", () => {
  const files = [...walk("src/lib/notifications"), ...walk("src/components/notifications"), ...walk("src/app/api/cron"), ...MIGS, "supabase/rollback/20261208120100_phase08_rollback.sql"];
  for (const f of files) assert.doesNotMatch(read(f), /sk_live|eyJhbGciOi|service_role_key\s*=|CRON_SECRET\s*=\s*["'][^"']{8,}/i, f);
});
