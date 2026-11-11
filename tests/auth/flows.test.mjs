import test from "node:test";
import assert from "node:assert/strict";
import { signUpFlow, loginFlow, forgotPasswordFlow, resendConfirmationFlow, resetPasswordFlow, confirmFlow, updateProfileFlow, sanitiseSavedValues, LOGIN_ERROR } from "../../src/lib/auth/core/flows.ts";
import { mockAuth, freshLimiter, okCaptcha, badCaptcha } from "./helpers.mjs";

const good = { email: "New@Example.com", password: "goodpass123", confirmPassword: "goodpass123", captcha: "5" };
const base = (client, extra = {}) => ({ client, verifyCaptcha: okCaptcha, limiter: freshLimiter(), ip: "1.1.1.1", emailRedirectTo: "http://localhost:3000/auth/confirm", ...extra });

// ---------------------------------------------------------------- signup
test("signup success: pending-confirmation message, no session claim, email normalised", async () => {
  const { client, calls } = mockAuth();
  const r = await signUpFlow(base(client), good);
  assert.equal(r.status, "success");
  assert.match(r.message, /Check your email/i);
  assert.equal(r.redirectTo, undefined);
  assert.equal(calls[0].args[0].email, "new@example.com");
});

test("signup never sends user metadata, roles or admin flags to Supabase", async () => {
  const { client, calls } = mockAuth();
  await signUpFlow(base(client), { ...good, role: "admin", is_admin: "true", data: { role: "admin" } });
  const arg = calls[0].args[0];
  assert.deepEqual(Object.keys(arg).sort(), ["email", "options", "password"]);
  assert.deepEqual(Object.keys(arg.options), ["emailRedirectTo"]);
  assert.ok(!JSON.stringify(arg).includes("admin"));
});

test("signup validation errors do not call Supabase or consume captcha", async () => {
  const { client, calls } = mockAuth();
  let captchaCalls = 0;
  const deps = base(client, { verifyCaptcha: () => { captchaCalls++; return { ok: true }; } });
  for (const bad of [{ ...good, email: "nope" }, { ...good, password: "short" }, { ...good, confirmPassword: "different1" }]) {
    const r = await signUpFlow(deps, bad);
    assert.equal(r.status, "error");
    assert.ok(Object.keys(r.fieldErrors).length);
  }
  assert.equal(calls.length, 0);
  assert.equal(captchaCalls, 0);
});

test("signup: store-full ('unavailable') CAPTCHA fails closed with a service message", async () => {
  const { client, calls } = mockAuth();
  const r = await signUpFlow(base(client, { verifyCaptcha: badCaptcha("unavailable") }), good);
  assert.equal(r.status, "error");
  assert.match(r.message, /temporarily unavailable/);
  assert.equal(calls.length, 0);
});

test("signup without a trusted IP still works and is limited per address", async () => {
  const { client } = mockAuth();
  const deps = base(client, { ip: null });
  for (let i = 0; i < 3; i++) assert.equal((await signUpFlow(deps, good)).status, "success");
  assert.match((await signUpFlow(deps, good)).message, /Too many attempts/);
});

test("signup wrong / expired captcha blocks Supabase call and requests a new challenge", async () => {
  for (const reason of ["wrong", "expired", "missing", "replayed", "malformed"]) {
    const { client, calls } = mockAuth();
    const r = await signUpFlow(base(client, { verifyCaptcha: badCaptcha(reason) }), good);
    assert.equal(r.status, "error");
    assert.ok(r.fieldErrors.captcha);
    assert.equal(r.refreshCaptcha, true);
    assert.equal(calls.length, 0, reason);
  }
});

