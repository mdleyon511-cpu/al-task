import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderNotificationEmail } from "../src/lib/email/core/notification-template.ts";
import { classifyEmailFailure } from "../src/lib/email/core/failure.ts";

const read = (path) => readFileSync(path, "utf8");

test("support notifications render a branded, escaped support-specific email", () => {
  const rendered = renderNotificationEmail({
    notificationType: "support_reply",
    category: "support_updates",
    title: "Support <ticket> update",
    message: "A reply says <script>alert(1)</script> & please review.",
    destination: "/worker/support/11111111-1111-4111-8111-111111111111",
    siteOrigin: "https://al-task.example",
  });
  assert.match(rendered.subject, /AL Task/);
  assert.match(rendered.html, /Support desk/);
  assert.ok(rendered.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.doesNotMatch(rendered.html, /<script>|onerror=|javascript:/i);
  assert.ok(rendered.html.includes("https://al-task.example/worker/support/"));
  assert.match(rendered.text, /A reply says <script>/);
});

test("campaign notifications use a campaign-specific template", () => {
  const rendered = renderNotificationEmail({
    notificationType: "campaign_status",
    category: "campaign_updates",
    title: "Campaign completed",
    message: "Campaign ABC-123 is completed.",
    destination: "/advertiser/campaigns/11111111-1111-4111-8111-111111111111",
    siteOrigin: "https://al-task.example",
  });
  assert.match(rendered.html, /Campaign activity/);
  assert.match(rendered.html, /Campaign completed/);
  assert.ok(rendered.html.includes("/advertiser/campaigns/"));
});

test("external, unsafe and protocol-relative notification destinations never become links", () => {
  for (const destination of [
    "https://phishing.example/path",
    "//phishing.example/path",
    "/account/../admin",
    "/admin/users",
    "javascript:alert(1)",
  ]) {
    const rendered = renderNotificationEmail({
      notificationType: "security_event",
      category: "account_security",
      title: "Security update",
      message: "Review account activity.",
      destination,
      siteOrigin: "https://al-task.example",
    });
    assert.ok(!rendered.html.includes('href="https://phishing.example'));
    assert.ok(!rendered.html.includes('href="//phishing.example'));
    assert.ok(!rendered.html.includes("javascript:"));
    assert.doesNotMatch(rendered.html, /View update/);
  }
});

test("subjects strip header injection characters and are bounded", () => {
  const rendered = renderNotificationEmail({
    notificationType: "support_reply",
    category: "support_updates",
    title: "Hello\r\nBcc: somebody@example.com",
    message: "A message",
    destination: null,
    siteOrigin: "https://al-task.example",
  });
  assert.doesNotMatch(rendered.subject, /[\r\n]/);
  assert.ok(rendered.subject.length <= 180);
});

test("email template is self-contained without remote assets or trackers", () => {
  const rendered = renderNotificationEmail({
    notificationType: "task_approved",
    category: "task_updates",
    title: "Task approved",
    message: "Your task was approved.",
    destination: "/worker/my-tasks",
    siteOrigin: "https://al-task.example",
  });
  assert.doesNotMatch(rendered.html, /<script|<img|@import|fonts\.googleapis|pixel|track/i);
  assert.match(rendered.html, /AL TASK/);
  assert.match(rendered.html, /manage your email preferences/);
});

test("SMTP failures map to non-sensitive allow-listed codes", () => {
  assert.equal(classifyEmailFailure({ code: "EAUTH", message: "private credentials" }), "smtp_auth_failed");
  assert.equal(classifyEmailFailure({ code: "ETIMEDOUT" }), "smtp_timeout");
  assert.equal(classifyEmailFailure({ code: "ECONNECTION" }), "smtp_connection_failed");
  assert.equal(classifyEmailFailure({ code: "ERECIPIENT_REJECTED" }), "smtp_rejected");
  assert.equal(classifyEmailFailure(new Error("server response with secret")), "provider_error");
});

test("migration keeps outbox private, queues canonical notifications, and limits worker RPCs", () => {
  const sql = read("supabase/migrations/20261223040700_phase15_3_email_outbox_and_events.sql");
  assert.ok(sql.includes("create table private.email_outbox"));
  assert.ok(sql.includes("alter table private.email_outbox enable row level security"));
  assert.ok(sql.includes("revoke all on table private.email_outbox from public,anon,authenticated,service_role;"));
  assert.match(sql, /for update skip locked/i);
  assert.match(sql, /grant execute on function private\.email_outbox_claim\(integer\) to service_role/i);
  assert.match(sql, /security invoker[\s\S]*?service_claim_email_outbox/i);
  assert.match(sql, /if v_id is not null then[\s\S]*?insert into private\.email_outbox/);
});

test("campaign enum value is added in a transaction separate from the schema migration", () => {
  const sql = read("supabase/migrations/20261223040600_phase15_3_campaign_status_notification_enum.sql");
  const begin = sql.indexOf("begin;");
  const add = sql.indexOf("alter type public.notification_type add value if not exists 'campaign_status';");
  const commit = sql.lastIndexOf("commit;");
  assert.ok(begin >= 0 && add > begin && commit > add);
});

test("support event email filters exclude internal notes, owner actions and the automatic reply transition", () => {
  const sql = read("supabase/migrations/20261223040700_phase15_3_email_outbox_and_events.sql");
  assert.ok(sql.includes("after insert on public.support_tickets"));
  assert.ok(sql.includes("after insert on public.support_ticket_events"));
  assert.ok(sql.includes("new.visibility<>'public'"));
  assert.ok(sql.includes("new.actor_kind='owner'"));
  assert.ok(sql.includes("new.new_value not in ('waiting_for_user','resolved')"));
});

test("email cron authenticates CRON_SECRET before it calls the processor", () => {
  const route = read("src/app/api/cron/email-delivery/route.ts");
  assert.match(route, /authorizeCron\(request\.headers\.get\("authorization"\),\s*process\.env\.CRON_SECRET\)/);
  assert.ok(route.indexOf("authorizeCron") < route.indexOf("processEmailOutbox"));
  assert.match(route, /Cache-Control/);
  assert.doesNotMatch(route, /NEXT_PUBLIC|request\.json/);
});

test("delivery resolves a recipient only from a verified Supabase Auth user", () => {
  const source = read("src/lib/email/delivery.ts");
  assert.match(source, /service\.auth\.admin\.getUserById\(item\.user_id\)/);
  assert.match(source, /user\.email_confirmed_at/);
  assert.match(source, /sendTransactionalEmail\(\{\.\.\.rendered,\s*to:\s*user\.email\s*\}\)/);
  assert.doesNotMatch(source, /console\.(log|error|warn)/);
});
