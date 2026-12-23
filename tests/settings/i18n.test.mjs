import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  adminNavigationLabel,
  navigationLabel,
  resolveLocale,
  translate,
} from "../../src/lib/i18n/core.ts";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("account language preference wins over the browser cookie and website default", () => {
  assert.equal(resolveLocale("bn", "en", "en"), "bn");
  assert.equal(resolveLocale("en", "bn", "bn"), "en");
});

test("a signed-out browser choice wins over the website default", () => {
  assert.equal(resolveLocale(null, "bn", "en"), "bn");
  assert.equal(resolveLocale(undefined, "en", "bn"), "en");
});

test("unsupported stored language values safely fall back to the website default", () => {
  assert.equal(resolveLocale("fr", "xx", "bn"), "bn");
  assert.equal(resolveLocale(null, null, "en"), "en");
});

test("shared language controls and dashboard navigation are translated", () => {
  assert.equal(translate("bn", "language"), "ভাষা");
  assert.equal(translate("bn", "menu"), "মেনু");
  assert.equal(translate("bn", "saveLanguage"), "সংরক্ষণ");
  assert.equal(navigationLabel("bn", "worker", "find-tasks", "Find Tasks"), "কাজ খুঁজুন");
  assert.equal(navigationLabel("bn", "advertiser", "campaigns", "Campaigns"), "ক্যাম্পেইন");
  assert.equal(navigationLabel("en", "worker", "find-tasks", "Find Tasks"), "Find Tasks");
});

test("Admin menu labels cover all currently approved sections and preserve permission-filtered items", () => {
  const labels = [
    ["dashboard", "Admin Dashboard"], ["users", "User Management"],
    ["account-verification", "Account Verification"], ["advertisers", "Advertiser Management"],
    ["networks", "Network Management"], ["services", "Service Management"],
    ["campaigns", "Campaign Management"], ["task-review", "Task Review"],
    ["task-reports", "Task Reports"], ["pro-campaigns", "Pro Campaigns"],
    ["add-funds", "Add Funds"], ["withdrawals", "Withdrawals"],
    ["wallet-management", "Wallet Management"], ["reward-commission", "Reward & Commission"],
    ["support-tickets", "Support Tickets"], ["announcements", "Announcements"],
    ["guides", "Guides"], ["al-task-rules", "AL Task Rules"],
    ["analytics-revenue", "Analytics & Revenue"], ["notification-management", "Notification Management"],
    ["website-settings", "Website Settings"], ["admin-security", "Admin Security & Activity Logs"],
    ["email-infrastructure", "Email Infrastructure"], ["integrations", "Integration Health"],
    ["background-jobs", "Background Jobs & Recovery"],
  ];
  for (const [slug, fallback] of labels) {
    const translated = adminNavigationLabel("bn", slug, fallback);
    assert.notEqual(translated, fallback, slug);
    assert.ok(translated.length > 0, slug);
  }
});

test("locale provider keeps document language in sync without forcing the root layout dynamic", () => {
  const provider = read("src/components/i18n/LocaleProvider.tsx");
  const layout = read("src/app/layout.tsx");
  assert.match(provider, /document\.documentElement\.lang = locale/);
  assert.match(layout, /<LocaleProvider\s+locale=\{displayPreferences\.language\}/);
  assert.match(layout, /saveLanguageAction=\{updatePreferredLanguageAction\}/);
  assert.match(layout, /<html lang="en"/);
  assert.match(layout, /<div\s+lang=\{displayPreferences\.language\}/);
});

test("language preference uses the existing account setting RPC and secure browser cookie", () => {
  const actions = read("src/app/(protected)/account/settings/actions.ts");
  const preferences = read("src/lib/settings/public.ts");
  assert.match(actions, /saveUserSettingsFlow\(base, raw\)/);
  assert.match(actions, /al-task-language/);
  assert.match(actions, /httpOnly:\s*true/);
  assert.match(actions, /sameSite:\s*"lax"/);
  assert.match(preferences, /resolveLocale\(/);
  assert.match(preferences, /cookieStore\.get\("al-task-language"\)/);
  assert.match(preferences, /catch\s*\{\s*return \{ language: resolveLocale\(/);
  assert.match(preferences, /preferred_language/);
});

test("public, Worker, Advertiser and Admin shells expose the shared language control", () => {
  const footer = read("src/components/site/PublicSiteChrome.tsx");
  const dashboard = read("src/components/dashboard/DashboardShell.tsx");
  const admin = read("src/components/phase06/AdminView.tsx");
  const sidebar = read("src/components/dashboard/SidebarNav.tsx");
  const mobile = read("src/components/dashboard/MobileNav.tsx");
  assert.match(footer, /LanguageSwitcher/);
  assert.match(dashboard, /LanguageSwitcher/);
  assert.match(admin, /LanguageSwitcher/);
  assert.match(sidebar, /navigationLabel/);
  const switcher = read("src/components/i18n/LanguageSwitcher.tsx");
  assert.match(switcher, /useId/);
  assert.match(switcher, /htmlFor=\{inputId\}/);
  assert.match(mobile, /translate\(locale, "menu"\)/);
});
