import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSmtpEnvironment } from "../../src/lib/email/core/config.ts";
import { isSafeRecipientEmail } from "../../src/lib/email/core/address.ts";
import { classifyEmailFailure, isRetryableEmailFailureCode, isSafeEmailFailureCode } from "../../src/lib/email/core/failure.ts";
import { renderNotificationEmail } from "../../src/lib/email/core/notification-template.ts";
import { authorizeCron } from "../../src/lib/notifications/core/cron.ts";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

const fakeSmtpEnv = {
  SMTP_HOST: "smtp.mock.example",
  SMTP_PORT: "587",
  SMTP_USER: "mock-user-not-a-credential",
  SMTP_PASSWORD: "mock-password-not-a-credential",
  SMTP_FROM_EMAIL: "no-reply@example.invalid",
  SMTP_FROM_NAME: "AL Task Test",
};

test("A5.5: SMTP public status exposes connection metadata but never credentials", () => {
  const parsed = parseSmtpEnvironment(fakeSmtpEnv);
  assert.equal(parsed.status.configured, true);
  assert.equal(parsed.config?.port, 587);
  assert.equal(parsed.status.host, "smtp.mock.example");
  assert.equal(parsed.status.fromEmail, "no-reply@example.invalid");
  const exposed = JSON.stringify(parsed.status);
  assert.equal(exposed.includes(fakeSmtpEnv.SMTP_USER), false);
  assert.equal(exposed.includes(fakeSmtpEnv.SMTP_PASSWORD), false);
  assert.deepEqual(parsed.status.missing, []);
  assert.deepEqual(parsed.status.invalid, []);
});

test("A5.5: SMTP accepts only implicit TLS 465 or STARTTLS 587 and rejects malformed settings", () => {
  for (const port of ["465", "587"]) {
    assert.equal(parseSmtpEnvironment({ ...fakeSmtpEnv, SMTP_PORT: port }).status.configured, true);
  }
  for (const port of ["25", "2525", "0", "587\nBcc:x"]) {
    assert.ok(parseSmtpEnvironment({ ...fakeSmtpEnv, SMTP_PORT: port }).status.invalid.includes("SMTP_PORT"));
  }
  assert.ok(parseSmtpEnvironment({ ...fakeSmtpEnv, SMTP_HOST: "smtp.example.invalid\r\nX-Evil: yes" }).status.invalid.includes("SMTP_HOST"));
  assert.ok(parseSmtpEnvironment({ ...fakeSmtpEnv, SMTP_USER: "mock\r\nBcc:x" }).status.invalid.includes("SMTP_USER"));
  assert.equal(parseSmtpEnvironment({ ...fakeSmtpEnv, SMTP_PASSWORD: " " }).status.configured, false);
});

test("A5.5: recipient lookup accepts a plain mailbox and rejects header/control characters", () => {
  for (const value of ["worker@example.invalid", "support+one@example.invalid"]) {
    assert.equal(isSafeRecipientEmail(value), true);
  }
  for (const value of ["bad", "two words@example.invalid", "x@example.invalid\r\nBcc:y@example.invalid", "x@y", "x".repeat(255)+"@example.invalid"]) {
    assert.equal(isSafeRecipientEmail(value), false);
  }
});

