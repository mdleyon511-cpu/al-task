import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateEmailChange, validatePasswordChange } from "../../src/lib/security/core.ts";
import { changeEmailFlow, changePasswordFlow, signOutOtherSessionsFlow } from "../../src/lib/security/flows.ts";
import { confirmFlow } from "../../src/lib/auth/core/flows.ts";

const USER = "11111111-1111-4111-8111-111111111111";
const CURRENT_EMAIL = "member@example.com";
const VALID_PASSWORD = {
  currentPassword: "currentpass123",
  newPassword: "newsecurepass456",
  confirmPassword: "newsecurepass456",
};
function makeDeps(overrides = {}) {
  const calls = [];
  const limiter = { hit: () => ({ ok: true, retryAfterSec: 0 }) };
  const auth = {
    signInWithPassword: async (args) => { calls.push({ method: "signInWithPassword", args }); return { error: null }; },
    updateUser: async (args) => { calls.push({ method: "updateUser", args }); return { error: null }; },
    signOut: async (args) => { calls.push({ method: "signOut", args }); return { error: null }; },
  };
  return {
    calls,
    deps: {
      auth: { ...auth, ...(overrides.auth ?? {}) },
      user: overrides.user === undefined ? { id: USER, email: CURRENT_EMAIL, emailConfirmed: true } : overrides.user,
      limiter: overrides.limiter ?? limiter,
      ip: null,
    },
  };
}
const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("password change requires current password, strong new password and matching confirmation", () => {
  assert.deepEqual(validatePasswordChange(VALID_PASSWORD), {});
  assert.ok(validatePasswordChange({ ...VALID_PASSWORD, currentPassword: "" }).currentPassword);
  assert.ok(validatePasswordChange({ ...VALID_PASSWORD, newPassword: "short1", confirmPassword: "short1" }).newPassword);
  assert.ok(validatePasswordChange({ ...VALID_PASSWORD, confirmPassword: "different123" }).confirmPassword);
  assert.ok(validatePasswordChange({ ...VALID_PASSWORD, newPassword: "currentpass123", confirmPassword: "currentpass123" }).newPassword);
});

test("email validation normalizes addresses, rejects the current address and checks the current password", () => {
  const valid = validateEmailChange({ newEmail: " New.User@Example.com ", currentPassword: "currentpass123" }, CURRENT_EMAIL);
  assert.deepEqual(valid.errors, {});
  assert.equal(valid.email, "new.user@example.com");
  assert.ok(validateEmailChange({ newEmail: CURRENT_EMAIL, currentPassword: "currentpass123" }, CURRENT_EMAIL).errors.newEmail);
  assert.ok(validateEmailChange({ newEmail: "not-an-email", currentPassword: "currentpass123" }, CURRENT_EMAIL).errors.newEmail);
  assert.ok(validateEmailChange({ newEmail: "new@example.com", currentPassword: "" }, CURRENT_EMAIL).errors.currentPassword);
});

test("password change verifies the current password through Auth before updating", async () => {
  const { deps, calls } = makeDeps();
  const result = await changePasswordFlow(deps, VALID_PASSWORD);
  assert.equal(result.status, "success");
  assert.deepEqual(calls, [
    { method: "signInWithPassword", args: { email: CURRENT_EMAIL, password: "currentpass123" } },
    { method: "updateUser", args: { password: "newsecurepass456" } },
  ]);
  assert.equal(JSON.stringify(calls).includes(USER), false);
});

test("incorrect current password stops password update and returns a fixed field error", async () => {
  const { deps, calls } = makeDeps({ auth: {
    signInWithPassword: async () => ({ error: { code: "invalid_credentials", status: 400, message: "secret details" } }),
  } });
  const result = await changePasswordFlow(deps, VALID_PASSWORD);
  assert.equal(result.status, "error");
  assert.match(result.message, /incorrect/);
  assert.doesNotMatch(result.message, /secret details/);
  assert.equal(calls.length, 0);
});

test("email change verifies the current password and requests a confirmation URL supplied by the server", async () => {
  const { deps, calls } = makeDeps();
  const result = await changeEmailFlow(
    deps,
    { newEmail: " New.Email@Example.com ", currentPassword: "currentpass123" },
    "https://al-task.example/auth/confirm?next=/account",
  );
  assert.equal(result.status, "success");
  assert.deepEqual(calls[1], {
    method: "updateUser",
    args: {
      email: "new.email@example.com",
      options: { emailRedirectTo: "https://al-task.example/auth/confirm?next=/account" },
    },
  });
  assert.equal(JSON.stringify(calls).includes("userId"), false);
});