test("signup: weak_password from Supabase maps to a field error; rate limit is generic", async () => {
  let m = mockAuth({ signUp: { data: { session: null, user: null }, error: { code: "weak_password", message: "x", status: 422 } } });
  assert.ok((await signUpFlow(base(m.client), good)).fieldErrors.password);
  m = mockAuth({ signUp: { data: { session: null, user: null }, error: { code: "over_email_send_rate_limit", message: "x", status: 429 } } });
  assert.match((await signUpFlow(base(m.client), good)).message, /Too many/);
  m = mockAuth({ signUp: { data: { session: null, user: null }, error: { message: "internal details", status: 500 } } });
  const r = await signUpFlow(base(m.client), good);
  assert.ok(!r.message.includes("internal details"));
});

test("signup with unexpected immediate session is not described as 'check your email'", async () => {
  const m = mockAuth({ signUp: { data: { session: { access_token: "x" }, user: { id: "u" } }, error: null } });
  const r = await signUpFlow(base(m.client), good);
  assert.ok(!/check your email/i.test(r.message));
  assert.equal(r.redirectTo, "/profile/setup");
});

test("signup is rate limited per IP", async () => {
  const { client } = mockAuth();
  const deps = base(client);
  for (let i = 0; i < 5; i++) await signUpFlow(deps, good);
  const r = await signUpFlow(deps, good);
  assert.equal(r.status, "error");
  assert.match(r.message, /Too many attempts/);
});

// ----------------------------------------------------------------- login
test("login success redirects to a safe path; unsafe next falls back", async () => {
  const { client } = mockAuth();
  const d = { client, limiter: freshLimiter(), ip: "2.2.2.2" };
  assert.equal((await loginFlow(d, { email: "a@b.co", password: "x" }, "/profile")).redirectTo, "/profile");
  assert.equal((await loginFlow(d, { email: "a@b.co", password: "x" }, "https://evil.com")).redirectTo, "/account");
  assert.equal((await loginFlow(d, { email: "a@b.co", password: "x" }, "//evil.com")).redirectTo, "/account");
});

test("login: invalid password, unknown email and UNCONFIRMED email give the identical generic response", async () => {
  const codes = [
    { code: "invalid_credentials", message: "Invalid login credentials", status: 400 },
    { code: "email_not_confirmed", message: "Email not confirmed", status: 400 },
    { code: "user_not_found", message: "User not found", status: 400 },
    { message: "unexpected", status: 500 },
  ];
  const results = [];
  for (const [i, error] of codes.entries()) {
    const m = mockAuth({ signInWithPassword: { data: {}, error } });
    results.push(await loginFlow({ client: m.client, limiter: freshLimiter(), ip: `3.3.3.${i}` }, { email: `u${i}@x.co`, password: "pw" }));
  }
  for (const r of results) assert.deepEqual(r, results[0]);
  assert.equal(results[0].message, LOGIN_ERROR);
  assert.ok(!/not confirmed|unconfirmed|not verified|exist|not found/i.test(results[0].message.replace("confirm your email first", "")));
});

test("login: validation errors short-circuit before Supabase", async () => {
  const m = mockAuth();
  const d = { client: m.client, limiter: freshLimiter(), ip: "4.4.4.4" };
  const v = await loginFlow(d, { email: "bad", password: "" });
  assert.ok(v.fieldErrors.email && v.fieldErrors.password);
  assert.equal(m.calls.length, 0);
});

test("login works without a trusted client IP (per-address limit still applies)", async () => {
  const m = mockAuth();
  const d = { client: m.client, limiter: freshLimiter(), ip: null };
  for (let i = 0; i < 10; i++) assert.equal((await loginFlow(d, { email: "a@b.co", password: "x" })).status, "success");
  assert.match((await loginFlow(d, { email: "a@b.co", password: "x" })).message, /Too many attempts/);
  assert.equal((await loginFlow(d, { email: "other@b.co", password: "x" })).status, "success");
});

test("login is rate limited", async () => {
  const { client } = mockAuth();
  const d = { client, limiter: freshLimiter(), ip: "5.5.5.5" };
  for (let i = 0; i < 10; i++) await loginFlow(d, { email: "a@b.co", password: "x" });
  assert.match((await loginFlow(d, { email: "a@b.co", password: "x" })).message, /Too many attempts/);
});