test("A5.5: notification mock renders escaped content and only approved internal destinations", () => {
  const rendered = renderNotificationEmail({
    notificationType: "support_reply",
    category: "support_updates",
    title: "Support <ticket>\r\nBcc: nobody@example.invalid",
    message: "Text <script>alert(1)</script> & more",
    destination: "/worker/support/11111111-1111-4111-8111-111111111111",
    siteOrigin: "https://al-task.example",
  });
  assert.doesNotMatch(rendered.subject, /[\r\n]/);
  assert.match(rendered.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(rendered.html, /<script|javascript:|onerror=/i);
  assert.match(rendered.html, /https:\/\/al-task\.example\/worker\/support\//);

  const external = renderNotificationEmail({
    notificationType: "support_reply",
    category: "support_updates",
    title: "External link",
    message: "No external link should be used.",
    destination: "https://attacker.example/",
    siteOrigin: "https://al-task.example",
  });
  assert.doesNotMatch(external.html, /href="https:\/\/attacker\.example/);
  assert.throws(() => renderNotificationEmail({
    notificationType: "support_reply",
    category: "support_updates",
    title: "Bad origin",
    message: "x",
    destination: null,
    siteOrigin: "http://remote.example",
  }), /INVALID_EMAIL_SITE_ORIGIN/);
});

test("A5.5: SMTP transport is server-only, certificate-verified and bounded without debug logging", () => {
  const smtp = read("src/lib/email/smtp.ts");
  assert.match(smtp, /import "server-only"/);
  assert.match(smtp, /secure: config\.port === 465/);
  assert.match(smtp, /requireTLS: config\.port === 587/);
  assert.match(smtp, /minVersion: "TLSv1\.2"/);
  assert.match(smtp, /rejectUnauthorized: true/);
  assert.match(smtp, /connectionTimeout: 8_000/);
  assert.match(smtp, /greetingTimeout: 5_000/);
  assert.match(smtp, /socketTimeout: 10_000/);
  assert.match(smtp, /signal: AbortSignal\.timeout\(15_000\)/);
  assert.match(smtp, /transporter\.close\(\)/);
  assert.doesNotMatch(smtp, /logger:\s*true|debug:\s*true|console\.(log|warn|error)/i);
});

test("A5.5: Admin SMTP test requires same-origin, verified identity, dedicated permission and cooldown", () => {
  const route = read("src/app/api/admin/email/smtp-test/route.ts");
  const origin = route.indexOf('request.headers.get("origin")');
  const sameOrigin = route.indexOf("new URL(origin).origin !== new URL(request.url).origin");
  const user = route.indexOf("supabase.auth.getUser()");
  const verified = route.indexOf("user.email_confirmed_at");
  const permission = route.indexOf('permissions.has("email.smtp_manage")');
  const cooldown = route.indexOf('supabase.rpc("admin_claim_smtp_test")');
  const send = route.indexOf("sendSmtpTestEmail(user.email)");
  assert.ok(origin >= 0 && sameOrigin > origin && user > sameOrigin && verified > user);
  assert.ok(permission > verified && cooldown > permission && send > cooldown);
  assert.doesNotMatch(route, /request\.json|body\.email|body\.to|sendSmtpTestEmail\([^u]/);
  assert.match(route, /Cache-Control/);
});

test("A5.5: SMTP cooldown stays private and only the existing Super Admin role owns the permission", () => {
  const migration = read("supabase/migrations/20261222154443_phase15_1_email_smtp_foundation.sql");
  assert.match(migration, /r\.code = 'super_admin'/);
  assert.match(migration, /r\.code <> 'super_admin'/);
  assert.match(migration, /private\.require_admin_permission\('email\.smtp_manage'\)/);
  assert.match(migration, /interval '5 minutes'/);
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/i);
  assert.match(migration, /security invoker[\s\S]*?set search_path = ''/i);
  assert.match(migration, /revoke all on table private\.admin_email_smtp_test_limits from public, anon, authenticated, service_role/i);
});

test("A5.5: outbox rows remain private and only service-role wrappers can claim or finish", () => {
  const phase153 = read("supabase/migrations/20261223041438_phase15_3_email_outbox_and_events.sql");
  const phase163 = read("supabase/migrations/20261223070424_phase16_3_notification_announcement_email_automation.sql");
  assert.match(phase153, /create table private\.email_outbox/);
  assert.match(phase153, /alter table private\.email_outbox enable row level security/);
  assert.match(phase153, /revoke all on table private\.email_outbox from public,anon,authenticated,service_role/i);
  for (const signature of [
    "public.service_claim_email_outbox_v2",
    "public.service_finish_email_outbox_v2",
  ]) {
    const start = phase163.indexOf("create or replace function " + signature + "(");
    const end = phase163.indexOf("$function$;", start);
    const block = phase163.slice(start, end);
    assert.ok(start >= 0 && end > start, signature);
    assert.match(block, /security invoker/i);
  }
  assert.match(phase163, /grant execute on function public\.service_claim_email_outbox_v2\([^;]+to service_role/i);
  assert.match(phase163, /grant execute on function public\.service_finish_email_outbox_v2\([^;]+to service_role/i);
});

test("A5.5: outbox claim uses SKIP LOCKED, a fencing lease and durable recovery", () => {
  const migration = read("supabase/migrations/20261223070424_phase16_3_notification_announcement_email_automation.sql");
  assert.match(migration, /create or replace function private\.email_outbox_claim_v2/i);
  assert.match(migration, /for update skip locked/i);
  assert.match(migration, /lease_token = gen_random_uuid\(\)/);
  assert.match(migration, /lease_expires_at = clock_timestamp\(\) \+ interval '60 seconds'/);
  assert.match(migration, /durable delayed recovery run is created atomically/i);
  assert.match(migration, /'email-lease:' \|\| v_claim\.claimed_id::text/);
  assert.match(migration, /not private\.notification_enabled\(n\.user_id, n\.category\)/);
});

test("A5.5: retry policy is bounded and excludes authentication/rejected-recipient failures", () => {
  assert.equal(isRetryableEmailFailureCode("smtp_timeout"), true);
  assert.equal(isRetryableEmailFailureCode("smtp_connection_failed"), true);
  assert.equal(isRetryableEmailFailureCode("provider_error"), true);
  assert.equal(isRetryableEmailFailureCode("recipient_lookup_failed"), true);
  assert.equal(isRetryableEmailFailureCode("smtp_auth_failed"), false);
  assert.equal(isRetryableEmailFailureCode("smtp_rejected"), false);
  assert.equal(isRetryableEmailFailureCode("recipient_invalid"), false);
  assert.equal(isSafeEmailFailureCode("smtp_auth_failed"), true);
  assert.equal(isSafeEmailFailureCode("private provider response"), false);
  assert.equal(classifyEmailFailure({ code: "EAUTH", message: "secret text" }), "smtp_auth_failed");

  const migration = read("supabase/migrations/20261223070424_phase16_3_notification_announcement_email_automation.sql");
  assert.match(migration, /max_attempts smallint not null default 3/);
  assert.match(migration, /max_attempts between 1 and 5/);
  assert.match(migration, /attempt_count < v_row\.max_attempts/);
  assert.match(migration, /least\(300, 15 \* power\(2::numeric/);
  assert.match(migration, /invalid_email_retry_policy/);
});

test("A5.5: delivery resolves only verified Auth recipients and never logs provider errors", () => {
  const delivery = read("src/lib/email/delivery.ts");
  const failure = read("src/lib/email/core/failure.ts");
  assert.match(delivery, /import "server-only"/);
  assert.match(delivery, /service\.auth\.admin\.getUserById\(item\.user_id\)/);
  assert.match(delivery, /user\.email_confirmed_at/);
  assert.match(delivery, /isSafeRecipientEmail\(user\.email\)/);
  assert.match(delivery, /sendTransactionalEmail\(\{\.\.\.rendered,\s*to:\s*user\.email\s*\}\)/);
  assert.match(delivery, /p_lease_token: item\.lease_token/);
  assert.doesNotMatch(delivery, /console\.(log|warn|error)/);
  assert.match(failure, /ALLOWED_FAILURE_CODES/);
  assert.doesNotMatch(failure, /error\.message\s*\|\||details\.message/);
});

test("A5.5: email and background-job routes require CRON_SECRET before bounded work", () => {
  const emailRoute = read("src/app/api/cron/email-delivery/route.ts");
  const workerRoute = read("src/app/api/cron/background-jobs/route.ts");
  const auth = read("src/lib/notifications/core/cron.ts");
  assert.match(auth, /secret\.length < 16/);
  assert.match(auth, /timingSafeEqualStr/);
  assert.match(emailRoute, /authorizeCron/);
  assert.ok(emailRoute.indexOf("authorizeCron") < emailRoute.indexOf("processEmailOutbox"));
  assert.match(emailRoute, /processEmailOutbox\(3\)/);
  assert.match(workerRoute, /authorizeCron/);
  assert.ok(workerRoute.indexOf("authorizeCron") < workerRoute.indexOf("processBackgroundJobBatch"));
  assert.match(workerRoute, /processBackgroundJobBatch\(10\)/);
  assert.doesNotMatch(emailRoute + workerRoute, /request\.json|request\.formData|request\.text/);
});

test("A5.5: app SMTP remains separate from Supabase Auth and deployment secrets are server-only", () => {
  const docs = read("docs/phase-15.1-email-smtp-foundation.md");
  const outboxDocs = read("docs/phase-15.3-support-campaign-notification-emails.md");
  const env = read(".env.example");
  assert.match(docs, /Supabase Auth SMTP is separate/i);
  assert.match(docs, /SMTP_PASSWORD/);
  assert.match(outboxDocs, /Auth SMTP are separate/i);
  assert.match(outboxDocs, /schedule is intentionally not added/i);
  for (const key of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM_EMAIL", "SMTP_FROM_NAME", "CRON_SECRET"]) {
    assert.match(env, new RegExp("^" + key + "=", "m"), key);
  }
  assert.doesNotMatch(env, /NEXT_PUBLIC_(?:SMTP|CRON_SECRET)/);
});

test("A5.5: mock validation suite does not execute a live SMTP adapter or publish credentials", () => {
  const workflow = read(".github/workflows/phase-a5.5-email-outbox-mock.yml");
  assert.match(workflow, /permissions:[\s\S]*contents: read/);
  assert.doesNotMatch(workflow, /secrets\./i);
  assert.doesNotMatch(workflow, /SMTP_PASSWORD:|CRON_SECRET:|SUPABASE_SERVICE_ROLE_KEY:/i);
  assert.match(workflow, /npm run qa:phase-a5\.5-email-outbox-mock/);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.scripts["qa:phase-a5.5-email-outbox-mock"], "node --test tests/security/phase-a5.5-email-outbox-mock.test.mjs");
  assert.match(workflow, /tests\/admin\/email-infrastructure\.test\.mjs/);
});
