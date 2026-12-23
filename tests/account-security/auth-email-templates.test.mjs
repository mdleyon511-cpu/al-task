import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const templatePath = (name) => "supabase/templates/" + name + ".html";

const authTemplates = [
  ["confirmation", "auth.email.template.confirmation"],
  ["recovery", "auth.email.template.recovery"],
  ["email_change", "auth.email.template.email_change"],
];

const notificationTemplates = [
  ["password_changed_notification", "password_changed", []],
  ["email_changed_notification", "email_changed", [".OldEmail", ".Email"]],
  ["phone_changed_notification", "phone_changed", [".OldPhone", ".Phone"]],
  ["identity_linked_notification", "identity_linked", [".Provider", ".Email"]],
  ["identity_unlinked_notification", "identity_unlinked", [".Provider", ".Email"]],
  ["mfa_factor_enrolled_notification", "mfa_factor_enrolled", [".FactorType"]],
  ["mfa_factor_unenrolled_notification", "mfa_factor_unenrolled", [".FactorType"]],
];

test("local Supabase Auth requires email confirmation and uses a deliberate cooldown", () => {
  const config = read("supabase/config.toml");
  assert.match(config, /^\s*enable_confirmations = true\s*$/m);
  assert.match(config, /^\s*max_frequency = "1m"\s*$/m);
  assert.match(config, /additional_redirect_urls = \["http:\/\/localhost:3000\/\*\*", "http:\/\/127\.0\.0\.1:3000\/\*\*"\]/);
  assert.doesNotMatch(config, /^\s*#\s*\[auth\.email\.template\./m);
});

test("signup, recovery and email-change templates are configured and keep Supabase-issued links", () => {
  const config = read("supabase/config.toml");
  for (const [name, section] of authTemplates) {
    const path = templatePath(name);
    assert.ok(existsSync(resolve(root, path)), path + " exists");
    assert.ok(config.includes("[" + section + "]"), section + " is configured");
    assert.ok(config.includes('content_path = "./' + path + '"'), section + " points at " + path);
    const html = read(path);
    assert.match(html, /AL TASK/);
    assert.match(html, /href="\{\{ \.ConfirmationURL \}\}"/, name + " uses the Supabase confirmation URL");
    assert.doesNotMatch(html, /\{\{\s*\.Token\s*\}\}/, name + " does not expose an OTP in the link template");
    assert.doesNotMatch(html, /\{\{\s*\.TokenHash\s*\}\}/, name + " does not build its own verification URL");
  }
  assert.match(read(templatePath("email_change")), /\{\{ \.NewEmail \}\}/);
});

test("all seven account-security notifications are enabled and mapped to branded templates", () => {
  const config = read("supabase/config.toml");
  for (const [file, notification, variables] of notificationTemplates) {
    const path = templatePath(file);
    assert.ok(existsSync(resolve(root, path)), path + " exists");
    const section = "[auth.email.notification." + notification + "]";
    assert.ok(config.includes(section), section + " exists");
    const start = config.indexOf(section);
    const next = config.indexOf("\n[", start + section.length);
    const block = config.slice(start, next < 0 ? undefined : next);
    assert.match(block, /^\[auth\.email\.notification\.[a-z_]+\]\nenabled = true/m, notification + " is enabled");
    assert.ok(block.includes('content_path = "./' + path + '"'), notification + " uses " + path);
    const html = read(path);
    assert.match(html, /AL TASK/);
    for (const variable of variables) assert.ok(html.includes("{{ " + variable + " }}"), file + " includes " + variable);
    assert.match(html, /\{\{ \.SiteURL \}\}\/forgot-password/);
  }
});

test("email templates are self-contained, responsive and do not fetch remote assets or run scripts", () => {
  const names = authTemplates.map(([name]) => name).concat(notificationTemplates.map(([name]) => name));
  for (const name of names) {
    const html = read(templatePath(name));
    assert.match(html, /^<!doctype html>/i, name);
    assert.match(html, /name="viewport"/, name);
    assert.match(html, /role="presentation"/, name);
    assert.match(html, /#111827/, name);
    assert.match(html, /#4f46e5/, name);
    assert.doesNotMatch(html, /<script\b|<img\b|https?:\/\//i, name + " has no scripts, external images or remote assets");
  }
});

test("the application keeps fixed same-origin auth callbacks and the existing server-side confirmation exchange", () => {
  const actions = read("src/app/(auth)/actions.ts");
  const callback = read("src/app/auth/confirm/route.ts");
  const flows = read("src/lib/auth/core/flows.ts");
  const tick = String.fromCharCode(96);
  const siteExpr = String.fromCharCode(36) + "{site}";

  assert.ok(actions.includes("emailRedirectTo: " + tick + siteExpr + "/auth/confirm?next=/profile/setup" + tick));
  assert.ok(actions.includes("redirectTo: " + tick + siteExpr + "/auth/confirm?next=/reset-password" + tick));
  assert.match(callback, /confirmFlow\(client/);
  assert.match(flows, /exchangeCodeForSession\(code\)/);
  assert.match(flows, /verifyOtp\(\{ token_hash: tokenHash, type \}\)/);
  assert.match(flows, /type === "recovery" \? "\/reset-password"/);
  assert.match(flows, /safeNextPath\(p\.next, "\/profile\/setup"\)/);
});

test("hosted setup guide explicitly separates Auth templates and Auth SMTP from the app SMTP transport", () => {
  const guide = read("docs/phase-15.2-auth-account-security-emails.md");
  assert.match(guide, /Dashboard.*Email Templates/s);
  assert.match(guide, /Auth SMTP/i);
  assert.match(guide, /SMTP_HOST/);
  assert.match(guide, /NEXT_PUBLIC_SITE_URL/);
  assert.match(guide, /Redirect URLs allow-list/i);
  assert.match(guide, /click tracking/i);
  assert.match(guide, /not.*automatically/i);
});