// ------------------------------------------------- resend confirmation
test("resend confirmation: neutral response whether or not the address exists; errors hidden", async () => {
  const ok = mockAuth();
  const bad = mockAuth({ resend: { data: null, error: { message: "User not found", status: 400 } } });
  const a = await resendConfirmationFlow({ client: ok.client, limiter: freshLimiter(), ip: "1.1.1.9", emailRedirectTo: "http://x/auth/confirm" }, { email: "real@x.co" });
  const b = await resendConfirmationFlow({ client: bad.client, limiter: freshLimiter(), ip: "1.1.1.8", emailRedirectTo: "http://x/auth/confirm" }, { email: "ghost@x.co" });
  assert.deepEqual(a, b);
  assert.equal(a.status, "success");
  assert.deepEqual(ok.calls[0].args[0], { type: "signup", email: "real@x.co", options: { emailRedirectTo: "http://x/auth/confirm" } });
});

test("resend confirmation: per-address cooldown, IP limit, validation", async () => {
  const m = mockAuth();
  const d = { client: m.client, limiter: freshLimiter(), ip: "1.1.1.7", emailRedirectTo: "http://x" };
  await resendConfirmationFlow(d, { email: "a@b.co" });
  assert.equal((await resendConfirmationFlow(d, { email: "A@b.co" })).status, "success");
  assert.equal(m.calls.length, 1); // second request answered neutrally without contacting Supabase
  assert.ok((await resendConfirmationFlow(d, { email: "nope" })).fieldErrors.email);
  for (let i = 0; i < 5; i++) await resendConfirmationFlow(d, { email: `u${i}@b.co` });
  assert.equal((await resendConfirmationFlow(d, { email: "z@b.co" })).status, "error");
});

// ------------------------------------------------------- forgot / reset
test("forgot password: same neutral response for any address, errors hidden", async () => {
  const ok = mockAuth();
  const fail = mockAuth({ resetPasswordForEmail: { data: null, error: { message: "User not found", status: 400 } } });
  const a = await forgotPasswordFlow({ client: ok.client, limiter: freshLimiter(), ip: "6.6.6.6", redirectTo: "http://x/auth/confirm" }, { email: "real@x.co" });
  const b = await forgotPasswordFlow({ client: fail.client, limiter: freshLimiter(), ip: "6.6.6.7", redirectTo: "http://x/auth/confirm" }, { email: "ghost@x.co" });
  assert.deepEqual(a, b);
  assert.equal(a.status, "success");
  assert.equal(a.cooldownSec, 60);
});

test("forgot password: per-address cooldown skips Supabase; invalid email rejected", async () => {
  const m = mockAuth();
  const d = { client: m.client, limiter: freshLimiter(), ip: "7.7.7.7", redirectTo: "http://x" };
  await forgotPasswordFlow(d, { email: "a@b.co" });
  const again = await forgotPasswordFlow(d, { email: "A@b.co" });
  assert.equal(again.status, "success");
  assert.equal(m.calls.length, 1);
  assert.ok((await forgotPasswordFlow(d, { email: "nope" })).fieldErrors.email);
});

test("forgot password: IP rate limit", async () => {
  const m = mockAuth();
  const d = { client: m.client, limiter: freshLimiter(), ip: "8.8.8.8", redirectTo: "http://x" };
  for (let i = 0; i < 5; i++) await forgotPasswordFlow(d, { email: `u${i}@b.co` });
  assert.equal((await forgotPasswordFlow(d, { email: "z@b.co" })).status, "error");
});

