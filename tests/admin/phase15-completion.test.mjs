import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isSafeRecipientEmail } from "../../src/lib/email/core/address.ts";
import { renderNotificationEmail } from "../../src/lib/email/core/notification-template.ts";
import { classifyEmailFailure, isSafeEmailFailureCode } from "../../src/lib/email/core/failure.ts";
import { ADAPTERS } from "../../src/lib/verification/core/adapters.ts";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");

test("Phase 15.1–15.5 has one documented, complete handover", () => {
  for (const path of [
    "docs/phase-15.1-email-smtp-foundation.md",
    "docs/phase-15.2-authentication-security-emails.md",
    "docs/phase-15.3-support-campaign-notification-emails.md",
    "docs/phase-15.4-integration-management.md",
    "docs/phase-15.5-final-integration-closure.md",
  ]) assert.ok(read(path).length > 500, path);

  const final = read("docs/phase-15.5-final-integration-closure.md");
  assert.match(final, /Verification snapshot/);
  assert.match(final, /Controlled end-to-end acceptance sequence/);
  assert.match(final, /Production delivery is considered owner-verified only after/i);
  assert.match(final, /Phase 16 boundary/);
  assert.match(final, /No new SQL migration is needed/);
});

test("recipient validation accepts normal mailboxes and rejects malformed or injected addresses", () => {
  for (const address of [
    "name@example.com",
    "name+tag@example.co.uk",
    "first.last@Sub.Example.ORG",
  ]) assert.equal(isSafeRecipientEmail(address), true, address);

  for (const address of [
    "",
    "plain-address",
    "name@localhost",
    "name @example.com",
    " name@example.com",
    "name@example.com\r\nBcc:attacker@example.com",
    "name@example",
    123,
    null,
  ]) assert.equal(isSafeRecipientEmail(address), false, String(address));

  assert.equal(isSafeRecipientEmail("a".repeat(250) + "@x.io"), false);
  const delivery = read("src/lib/email/delivery.ts");
  assert.match(delivery, /isSafeRecipientEmail\(user\.email\)/);
});

test("required environment variables are documented without committing secret values", () => {
  const env = read(".env.example");
  const required = [
    "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM_EMAIL",
    "CRON_SECRET", "YOUTUBE_API_KEY", "GITHUB_TOKEN",
  ];
  for (const key of required) {
    const line = env.split(/\r?\n/).find((item) => item.startsWith(key + "="));
    assert.ok(line, key + " must be declared");
    assert.equal(line.slice(key.length + 1), "", key + " must not contain a committed secret");
  }
  assert.match(env, /SMTP_FROM_NAME=AL Task/);
  assert.match(env, /These variables do NOT configure Supabase Auth SMTP/);
});

