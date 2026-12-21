import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_WEBSITE_SETTINGS,
  readWebsiteSettings,
  safeWebsiteHref,
  WEBSITE_SETTING_KEYS,
} from "../../src/lib/settings/website.ts";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("website configuration uses six stable, non-overlapping setting keys", () => {
  assert.deepEqual(WEBSITE_SETTING_KEYS, [
    "platform.name",
    "platform.logo_reference",
    "support.information",
    "website.configuration",
    "site.maintenance",
    "public_announcement.settings",
  ]);
  assert.equal(DEFAULT_WEBSITE_SETTINGS.platformName, "AL Task");
  assert.equal(DEFAULT_WEBSITE_SETTINGS.logoReference, "/logos/al-task-logo.png");
  assert.equal(DEFAULT_WEBSITE_SETTINGS.maintenance.enabled, false);
  assert.equal(DEFAULT_WEBSITE_SETTINGS.announcement.enabled, false);
});

test("public reader normalises typed configuration and falls back on malformed values", () => {
  assert.deepEqual(readWebsiteSettings(null), DEFAULT_WEBSITE_SETTINGS);
  const got = readWebsiteSettings([
    { key: "platform.name", value: "A new name" },
    { key: "platform.logo_reference", value: "javascript:alert(1)" },
    { key: "support.information", value: { email: "not-an-email", website: "//evil.example", message: "Support is available." } },
    { key: "website.configuration", value: { description: "A clear public description for the website.", default_language: "xx", time_zone: "Mars/Olympus" } },
    { key: "site.maintenance", value: { enabled: true, message: "Scheduled updates are in progress." } },
    { key: "public_announcement.settings", value: { enabled: true, title: "A notice", message: "A short public message.", link_label: "Help", link_url: "https://example.com/help" } },
  ]);
  assert.equal(got.platformName, "A new name");
  assert.equal(got.logoReference, DEFAULT_WEBSITE_SETTINGS.logoReference);
  assert.equal(got.support.email, "");
  assert.equal(got.support.website, "");
  assert.equal(got.website.defaultLanguage, "en");
  assert.equal(got.website.timeZone, "UTC");
  assert.equal(got.maintenance.enabled, true);
  assert.equal(got.announcement.linkUrl, "https://example.com/help");
});

test("public links allow same-site paths and HTTPS only", () => {
  assert.equal(safeWebsiteHref("/account/help"), "/account/help");
  assert.equal(safeWebsiteHref("https://support.example.com/contact"), "https://support.example.com/contact");
  assert.equal(safeWebsiteHref(" https://example.com\n"), "https://example.com");
  for (const value of ["javascript:alert(1)", "//evil.example", "http://example.com", "/../admin", "/a/../../secret"]) {
    assert.equal(safeWebsiteHref(value), "", String(value));
  }
});

test("website settings are applied to metadata, document language, footer and announcement", () => {
  const layout = read("src/app/layout.tsx");
  const chrome = read("src/components/site/PublicSiteChrome.tsx");
  assert.match(layout, /export const metadata/);

  assert.match(layout, /displayPreferences\.language/);
  assert.match(layout, /displayPreferences\.timeZone/);
  assert.match(layout, /loadPublicWebsiteSettings/);
  assert.match(layout, /PublicSiteAnnouncement/);
  assert.match(layout, /PublicSiteFooter/);
  assert.match(layout, /loadDocumentPreferences/);
  assert.match(layout, /PublicSiteAnnouncement/);
  assert.match(layout, /PublicSiteFooter/);
  assert.match(layout, /displayPreferences\.timeZone/);
  assert.match(chrome, /settings\.platformName/);
  assert.match(chrome, /settings\.logoReference/);
  assert.match(chrome, /settings\.support/);
  assert.match(chrome, /settings\.announcement/);
  assert.match(chrome, /noopener noreferrer nofollow/);
});

test("maintenance mode keeps admin, authentication, recovery and cron routes available", () => {
  const proxy = read("src/proxy.ts");
  assert.match(proxy, /MAINTENANCE_BYPASS/);
  for (const route of ["/admin", "/login", "/signup", "/forgot-password", "/reset-password", "/resend-confirmation", "/auth", "/maintenance", "/api/cron", "/api/captcha"]) {
    assert.ok(proxy.includes(route), route);
  }
  assert.match(proxy, /pathname\.startsWith\("\/api\/"\)/);
  assert.match(proxy, /status:\s*503/);
  assert.match(proxy, /Retry-After/);
  assert.match(proxy, /redirect\("\/maintenance"\)/);
});

test("saved account language/time-zone preferences override website defaults", () => {
  const preferences = read("src/lib/settings/public.ts");
  assert.match(preferences, /profiles"\)\.select\("preferred_language"\)/);
  assert.match(preferences, /user_preferences"\)\.select\("time_zone"\)/);
  assert.match(preferences, /defaults\.defaultLanguage/);
  assert.match(preferences, /defaults\.timeZone/);
});

test("public settings reader uses the request session and filters out private keys", () => {
  const source = read("src/lib/settings/public.ts");
  assert.match(source, /createSupabaseServerClient/);
  assert.match(source, /\.eq\("is_public", true\)/);
  assert.match(source, /\.in\("key", \[\.\.\.WEBSITE_SETTING_KEYS\]\)/);
  assert.match(source, /DEFAULT_WEBSITE_SETTINGS/);
  assert.match(source, /cache\(async/);
});


test("Phase 14.1 migration keeps direct settings writes closed and uses a guarded atomic RPC", () => {
  const migration = read("supabase/migrations/20261221120000_phase14_1_website_settings.sql");
  assert.match(migration, /revoke insert, update, delete on public\.site_settings from authenticated/i);
  assert.match(migration, /create policy site_settings_anon_public_read[\s\S]*?using \(is_public\)/i);
  assert.match(migration, /create or replace function public\.admin_save_website_configuration[\s\S]*?security invoker/i);
  assert.match(migration, /create or replace function private\.write_website_configuration[\s\S]*?security definer[\s\S]*?set search_path = ''/i);
  assert.match(migration, /private\.has_admin_permission\('settings\.manage'\)/);
  assert.match(migration, /auth\.uid\(\)/);
  assert.match(migration, /create trigger site_settings_audit[\s\S]*?private\.audit_site_settings_change/);
  assert.doesNotMatch(migration, /insert into public\.admin_user_roles|insert into auth\.users/i);
  assert.doesNotMatch(migration, /\bdrop table\b|\btruncate\b/i);
});