test("reset password: needs recovery session, validates, updates, signs out", async () => {
  const noSession = mockAuth({ getUser: { data: { user: null }, error: { message: "no session" } } });
  const r0 = await resetPasswordFlow({ client: noSession.client, limiter: freshLimiter(), ip: "9.9.9.9" }, { password: "goodpass123", confirmPassword: "goodpass123" });
  assert.match(r0.message, /invalid or has expired/);
  assert.ok(!noSession.calls.some((c) => c.name === "updateUser"));

  const m = mockAuth();
  const d = { client: m.client, limiter: freshLimiter(), ip: "9.9.9.8" };
  assert.ok((await resetPasswordFlow(d, { password: "goodpass123", confirmPassword: "x" })).fieldErrors.confirmPassword);
  assert.ok((await resetPasswordFlow(d, { password: "weak", confirmPassword: "weak" })).fieldErrors.password);
  const ok = await resetPasswordFlow(d, { password: "goodpass123", confirmPassword: "goodpass123" });
  assert.equal(ok.redirectTo, "/login?notice=password-updated");
  assert.deepEqual(m.calls.map((c) => c.name), ["getUser", "updateUser", "signOut"]);
});

test("reset password: Supabase weak/same password errors map to fields; updateUser failure is generic", async () => {
  let m = mockAuth({ updateUser: { data: null, error: { code: "weak_password", message: "x" } } });
  const dep = (c) => ({ client: c, limiter: freshLimiter(), ip: "10.0.0.1" });
  const input = { password: "goodpass123", confirmPassword: "goodpass123" };
  assert.ok((await resetPasswordFlow(dep(m.client), input)).fieldErrors.password);
  m = mockAuth({ updateUser: { data: null, error: { code: "same_password", message: "x" } } });
  assert.ok((await resetPasswordFlow(dep(m.client), input)).fieldErrors.password);
  m = mockAuth({ updateUser: { data: null, error: { message: "jwt expired" } } });
  const r = await resetPasswordFlow(dep(m.client), input);
  assert.ok(!r.message.includes("jwt"));
});

// ---------------------------------------------------------------- confirm
test("confirm: valid token_hash verifies and redirects safely", async () => {
  const m = mockAuth();
  const r = await confirmFlow(m.client, { token_hash: "abcDEF1234567890", type: "email", next: "/profile/setup" });
  assert.deepEqual(r, { ok: true, redirectTo: "/profile/setup" });
  assert.deepEqual(m.calls[0].args[0], { token_hash: "abcDEF1234567890", type: "email" });
});

test("confirm: open-redirect attempts fall back to /profile/setup", async () => {
  for (const next of ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:1"]) {
    const m = mockAuth();
    const r = await confirmFlow(m.client, { token_hash: "abcDEF1234567890", type: "signup", next });
    assert.equal(r.redirectTo, "/profile/setup", next);
  }
});

test("confirm: recovery always goes to /reset-password regardless of next", async () => {
  const r = await confirmFlow(mockAuth().client, { token_hash: "abcDEF1234567890", type: "recovery", next: "https://evil.com" });
  assert.equal(r.redirectTo, "/reset-password");
});

test("confirm: expired/invalid token rejected; malformed input never reaches Supabase", async () => {
  const bad = mockAuth({ verifyOtp: { data: null, error: { message: "Token has expired or is invalid" } } });
  assert.deepEqual(await confirmFlow(bad.client, { token_hash: "abcDEF1234567890", type: "email" }), { ok: false, reason: "expired" });
  const m = mockAuth();
  for (const p of [{}, { token_hash: "short", type: "email" }, { token_hash: "abc!!def1234567890", type: "email" }, { token_hash: "abcDEF1234567890", type: "magiclink" }, { token_hash: "abcDEF1234567890" }, { code: "a b" }]) {
    assert.equal((await confirmFlow(m.client, p)).ok, false, JSON.stringify(p));
  }
  assert.equal(m.calls.length, 0);
});

test("confirm: PKCE code exchange; failure rejected", async () => {
  const m = mockAuth();
  const r = await confirmFlow(m.client, { code: "abcdef12-3456", next: "/reset-password" });
  assert.equal(r.redirectTo, "/reset-password");
  const f = mockAuth({ exchangeCodeForSession: { data: null, error: { message: "bad" } } });
  assert.equal((await confirmFlow(f.client, { code: "abcdef12-3456" })).reason, "expired");
});