test("application SMTP remains server-only and uses strict TLS with bounded transport timeouts", () => {
  const smtp = read("src/lib/email/smtp.ts");
  assert.match(smtp, /^import ["']server-only["'];/);
  assert.match(smtp, /secure: config\.port === 465/);
  assert.match(smtp, /requireTLS: config\.port === 587/);
  assert.match(smtp, /minVersion: "TLSv1\.2"/);
  assert.match(smtp, /rejectUnauthorized: true/);
  assert.match(smtp, /connectionTimeout: 8_000/);
  assert.match(smtp, /greetingTimeout: 5_000/);
  assert.match(smtp, /socketTimeout: 10_000/);
  assert.match(smtp, /AbortSignal\.timeout\(15_000\)/);
  assert.match(smtp, /await transporter\.verify\(\)/);
  assert.match(smtp, /transporter\.close\(\)/);
  assert.doesNotMatch(smtp, /console\.(log|error|warn)/);
});

test("Auth confirmation and recovery stay OTP-based, time-limited and separate from app SMTP", () => {
  const config = read("supabase/config.toml");
  const confirmation = read("supabase/templates/confirmation.html");
  const recovery = read("supabase/templates/recovery.html");
  const authDocs = read("docs/phase-15.2-authentication-security-emails.md");

  assert.match(config, /enable_confirmations = true/);
  assert.match(config, /max_frequency = "60s"/);
  assert.match(config, /otp_length = 6/);
  assert.match(config, /otp_expiry = 600/);
  assert.match(confirmation, /\{\{ \.Token \}\}/);
  assert.match(confirmation, /\/confirm-signup/);
  assert.match(recovery, /\{\{ \.Token \}\}/);
  assert.match(recovery, /\/recover-password/);
  assert.doesNotMatch(confirmation + recovery, /\{\{ \.ConfirmationURL \}\}/);
  assert.match(authDocs, /Supabase Auth remains authoritative/i);
  assert.match(authDocs, /separate/i);
});

test("transactional email resolves recipients from verified Auth records and never trusts the cron caller", () => {
  const delivery = read("src/lib/email/delivery.ts");
  const route = read("src/app/api/cron/email-delivery/route.ts");
  const migration = read("supabase/migrations/20261223041438_phase15_3_email_outbox_and_events.sql");

  assert.match(delivery, /^import ["']server-only["'];/);
  assert.match(delivery, /service\.auth\.admin\.getUserById\(item\.user_id\)/);
  assert.match(delivery, /user\.email_confirmed_at/);
  assert.match(delivery, /sendTransactionalEmail\(\{\.\.\.rendered,\s*to:\s*user\.email\s*\}\)/);
  assert.match(delivery, /Math\.min\(\s*Math\.max\(\s*Math\.trunc\(batch\)\s*\|\|\s*3,\s*1\s*\),\s*3\s*\)/);
  assert.match(delivery, /isSafeRecipientEmail\(user\.email\)/);
  assert.doesNotMatch(delivery, /console\.(log|error|warn)/);

  assert.match(route, /authorizeCron\(request\.headers\.get\("authorization"\),\s*process\.env\.CRON_SECRET\)/);
  assert.ok(route.indexOf("authorizeCron") < route.indexOf("processEmailOutbox"));
  assert.match(route, /Cache-Control/);
  assert.doesNotMatch(route, /request\.json|request\.text|request\.formData/);

  assert.match(migration, /create table private\.email_outbox/);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /for update skip locked/i);
  assert.match(migration, /least\(greatest\(coalesce\(p_batch,3\),1\),3\)/);
  assert.match(migration, /grant execute on function private\.email_outbox_claim\(integer\) to service_role/i);
  assert.match(migration, /grant execute on function public\.service_claim_email_outbox\(integer\) to service_role/i);
  assert.match(migration, /on conflict\(notification_id\) do nothing/i);
});

test("failure states use opaque allow-listed codes and notification content is safely rendered", () => {
  assert.equal(classifyEmailFailure({ code: "EAUTH", message: "private smtp password" }), "smtp_auth_failed");
  assert.equal(classifyEmailFailure({ code: "ETIMEDOUT" }), "smtp_timeout");
  assert.equal(classifyEmailFailure(new Error("private provider response")), "provider_error");
  for (const code of ["smtp_auth_failed", "smtp_timeout", "provider_error", "recipient_lookup_failed"]) {
    assert.equal(isSafeEmailFailureCode(code), true);
  }
  for (const code of ["smtp password=secret", "https://provider.test/?token=x", "token", ""]) {
    assert.equal(isSafeEmailFailureCode(code), false);
  }

  const rendered = renderNotificationEmail({
    notificationType: "support_reply",
    category: "support_updates",
    title: "Ticket <urgent>\r\nBcc: attacker@example.com",
    message: "Please review <script>alert(1)</script> & confirm.",
    destination: "https://outside.example/collect",
    siteOrigin: "https://al-task.example",
  });
  assert.doesNotMatch(rendered.subject, /[\r\n]/);
  assert.ok(rendered.subject.length <= 180);
  assert.ok(rendered.html.includes("&lt;script&gt;"));
  assert.doesNotMatch(rendered.html, /<script>|javascript:/i);
  assert.doesNotMatch(rendered.html, /href="https:\/\/outside\.example/i);
});

test("external verification uses only approved official API adapters", () => {
  assert.deepEqual(Object.keys(ADAPTERS).sort(), ["bluesky", "github", "youtube"]);
  const adapters = read("src/lib/verification/core/adapters.ts");
  const capability = read("src/lib/verification/core/capability.ts");
  const health = read("src/lib/integrations/health.ts");
  const trxPrice = read("src/lib/integrations/core/trx-price.ts");
  const panel = read("src/components/phase15/IntegrationManagementPanel.tsx");

  assert.match(adapters, /redirect: "error"/);
  assert.match(adapters, /timeoutMs \?\? 4_000/);
  assert.match(adapters, /attempt <= 2/);
  assert.match(capability, /slug: "telegram", \.\.\.MANUAL\(/);
  assert.match(health, /https:\/\/public\.api\.bsky\.app/);
  assert.match(health, /https:\/\/api\.github\.com\/rate_limit/);
  assert.match(health, /https:\/\/www\.googleapis\.com\/youtube\/v3\/channels/);
  assert.match(trxPrice, /https:\/\/api\.coingecko\.com\/api\/v3\/simple\/price/);
  assert.match(health, /^import ["']server-only["'];/);
  assert.doesNotMatch(panel, /process\.env|SUPABASE_SERVICE_ROLE_KEY|SMTP_PASSWORD|GITHUB_TOKEN|YOUTUBE_API_KEY|CRON_SECRET/);
});

test("integration health endpoint is read-only, same-origin and permission-gated", () => {
  const route = read("src/app/api/admin/integrations/health/route.ts");
  assert.match(route, /request\.headers\.get\("origin"\)/);
  assert.match(route, /new URL\(origin\)\.origin !== new URL\(request\.url\)\.origin/);
  assert.match(route, /supabase\.auth\.getUser\(\)/);
  assert.match(route, /user\.email_confirmed_at/);
  assert.match(route, /loadAdminPermissions\(supabase, user\.id\)/);
  assert.match(route, /permissions\.has\("email\.smtp_manage"\)/);
  assert.match(route, /limiter\.hit\("integration-health:" \+ user\.id, 3, 5 \* 60_000\)/);
  assert.doesNotMatch(route, /request\.json|request\.text/);
  assert.match(read("src/lib/admin/core/sections.ts"), /id: "integrations", slug: "integrations"/);
});

test("the final handover is honest about SMTP acceptance, scheduler and Phase 16 responsibilities", () => {
  const final = read("docs/phase-15.5-final-integration-closure.md");
  assert.match(final, /SMTP server accepted the message/i);
  assert.match(final, /does not guarantee inbox placement/i);
  assert.match(final, /scheduler is deliberately \*\*not\*\* committed/i);
  assert.match(final, /Automatic retry, stale processing recovery, dead-letter operations and delivery analytics remain Phase 16/);
  assert.match(final, /zero rows in pending, processing, failed, sent and skipped/);
});