test("session action explicitly signs out other sessions and preserves the current scope", async () => {
  const { deps, calls } = makeDeps();
  const result = await signOutOtherSessionsFlow(deps);
  assert.equal(result.status, "success");
  assert.deepEqual(calls, [{ method: "signOut", args: { scope: "others" } }]);
});

test("all security flows reject an expired or missing session before calling Auth", async () => {
  for (const flow of [
    (d) => changePasswordFlow(d, VALID_PASSWORD),
    (d) => changeEmailFlow(d, { newEmail: "new@example.com", currentPassword: "currentpass123" }, "https://example.com/auth/confirm?next=/account"),
    (d) => signOutOtherSessionsFlow(d),
  ]) {
    const { deps, calls } = makeDeps({ user: null });
    assert.equal((await flow(deps)).status, "error");
    assert.equal(calls.length, 0);
  }
});

test("security page is protected, server actions use the verified session and only allow-listed form fields", () => {
  const page = read("src/app/(protected)/account/security/page.tsx");
  const actions = read("src/app/(protected)/account/security/actions.ts");
  const flows = read("src/lib/security/flows.ts");
  const component = read("src/components/security/AccountSecurityForms.tsx");
  const account = read("src/app/(protected)/account/page.tsx");
  const settings = read("src/app/(protected)/account/settings/page.tsx");
  assert.ok(account.includes('href="/account/security"'));
  assert.ok(settings.includes('href="/account/security"'));
  assert.ok(page.includes('requireVerifiedUser("/account/security")'));
  assert.ok(actions.includes("sessionDeps()"));
  assert.ok(actions.includes('formToRaw(formData, ["currentPassword", "newPassword", "confirmPassword"])'));
  assert.ok(actions.includes('formToRaw(formData, ["currentPassword", "newEmail"])'));
  assert.ok(flows.includes('signOut({ scope: "others" })'));
  assert.match(component, /autoComplete="current-password"/);
  assert.match(component, /autoComplete="new-password"/);
  assert.match(component, /confirmOtherSessions/);
  assert.doesNotMatch(actions, /service_role|admin client/i);
});


test("email-change confirmation callback accepts the email_change OTP and only redirects to the internal account page", async () => {
  let verified = null;
  const client = {
    auth: {
      verifyOtp: async (args) => { verified = args; return { data: {}, error: null }; },
      exchangeCodeForSession: async () => ({ data: {}, error: null }),
    },
  };
  const result = await confirmFlow(client, {
    token_hash: "valid-token-hash-123",
    type: "email_change",
    next: "/account",
  });
  assert.deepEqual(verified, { token_hash: "valid-token-hash-123", type: "email_change" });
  assert.deepEqual(result, { ok: true, redirectTo: "/account" });
});

test("email-change confirmation rejects untrusted external redirect targets", async () => {
  const client = {
    auth: {
      verifyOtp: async () => ({ data: {}, error: null }),
      exchangeCodeForSession: async () => ({ data: {}, error: null }),
    },
  };
  const result = await confirmFlow(client, {
    token_hash: "valid-token-hash-123",
    type: "email_change",
    next: "https://evil.example",
  });
  assert.deepEqual(result, { ok: true, redirectTo: "/profile/setup" });
});


test("Auth service errors remain generic instead of being reported as a wrong password", async () => {
  const { deps, calls } = makeDeps({
    auth: {
      signInWithPassword: async () => ({
        error: { code: "unexpected_network", status: 503, message: "internal service details" },
      }),
    },
  });
  const result = await changePasswordFlow(deps, VALID_PASSWORD);
  assert.equal(result.status, "error");
  assert.match(result.message, /couldn't complete/i);
  assert.doesNotMatch(result.message, /incorrect|internal service details/i);
  assert.equal(calls.length, 0);
});

test("password change rate limit blocks Auth calls before credential verification", async () => {
  const { deps, calls } = makeDeps({
    limiter: { hit: () => ({ ok: false, retryAfterSec: 45 }) },
  });
  const result = await changePasswordFlow(deps, VALID_PASSWORD);
  assert.equal(result.status, "error");
  assert.match(result.message, /45 seconds/);
  assert.equal(calls.length, 0);
});

test("email change handles duplicate-address errors without exposing provider details", async () => {
  const { deps } = makeDeps({
    auth: {
      updateUser: async () => ({ error: { code: "email_exists", message: "duplicate address details" } }),
    },
  });
  const result = await changeEmailFlow(
    deps,
    { newEmail: "taken@example.com", currentPassword: "currentpass123" },
    "https://al-task.example/auth/confirm?next=/account",
  );
  assert.equal(result.status, "error");
  assert.match(result.fieldErrors?.newEmail ?? "", /another email/i);
  assert.doesNotMatch(result.message, /duplicate address details/i);
});
