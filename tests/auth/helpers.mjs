import { createLimiter } from "../../src/lib/auth/core/rate-limit.ts";

export const SECRET = "test-secret-test-secret-test-secret-123456";

export function mockAuth(overrides = {}) {
  const calls = [];
  const rec = (name, ret) => async (...args) => {
    calls.push({ name, args });
    return typeof ret === "function" ? ret(...args) : ret;
  };
  const ok = { data: {}, error: null };
  const client = {
    auth: {
      signUp: rec("signUp", { data: { session: null, user: { id: "u1" } }, error: null }),
      signInWithPassword: rec("signInWithPassword", ok),
      signOut: rec("signOut", { error: null }),
      resend: rec("resend", ok),
      resetPasswordForEmail: rec("resetPasswordForEmail", ok),
      updateUser: rec("updateUser", ok),
      verifyOtp: rec("verifyOtp", ok),
      exchangeCodeForSession: rec("exchangeCodeForSession", ok),
      getUser: rec("getUser", { data: { user: { id: "u1", email: "a@b.co" } }, error: null }),
      ...Object.fromEntries(Object.entries(overrides).map(([k, v]) => [k, rec(k, v)])),
    },
  };
  return { client, calls };
}

export const freshLimiter = () => createLimiter();
export const okCaptcha = () => ({ ok: true });
export const badCaptcha = (reason = "wrong") => () => ({ ok: false, reason });
