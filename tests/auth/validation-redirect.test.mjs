import test from "node:test";
import assert from "node:assert/strict";
import { validateEmail, validatePassword, validateSignup, validateLogin, validateReset, validateProfile, profileCompletion, PROFILE_COLUMNS } from "../../src/lib/auth/core/validation.ts";
import { safeNextPath } from "../../src/lib/auth/core/redirect.ts";

test("invalid email rejected, valid accepted", () => {
  for (const bad of ["", "abc", "a@b", "a b@c.com", "@c.com", 5, null]) assert.ok(validateEmail(bad), String(bad));
  assert.equal(validateEmail(" User@Example.com "), null);
});

test("weak passwords rejected", () => {
  assert.ok(validatePassword("short1"));
  assert.ok(validatePassword("alllettersonly"));
  assert.ok(validatePassword("12345678"));
  assert.ok(validatePassword("a1".repeat(40)));
  assert.equal(validatePassword("goodpass123"), null);
});

test("signup: confirm password must match", () => {
  const e = validateSignup({ email: "a@b.co", password: "goodpass123", confirmPassword: "goodpass124" });
  assert.deepEqual(Object.keys(e), ["confirmPassword"]);
  assert.deepEqual(validateSignup({ email: "a@b.co", password: "goodpass123", confirmPassword: "goodpass123" }), {});
});

test("login / reset validation", () => {
  assert.ok(validateLogin({ email: "x", password: "" }).email);
  assert.ok(validateLogin({ email: "a@b.co", password: "" }).password);
  assert.deepEqual(validateLogin({ email: "a@b.co", password: "x" }), {});
  assert.ok(validateReset({ password: "goodpass123", confirmPassword: "nope" }).confirmPassword);
});

test("safeNextPath blocks open redirects", () => {
  const bad = ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)", "/account/../..//evil", "%2F%2Fevil.com", "/%2F/evil.com", "/login", "/api/x", "/accountx", "", null, undefined, "/account\n", "/profile%0d%0aX", "/" + "a".repeat(300), "/http://evil.com"];
  for (const b of bad) assert.equal(safeNextPath(b), "/account", String(b));
  assert.equal(safeNextPath("/profile/setup"), "/profile/setup");
  assert.equal(safeNextPath("/account?x=1"), "/account?x=1");
  assert.equal(safeNextPath("/nope", "/profile"), "/profile");
});

test("profile validation mirrors DB constraints", () => {
  const today = new Date("2026-11-09T00:00:00Z");
  const r = validateProfile({ username: "ab", country_code: "bdx", gender: "robot", date_of_birth: "2099-01-01", preferred_language: "EN!", hobby: "x".repeat(200) }, today);
  for (const k of ["username", "country_code", "gender", "date_of_birth", "preferred_language", "hobby"]) assert.ok(r.errors[k], k);
  assert.ok(validateProfile({ date_of_birth: "2020-02-31" }, today).errors.date_of_birth);
  const ok = validateProfile({ username: "Leyon_01", country_code: "bd", gender: "male", date_of_birth: "1990-05-06", preferred_language: "bn", city: "  Dhaka  " }, today);
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.value.country_code, "BD");
  assert.equal(ok.value.city, "Dhaka");
  assert.equal(ok.value.country, null); // empty -> null
});

test("partial profile allowed; language defaults to en", () => {
  const r = validateProfile({});
  assert.deepEqual(r.errors, {});
  assert.equal(r.value.preferred_language, "en");
  assert.equal(r.value.username, null);
});

test("profile payload exposes only allow-listed columns (no role/status/id)", () => {
  const r = validateProfile({ username: "abc", role: "admin", account_status: "active", id: "x", is_admin: true });
  assert.deepEqual(Object.keys(r.value).sort(), [...PROFILE_COLUMNS].sort());
  for (const forbidden of ["id", "account_status", "role", "is_admin", "avatar_url"]) assert.ok(!(forbidden in r.value));
});

test("completion indicator", () => {
  assert.equal(profileCompletion(null).filled, 0);
  const full = Object.fromEntries(PROFILE_COLUMNS.map((c) => [c, "x"]));
  assert.equal(profileCompletion(full).percent, 100);
  assert.equal(profileCompletion({ username: "a", preferred_language: "en" }).filled, 2);
});
