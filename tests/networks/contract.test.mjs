// Source-level guarantees for the Phase 05 files (static checks): security, purity, scope.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const walk = (d) => (existsSync(d) ? readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }) : []);
const rel = (p) => relative(root, p).split("\\").join("/");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const P5 = [...walk(join(root, "src/lib/networks")), ...walk(join(root, "src/components/networks")), ...walk(join(root, "src/app/(dashboard)/worker/accounts"))].filter((f) => /\.tsx?$/.test(f));
const CORE = P5.filter((f) => rel(f).startsWith("src/lib/networks/core/"));
const MIGRATION = join(root, "supabase/migrations/20261117120000_phase05_network_account_management.sql");
const ROLLBACK = join(root, "supabase/rollback/20261117120000_phase05_rollback.sql");

test("scope: the expected Phase 05 source files exist", () => {
  for (const f of ["src/lib/networks/core/catalog.ts", "src/lib/networks/core/validation.ts", "src/lib/networks/core/status.ts", "src/lib/networks/core/model.ts", "src/lib/networks/core/data.ts", "src/lib/networks/core/flows.ts", "src/lib/networks/actions.ts", "src/components/networks/AddAccountView.tsx", "src/components/networks/LinkDialog.tsx", "src/components/networks/UnlinkDialog.tsx", "src/components/networks/DetailsDialog.tsx", "src/components/networks/Modal.tsx", "src/app/(dashboard)/worker/accounts/page.tsx", "src/app/(dashboard)/worker/accounts/loading.tsx"]) assert.ok(existsSync(join(root, f)), f);
});
test("core modules are framework-free (no next / react / supabase imports) so tests and Campaign Creation can reuse them", () => {
  for (const f of CORE) assert.doesNotMatch(strip(readFileSync(f, "utf8")), /from\s+["'](next|react|react-dom|@supabase)[^"']*["']/, rel(f));
});
test("no service_role, secret keys, or admin client anywhere in Phase 05 source", () => {
  for (const f of P5) assert.doesNotMatch(strip(readFileSync(f, "utf8")), /service_role|SERVICE_ROLE|SUPABASE_SECRET|createClient\(|admin-client|serviceRole/i, rel(f));
});
test("no credential collection: no password / OTP / cookie / token inputs in Phase 05 UI", () => {
  for (const f of P5.filter((x) => x.endsWith(".tsx"))) {
    const s = strip(readFileSync(f, "utf8"));
    assert.doesNotMatch(s, /type=["']password["']|autoComplete=["'](current-password|new-password|one-time-code)["']|name=["'](password|otp|cookie|token|session|recovery)/i, rel(f));
  }
});
test("no dangerous rendering or storage: dangerouslySetInnerHTML, innerHTML, eval, localStorage, document.cookie", () => {
  for (const f of P5) assert.doesNotMatch(strip(readFileSync(f, "utf8")), /dangerouslySetInnerHTML|innerHTML|\beval\(|new Function\(|localStorage|sessionStorage|document\.cookie/, rel(f));
});
test("no emoji in Phase 05 source (logos are image files, not emoji)", () => {
  for (const f of P5) assert.doesNotMatch(readFileSync(f, "utf8"), /\p{Extended_Pictographic}/u, rel(f));
});
test("Server Actions: 'use server' file, user from the session (getUser), form read through an allow-list, no browser user id / role", () => {
  const raw = readFileSync(join(root, "src/lib/networks/actions.ts"), "utf8"); const s = strip(raw);
  assert.match(raw, /^"use server";/);
  assert.match(s, /supabase\.auth\.getUser\(\)/);
  assert.match(s, /for \(const key of \["networkSlug", "username", "url", "confirmPhoto", "confirmPublic", "accountId", "confirm"\]\)/);
  assert.doesNotMatch(s, /formData\.get\(["'](user_?id|role|status|networkId)/i);
  const exported = [...s.matchAll(/export\s+(async\s+function|function|const|let|class)\s+(\w+)/g)].map((m) => m[1] + " " + m[2]);
  assert.deepEqual(exported.sort(), ["async function linkAccountAction", "async function unlinkAccountAction"]);
  assert.match(s, /revalidatePath\("\/worker\/accounts"\)/);
});
test("page and loaders: owner id from requireMode (session), reads go through the user's client; no insert/update/delete/upsert from the browser path", () => {
  const page = strip(readFileSync(join(root, "src/app/(dashboard)/worker/accounts/page.tsx"), "utf8"));
  assert.match(page, /requireMode\("worker"/);
  for (const f of P5) assert.doesNotMatch(strip(readFileSync(f, "utf8")), /\.(insert|update|upsert|delete)\(/, rel(f));
  const flows = strip(readFileSync(join(root, "src/lib/networks/core/flows.ts"), "utf8"));
  assert.deepEqual([...flows.matchAll(/rpc\("([a-z_]+)"/g)].map((m) => m[1]).sort(), ["submit_network_account", "unlink_network_account"]);
});
test("client components do not import server-only modules; only the Server Actions file is imported from the dialogs", () => {
  for (const f of P5.filter((x) => x.includes("components/networks"))) {
    const s = strip(readFileSync(f, "utf8"));
    assert.doesNotMatch(s, /lib\/auth\/(supabase|session|limiter)|lib\/dashboard\/(access|core\/data)|server-only|core\/data/, rel(f));
  }
});
test("out-of-scope features are not present (tasks, campaigns, wallet, payments, withdrawals, notifications UI)", () => {
  for (const f of P5) {
    // catalog.ts lists GitHub's own "notifications" page among its reserved application routes: that is data, not a feature.
    const words = rel(f).endsWith("core/catalog.ts") ? "" : "|notifications";
    assert.doesNotMatch(strip(readFileSync(f, "utf8")), new RegExp("create_deposit_request|request_withdrawal|reserve_task|submit_task|create_campaign|wallet_transactions|payment_methods" + words, "i"), rel(f));
  }
});
test("migration: new file only, SECURITY DEFINER functions pin search_path, history table is RLS-protected and read-only for workers", () => {
  const sql = readFileSync(MIGRATION, "utf8");
  for (const m of sql.matchAll(/create (?:or replace )?function ([\w.]+)\([\s\S]*?\$\$;/g)) { if (/security definer/.test(m[0])) assert.match(m[0], /set search_path = ''/, m[1]); }
  assert.match(sql, /alter table public\.network_account_events enable row level security/);
  assert.doesNotMatch(sql, /grant (insert|update|delete|all)[^;]*network_account_events[^;]*to (authenticated|anon)/i);
  assert.doesNotMatch(sql, /grant select \([^)]*actor_id[^)]*\)[^;]*to authenticated/i, "actor_id (admin identity) is not readable by workers");
  assert.doesNotMatch(sql, /drop table|truncate table|delete from public\.(user_network_accounts|networks)|alter type/i);
  assert.match(sql, /revoke select on table public\.network_account_verification_requests from public, anon, authenticated/);
  const grant = /grant select \(([^)]*)\)\s+on public\.network_account_verification_requests to authenticated/.exec(sql);
  assert.ok(grant, "safe-column grant present");
  for (const bad of ["review_note", "reviewed_by", "code_hash"]) assert.ok(!grant[1].includes(bad), bad + " must not be granted to workers");
  assert.match(sql, /revoke all on table public\.network_account_events from public, anon, authenticated/);
  assert.match(sql, /actor_id\s+uuid references public\.profiles \(id\) on delete restrict/);
  assert.ok(!/actor_id[^\n]*on delete set null/.test(sql), "actor FK must not be SET NULL (it would UPDATE an append-only row)");
  assert.match(sql, /function public\.admin_list_network_account_verifications/);
  assert.match(sql, /function public\.admin_list_network_account_events/);
  assert.match(sql, /require_admin_permission\('verification\.view'\)/);
  assert.match(sql, /admin_set_network_account_status[\s\S]*require_admin_permission\('verification\.review'\)/);
  assert.match(sql, /cannot_review_own_request/);
});
test("migration: has a rollback file that only touches Phase 05 objects", () => {
  assert.ok(existsSync(ROLLBACK));
  const r = readFileSync(ROLLBACK, "utf8");
  assert.deepEqual([...r.matchAll(/drop table[^;]*;/gi)].map((m) => m[0]), ["drop table if exists public.network_account_events;"]);
  assert.doesNotMatch(r, /truncate|delete from|alter type|drop schema/i);
});
