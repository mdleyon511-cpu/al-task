import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateUserSettings, formatInTimeZone, isSupportedTimeZone } from "../../src/lib/settings/core.ts";
import { saveUserSettingsFlow } from "../../src/lib/settings/flows.ts";

const USER = "11111111-1111-4111-8111-111111111111";
const VALID = { preferredLanguage: "bn", timeZone: "Asia/Dhaka", defaultPanel: "advertiser", reducedMotion: "on" };
function deps(impl = async () => ({ data: null, error: null }), extra = {}) {
  const calls = [];
  return {
    calls,
    user: { id: USER, emailConfirmed: true },
    limiter: { hit: () => ({ ok: true, retryAfterSec: 0 }) },
    ip: null,
    client: { rpc: async (fn, args) => { calls.push({ fn, args }); return impl(fn, args); } },
    ...extra,
  };
}
const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("settings validation accepts the supported account preferences only", () => {
  const checked = validateUserSettings(VALID);
  assert.deepEqual(checked.errors, {});
  assert.deepEqual(checked.value, {
    preferredLanguage: "bn",
    timeZone: "Asia/Dhaka",
    defaultPanel: "advertiser",
    reducedMotion: true,
  });
  assert.equal(isSupportedTimeZone("Asia/Dhaka"), true);
  assert.equal(isSupportedTimeZone("Mars/Olympus"), false);
});

test("settings validation rejects unsupported values before any RPC is called", () => {
  const checked = validateUserSettings({
    preferredLanguage: "fr",
    timeZone: "Mars/Olympus",
    defaultPanel: "admin",
    reducedMotion: "on",
  });
  assert.equal(checked.value, null);
  assert.deepEqual(Object.keys(checked.errors).sort(), ["defaultPanel", "preferredLanguage", "timeZone"]);
});

test("unchecked reduced-motion preference is saved as false", () => {
  const checked = validateUserSettings({
    preferredLanguage: "en",
    timeZone: "UTC",
    defaultPanel: "worker",
  });
  assert.equal(checked.value?.reducedMotion, false);
});

test("time-zone formatter applies the selected zone and safely falls back to UTC", () => {
  const stamp = "2026-12-01T10:00:00.000Z";
  assert.match(formatInTimeZone(stamp, "Asia/Dhaka"), /16:00/);
  assert.match(formatInTimeZone(stamp, "UTC"), /10:00/);
  assert.match(formatInTimeZone(stamp, "Mars/Olympus"), /10:00/);
  assert.equal(formatInTimeZone("not-a-date", "UTC"), "Date unavailable");
});

test("settings flow refuses missing or unverified sessions before database access", async () => {
  const unauth = deps(undefined, { user: null });
  assert.equal((await saveUserSettingsFlow(unauth, VALID)).status, "error");
  assert.equal(unauth.calls.length, 0);
  const unverified = deps(undefined, { user: { id: USER, emailConfirmed: false } });
  assert.equal((await saveUserSettingsFlow(unverified, VALID)).status, "error");
  assert.equal(unverified.calls.length, 0);
});

test("settings flow validates input and sends no caller-controlled user id", async () => {
  const invalid = deps();
  assert.equal((await saveUserSettingsFlow(invalid, { ...VALID, defaultPanel: "admin" })).status, "error");
  assert.equal(invalid.calls.length, 0);

  const d = deps();
  const result = await saveUserSettingsFlow(d, VALID);
  assert.equal(result.status, "success");
  assert.deepEqual(d.calls, [{
    fn: "save_my_settings",
    args: {
      p_preferred_language: "bn",
      p_time_zone: "Asia/Dhaka",
      p_default_panel: "advertiser",
      p_reduced_motion: true,
    },
  }]);
  assert.equal("p_user_id" in d.calls[0].args, false);
});

test("settings flow maps database failures to safe fixed messages", async () => {
  const known = deps(async () => ({ data: null, error: { message: "invalid_settings", code: "23514" } }));
  assert.match((await saveUserSettingsFlow(known, VALID)).message, /not supported/);
  const unknown = deps(async () => ({ data: null, error: { message: "relation secret_table leaked" } }));
  const result = await saveUserSettingsFlow(unknown, VALID);
  assert.equal(result.status, "error");
  assert.doesNotMatch(result.message, /secret_table|relation/);
});

test("database settings use owner RLS and an invoker RPC with no user-id argument", () => {
  const sql = read("supabase/migrations/20261219100000_phase11_user_settings.sql");
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /user_preferences_select_own[\s\S]*?user_id = \(select auth\.uid\(\)\)/);
  assert.match(sql, /user_preferences_insert_own[\s\S]*?with check \(user_id = \(select auth\.uid\(\)\)\)/);
  assert.match(sql, /security invoker[\s\S]*?set search_path = ''/i);
  assert.match(sql, /v_uid uuid := \(select auth\.uid\(\)\)/);
  assert.match(sql, /revoke all on function public\.save_my_settings\(text, text, text, boolean\)[\s\S]*?from public, anon, authenticated, service_role/i);
  assert.doesNotMatch(sql, /p_user_id/);
});

test("settings route is protected and reduced-motion/time-zone choices are actually applied", () => {
  const page = read("src/app/(protected)/account/settings/page.tsx");
  const action = read("src/app/(protected)/account/settings/actions.ts");
  const layout = read("src/app/layout.tsx");
  const notifications = read("src/components/notifications/pages.tsx");
  const item = read("src/components/notifications/NotificationForms.tsx");
  assert.match(page, /requireVerifiedUser\("\/account\/settings"\)/);
  assert.match(action, /sessionDeps\(\)/);
  assert.match(action, /saveUserSettingsFlow\(base, raw\)/);
  assert.match(layout, /al-task-reduced-motion/);
  assert.match(notifications, /user_preferences/);
  assert.match(item, /formatInTimeZone/);
});
