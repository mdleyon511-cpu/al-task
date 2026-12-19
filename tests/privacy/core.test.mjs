import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_PRIVACY_PREFERENCES,
  normalisePrivacyPreferences,
  validatePrivacyPreferences,
} from "../../src/lib/privacy/core.ts";
import { savePrivacyPreferencesFlow } from "../../src/lib/privacy/flows.ts";

const USER = "11111111-1111-4111-8111-111111111111";
const VALID = {
  profileVisibility: "members",
  showCountryCity: "on",
  showOccupation: "",
  showHobby: "on",
  showPrimaryDevice: "",
};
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

test("privacy validation accepts supported visibility and explicit sharing choices", () => {
  const checked = validatePrivacyPreferences(VALID);
  assert.deepEqual(checked.errors, {});
  assert.deepEqual(checked.value, {
    profileVisibility: "members", showCountryCity: true, showOccupation: false, showHobby: true, showPrimaryDevice: false,
  });
});
test("privacy validation rejects unsupported visibility choices", () => {
  const checked = validatePrivacyPreferences({ ...VALID, profileVisibility: "public" });
  assert.equal(checked.value, null);
  assert.deepEqual(checked.errors, { profileVisibility: "Choose a supported profile visibility option." });
});
test("unchecked or absent sharing fields are stored as false", () => {
  const checked = validatePrivacyPreferences({ profileVisibility: "private" });
  assert.deepEqual(checked.value, DEFAULT_PRIVACY_PREFERENCES);
});
test("database row normalisation defaults malformed data to private", () => {
  assert.deepEqual(normalisePrivacyPreferences(null), DEFAULT_PRIVACY_PREFERENCES);
  assert.deepEqual(normalisePrivacyPreferences({
    profile_visibility: "public", show_country_city: "true", show_occupation: true, show_hobby: 1, show_primary_device: false,
  }), {
    profileVisibility: "private", showCountryCity: false, showOccupation: true, showHobby: false, showPrimaryDevice: false,
  });
});
test("privacy flow sends only allow-listed preferences and ignores caller user ids", async () => {
  const d = deps();
  const result = await savePrivacyPreferencesFlow(d, { ...VALID, userId: "22222222-2222-4222-8222-222222222222" });
  assert.equal(result.status, "success");
  assert.deepEqual(d.calls, [{
    fn: "save_my_privacy_preferences",
    args: {
      p_profile_visibility: "members", p_show_country_city: true, p_show_occupation: false, p_show_hobby: true, p_show_primary_device: false,
    },
  }]);
  assert.equal("p_user_id" in d.calls[0].args, false);
});
test("invalid privacy choices are rejected before any database call", async () => {
  const d = deps();
  const result = await savePrivacyPreferencesFlow(d, { ...VALID, profileVisibility: "public" });
  assert.equal(result.status, "error");
  assert.equal(d.calls.length, 0);
});
test("privacy flow maps database errors to fixed user-safe messages", async () => {
  const known = deps(async () => ({ data: null, error: { message: "invalid_privacy_preferences", code: "23514" } }));
  assert.match((await savePrivacyPreferencesFlow(known, VALID)).message, /not supported/);
  const unknown = deps(async () => ({ data: null, error: { message: "internal relation name leaked" } }));
  const result = await savePrivacyPreferencesFlow(unknown, VALID);
  assert.equal(result.status, "error");
  assert.doesNotMatch(result.message, /relation name|internal/);
});
test("privacy flow is rate limited before the database call", async () => {
  const d = deps(undefined, { limiter: { hit: () => ({ ok: false, retryAfterSec: 30 }) } });
  const result = await savePrivacyPreferencesFlow(d, VALID);
  assert.equal(result.status, "error");
  assert.match(result.message, /wait 30 seconds/);
  assert.equal(d.calls.length, 0);
});
test("privacy migration uses SECURITY INVOKER and no public profile grant", () => {
  const sql = read("supabase/migrations/20261219103000_phase11_privacy_preferences.sql");
  assert.match(sql, /security invoker[\s\S]*?set search_path = ''/i);
  assert.match(sql, /v_uid uuid := \(select auth\.uid\(\)\)/);
  assert.match(sql, /revoke all on function public\.save_my_privacy_preferences/);
  assert.match(sql, /grant execute on function public\.save_my_privacy_preferences[\s\S]*?to authenticated/i);
  assert.match(sql, /grant insert \(user_id, profile_visibility, show_country_city/);
  assert.match(sql, /grant update \(profile_visibility, show_country_city/);
  assert.doesNotMatch(sql, /alter table public\.profiles/i);
  assert.doesNotMatch(sql, /create policy/i);
});
test("privacy page is protected and explicitly does not expose profiles", () => {
  const page = read("src/app/(protected)/account/privacy/page.tsx");
  const action = read("src/app/(protected)/account/privacy/actions.ts");
  const form = read("src/components/privacy/UserPrivacyForm.tsx");
  assert.match(page, /requireVerifiedUser\("\\/account\\/privacy"\\)/);
  assert.match(page, /profile pages/);
  assert.match(page, /does not make your profile or details visible/);
  assert.match(action, /sessionDeps\(\)/);
  assert.match(action, /formToRaw\(formData/);
  assert.match(action, /savePrivacyPreferencesFlow\(base, raw\)/);
  assert.match(form, /defaultChecked=\{initial\[field\.name\]\}/);
  assert.match(form, /showCountryCity/);
  assert.match(form, /showOccupation/);
  assert.match(form, /showHobby/);
  assert.match(form, /showPrimaryDevice/);
});
test("privacy settings are linked from account and settings surfaces", () => {
  assert.match(read("src/app/(protected)/account/page.tsx"), /href="\/account\/privacy"/);
  assert.match(read("src/app/(protected)/account/settings/page.tsx"), /href="\/account\/privacy"/);
});
test("database regression test covers defaults and owner boundaries", () => {
  const sql = read("supabase/tests/database/25_phase11_privacy_preferences.test.sql");
  assert.match(sql, /select plan\(21\)/);
  assert.match(sql, /user can only read their own preferences/);
  assert.match(sql, /cross-account update is filtered by owner RLS/);
  assert.match(sql, /anonymous users receive no profile table select grant/);
});
