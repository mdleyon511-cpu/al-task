import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSmtpEnvironment } from "../../src/lib/email/core/config.ts";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const goodEnv = {
  SMTP_HOST: "smtp.example.com",
  SMTP_PORT: "587",
  SMTP_USER: "smtp-login",
  SMTP_PASSWORD: "do-not-expose-this-secret",
  SMTP_FROM_EMAIL: "no-reply@example.com",
  SMTP_FROM_NAME: "AL Task",
};

test("SMTP parser reports missing server variables without exposing any credential", () => {
  const parsed = parseSmtpEnvironment({});
  assert.equal(parsed.config, null);
  assert.deepEqual(parsed.status.missing.sort(), [
    "SMTP_FROM_EMAIL", "SMTP_FROM_NAME", "SMTP_HOST", "SMTP_PASSWORD", "SMTP_PORT", "SMTP_USER",
  ]);
  assert.equal(JSON.stringify(parsed.status).includes("do-not-expose-this-secret"), false);
});

test("SMTP parser accepts authenticated TLS configuration on supported ports", () => {
  for (const port of ["465", "587"]) {
    const parsed = parseSmtpEnvironment({ ...goodEnv, SMTP_PORT: port });
    assert.ok(parsed.config);
    assert.equal(parsed.status.configured, true);
    assert.equal(parsed.config.port, Number(port));
    assert.equal(parsed.status.fromEmail, "no-reply@example.com");
    assert.equal(JSON.stringify(parsed.status).includes(goodEnv.SMTP_PASSWORD), false);
    assert.equal(JSON.stringify(parsed.status).includes(goodEnv.SMTP_USER), false);
  }
});

test("SMTP parser rejects non-TLS ports, invalid hosts and malformed sender addresses", () => {
  assert.ok(parseSmtpEnvironment({ ...goodEnv, SMTP_PORT: "25" }).status.invalid.includes("SMTP_PORT"));
  assert.ok(parseSmtpEnvironment({ ...goodEnv, SMTP_HOST: "smtp.example.com\r\nX-Test: x" }).status.invalid.includes("SMTP_HOST"));
  assert.ok(parseSmtpEnvironment({ ...goodEnv, SMTP_FROM_EMAIL: "not-an-email" }).status.invalid.includes("SMTP_FROM_EMAIL"));
  assert.ok(parseSmtpEnvironment({ ...goodEnv, SMTP_FROM_NAME: "AL Task\r\nBcc:someone@example.com" }).status.invalid.includes("SMTP_FROM_NAME"));
  assert.equal(parseSmtpEnvironment({ ...goodEnv, SMTP_PASSWORD: "   " }).status.configured, false);
});

test("SMTP admin section is guarded by its dedicated permission and remains a separate section", () => {
  const sections = read("src/lib/admin/core/sections.ts");
  const page = read("src/components/phase06/SectionView.tsx");
  assert.match(sections, /id: "email-infrastructure", slug: "email-infrastructure"/);
  assert.match(sections, /viewAny: \["email\.smtp_manage"\]/);
  assert.match(page, /sec\.id === "email-infrastructure"/);
  assert.match(page, /getSmtpPublicStatus\(\)/);
});

test("SMTP API requires same-origin action, a verified user and database-loaded permission", () => {
  const route = read("src/app/api/admin/email/smtp-test/route.ts");
  assert.match(route, /request\.headers\.get\("origin"\)/);
  assert.match(route, /x-al-task-action/);
  assert.match(route, /supabase\.auth\.getUser\(\)/);
  assert.match(route, /user\.email_confirmed_at/);
  assert.match(route, /loadAdminPermissions\(supabase, user\.id\)/);
  assert.match(route, /permissions\.has\("email\.smtp_manage"\)/);
  assert.match(route, /supabase\.rpc\("admin_claim_smtp_test"\)/);
  assert.match(route, /sendSmtpTestEmail\(user\.email\)/);
  assert.doesNotMatch(route, /request\.json|body\.email|body\.to/);
});

test("SMTP adapter enforces TLS, verification and bounded connection timeouts without logging credentials", () => {
  const adapter = read("src/lib/email/smtp.ts");
  assert.match(adapter, /secure: config\.port === 465/);
  assert.match(adapter, /requireTLS: config\.port === 587/);
  assert.match(adapter, /minVersion: "TLSv1\.2"/);
  assert.match(adapter, /rejectUnauthorized: true/);
  assert.match(adapter, /connectionTimeout: 8_000/);
  assert.match(adapter, /await transporter\.verify\(\)/);
  assert.match(adapter, /transporter\.close\(\)/);
  assert.doesNotMatch(adapter, /console\.(log|error|warn)/);
});

test("SMTP credentials are server-side environment variables and are not added to website settings", () => {
  const env = read(".env.example");
  const panel = read("src/components/phase15/EmailInfrastructurePanel.tsx");
  const migration = read("supabase/migrations/20261222170000_phase15_1_email_smtp_foundation.sql");
  for (const key of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM_EMAIL", "SMTP_FROM_NAME"]) {
    assert.match(env, new RegExp("^" + key + "=", "m"));
    assert.ok(!key.startsWith("NEXT_PUBLIC_"));
  }
  assert.match(panel, /never stored in the database or sent to the browser/);
  assert.doesNotMatch(migration, /smtp_(host|user|pass|password)|SMTP_PASSWORD/i);
});

test("cooldown is atomic, five minutes, private and Super Admin-only", () => {
  const migration = read("supabase/migrations/20261222170000_phase15_1_email_smtp_foundation.sql");
  assert.match(migration, /where r\.code = 'super_admin'/);
  assert.match(migration, /delete from public\.admin_role_permissions[\s\S]*?r\.code <> 'super_admin'/);
  assert.match(migration, /private\.require_admin_permission\('email\.smtp_manage'\)/);
  assert.match(migration, /on conflict \(admin_user_id\) do update/);
  assert.match(migration, /interval '5 minutes'/);
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/i);
  assert.match(migration, /security invoker[\s\S]*?set search_path = ''/i);
  assert.match(migration, /revoke all on table private\.admin_email_smtp_test_limits from public, anon, authenticated, service_role/i);
});

test("email infrastructure documentation keeps Supabase Auth SMTP separate from app SMTP", () => {
  const docs = read("docs/phase-15.1-email-smtp-foundation.md");
  assert.match(docs, /Supabase Auth SMTP/i);
  assert.match(docs, /separate/i);
  assert.match(docs, /SMTP_PASSWORD/);
  assert.match(docs, /SPF/);
  assert.match(docs, /Phase 14/);
});