// ---------------------------------------------------------------- profile
function profileClient(result, spy = {}) {
  return {
    from(table) {
      spy.table = table;
      return { update(values) { spy.values = values; spy.calls = (spy.calls ?? 0) + 1; return { eq(col, val) { spy.eq = [col, val]; return { select() { return { maybeSingle: async () => result }; } }; } }; } };
    },
  };
}
const pd = (client, over = {}) => ({ client, userId: "user-1", emailConfirmed: true, limiter: freshLimiter(), ip: "1.2.3.4", today: new Date("2026-11-09T00:00:00Z"), ...over });
const OK = { data: { id: "user-1" }, error: null };

test("profile update sends only allow-listed columns, addressed by the authenticated user id", async () => {
  const spy = {};
  const r = await updateProfileFlow(pd(profileClient(OK, spy)), { username: "leyon_1", account_status: "suspended", id: "someone-else", role: "admin", user_id: "x" });
  assert.equal(r.status, "success");
  assert.equal(spy.table, "profiles");
  assert.deepEqual(spy.eq, ["id", "user-1"]);
  for (const k of ["account_status", "id", "role", "user_id", "avatar_url"]) assert.ok(!(k in spy.values), k);
});

test("profile update is refused for an unverified e-mail and never reaches the database", async () => {
  const spy = {};
  const r = await updateProfileFlow(pd(profileClient(OK, spy), { emailConfirmed: false }), { username: "leyon_1" });
  assert.equal(r.status, "error");
  assert.match(r.message, /confirm your email/i);
  assert.equal(spy.calls, undefined);
  // a verified user is not blocked
  assert.equal((await updateProfileFlow(pd(profileClient(OK, {})), { username: "leyon_1" })).status, "success");
});

test("profile update: invalid data rejected before reaching the database", async () => {
  const spy = {};
  const r = await updateProfileFlow(pd(profileClient({ data: {}, error: null }, spy)), { username: "a!", date_of_birth: "2099-01-01", country_code: "ZZZ" });
  assert.equal(r.status, "error");
  assert.ok(r.fieldErrors.username && r.fieldErrors.date_of_birth && r.fieldErrors.country_code);
  assert.equal(spy.values, undefined);
});

test("profile update: unauthenticated rejected; foreign/RLS-hidden row reports not found", async () => {
  assert.match((await updateProfileFlow(pd(profileClient({ data: null, error: null }), { userId: null }), {})).message, /sign in/i);
  const r = await updateProfileFlow(pd(profileClient({ data: null, error: null })), {});
  assert.equal(r.status, "error");
  assert.match(r.message, /not found/i);
});

test("profile update: DB errors map to friendly messages without leaking details", async () => {
  const dup = await updateProfileFlow(pd(profileClient({ data: null, error: { code: "23505", message: "duplicate key profiles_username_lower_key" } })), { username: "taken_name" });
  assert.ok(dup.fieldErrors.username);
  const chk = await updateProfileFlow(pd(profileClient({ data: null, error: { code: "23514", message: "violates check constraint" } })), {});
  assert.ok(!chk.message.includes("constraint"));
  const other = await updateProfileFlow(pd(profileClient({ data: null, error: { code: "XX000", message: "secret internals" } })), {});
  assert.ok(!other.message.includes("secret"));
});

test("profile update: partial save with only some fields works", async () => {
  const spy = {};
  const r = await updateProfileFlow(pd(profileClient(OK, spy)), { city: "Dhaka" });
  assert.equal(r.status, "success");
  assert.equal(spy.values.city, "Dhaka");
  assert.equal(spy.values.username, null);
});

// ---- regression: successful save must show the SAVED values, not stale props
test("REGRESSION save: success returns the normalised stored values as the new baseline (not stale props)", async () => {
  const stale = sanitiseSavedValues({ username: "old_name", city: "Old City", hobby: "Chess", preferred_language: "en" });
  const r = await updateProfileFlow(pd(profileClient(OK), { previousSaved: stale }), { username: "  new_name ", city: "  Dhaka   North ", hobby: "", country_code: "bd", preferred_language: "bn" });
  assert.equal(r.status, "success");
  assert.equal(r.values.username, "new_name");
  assert.equal(r.values.city, "Dhaka North"); // whitespace normalised
  assert.equal(r.values.hobby, ""); // cleared field shown as empty, not the old "Chess"
  assert.equal(r.values.country_code, "BD");
  assert.deepEqual(r.saved, r.values); // baseline == what was stored
  assert.notEqual(r.saved.username, stale.username);
});

test("REGRESSION save: validation error keeps what the user typed and keeps the previous saved baseline", async () => {
  const saved = sanitiseSavedValues({ username: "saved_name", city: "Dhaka", preferred_language: "en" });
  const spy = {};
  const r = await updateProfileFlow(pd(profileClient(OK, spy), { previousSaved: saved }), { username: "x", city: "Typed City", hobby: "Typed hobby" });
  assert.equal(r.status, "error");
  assert.equal(r.values.city, "Typed City"); // input preserved
  assert.equal(r.values.username, "x");
  assert.deepEqual(r.saved, saved); // saved baseline untouched
  assert.equal(spy.calls, undefined);
});

test("REGRESSION save: DB failure keeps typed input and the old baseline; second attempt can succeed", async () => {
  const saved = sanitiseSavedValues({ username: "saved_name", preferred_language: "en" });
  const fail = await updateProfileFlow(pd(profileClient({ data: null, error: { code: "23505", message: "dup" } }), { previousSaved: saved }), { username: "taken", city: "Dhaka" });
  assert.equal(fail.values.city, "Dhaka");
  assert.deepEqual(fail.saved, saved);
  const ok = await updateProfileFlow(pd(profileClient(OK), { previousSaved: fail.saved }), { username: "free_name", city: "Dhaka" });
  assert.equal(ok.saved.username, "free_name");
});

test("sanitiseSavedValues keeps only known profile keys as strings (browser-supplied baseline is display-only)", () => {
  const r = sanitiseSavedValues({ username: "a", role: "admin", account_status: "x", city: null, hobby: 5, __proto__: { evil: 1 } });
  assert.ok(!("role" in r) && !("account_status" in r) && !("evil" in r));
  assert.equal(r.city, "");
  assert.equal(r.hobby, "5");
  assert.deepEqual(Object.keys(sanitiseSavedValues(null)).length, 11);
});

// ------------- regression: a null client IP must never create a shared bucket
test("REGRESSION null IP: no flow ever counts against a shared 'null'/'unknown' key", async () => {
  const keys = [];
  const inner = freshLimiter();
  const spy = { hit: (k, ...r) => (keys.push(k), inner.hit(k, ...r)) };
  const { client } = mockAuth();
  const good2 = { email: "a@b.co", password: "goodpass123", confirmPassword: "goodpass123", captcha: "1" };
  await signUpFlow({ client, verifyCaptcha: okCaptcha, limiter: spy, ip: null, emailRedirectTo: "http://x" }, good2);
  await loginFlow({ client, limiter: spy, ip: null }, { email: "a@b.co", password: "x" });
  await forgotPasswordFlow({ client, limiter: spy, ip: null, redirectTo: "http://x" }, { email: "a@b.co" });
  await resendConfirmationFlow({ client, limiter: spy, ip: null, emailRedirectTo: "http://x" }, { email: "a@b.co" });
  await resetPasswordFlow({ client, limiter: spy, ip: null }, { password: "goodpass123", confirmPassword: "goodpass123" });
  assert.ok(keys.length > 0);
  for (const k of keys) assert.ok(!/(:|^)(null|undefined|unknown|)$/.test(k), `shared key created: ${k}`);
});
