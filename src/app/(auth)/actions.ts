"use server";

import { redirect } from "next/navigation";
import {
  forgotPasswordFlow,
  loginFlow,
  resendConfirmationFlow,
  resetPasswordFlow,
  signUpFlow,
  verifyEmailCodeFlow,
  type ActionState,
  type AuthClient,
} from "@/lib/auth/core/flows";
import { verifyCaptchaAnswer } from "@/lib/auth/captcha-server";
import { clientIp, limiter } from "@/lib/auth/limiter";
import { siteUrl } from "@/lib/auth/site";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");
const FAIL: ActionState = { status: "error", message: "Something went wrong. Please try again." };
const stamp = (s: ActionState): ActionState => ({ ...s, stamp: Date.now() });

export async function signUpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let result: ActionState;
  const email = str(formData.get("email"));
  try {
    const client = (await createSupabaseServerClient()) as unknown as AuthClient;
    const site = await siteUrl();
    result = await signUpFlow(
      {
        client,
        verifyCaptcha: verifyCaptchaAnswer,
        limiter,
        ip: await clientIp(),
        emailRedirectTo: `${site}/auth/confirm?next=/profile/setup`,
      },
      {
        email,
        password: str(formData.get("password")),
        confirmPassword: str(formData.get("confirmPassword")),
        captcha: str(formData.get("captcha")),
      },
    );
  } catch {
    return stamp({ ...FAIL, refreshCaptcha: true, values: { email } });
  }
  if (result.redirectTo) redirect(result.redirectTo);
  return stamp({ ...result, values: { email } });
}

export async function loginAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let result: ActionState;
  const email = str(formData.get("email"));
  try {
    const client = (await createSupabaseServerClient()) as unknown as AuthClient;
    result = await loginFlow({ client, limiter, ip: await clientIp() }, { email, password: str(formData.get("password")) }, str(formData.get("next")));
  } catch {
    return stamp({ ...FAIL, values: { email } });
  }
  if (result.status === "success" && result.redirectTo) redirect(result.redirectTo);
  return stamp({ ...result, values: { email } });
}

export async function forgotPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = str(formData.get("email"));
  try {
    const client = (await createSupabaseServerClient()) as unknown as AuthClient;
    const site = await siteUrl();
    const result = await forgotPasswordFlow(
      { client, limiter, ip: await clientIp(), redirectTo: `${site}/recover-password` },
      { email },
    );
    return stamp({ ...result, values: { email } });
  } catch {
    return stamp({ ...FAIL, values: { email } });
  }
}

export async function resendConfirmationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = str(formData.get("email"));
  try {
    const client = (await createSupabaseServerClient()) as unknown as AuthClient;
    const site = await siteUrl();
    const result = await resendConfirmationFlow(
      { client, limiter, ip: await clientIp(), emailRedirectTo: `${site}/auth/confirm?next=/profile/setup` },
      { email },
    );
    return stamp({ ...result, values: { email } });
  } catch {
    return stamp({ ...FAIL, values: { email } });
  }
}

export async function verifySignupCodeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = str(formData.get("email"));
  let result: ActionState;
  try {
    const client = (await createSupabaseServerClient()) as unknown as AuthClient;
    result = await verifyEmailCodeFlow({ client, limiter, ip: await clientIp(), mode: "signup" }, { email, token: str(formData.get("token")) });
  } catch {
    return stamp({ ...FAIL, values: { email } });
  }
  if (result.status === "success" && result.redirectTo) redirect(result.redirectTo);
  return stamp({ ...result, values: { email } });
}

export async function verifyRecoveryCodeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = str(formData.get("email"));
  let result: ActionState;
  try {
    const client = (await createSupabaseServerClient()) as unknown as AuthClient;
    result = await verifyEmailCodeFlow({ client, limiter, ip: await clientIp(), mode: "recovery" }, { email, token: str(formData.get("token")) });
  } catch {
    return stamp({ ...FAIL, values: { email } });
  }
  if (result.status === "success" && result.redirectTo) redirect(result.redirectTo);
  return stamp({ ...result, values: { email } });
}

export async function resetPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let result: ActionState;
  try {
    const client = (await createSupabaseServerClient()) as unknown as AuthClient;
    result = await resetPasswordFlow(
      { client, limiter, ip: await clientIp() },
      { password: str(formData.get("password")), confirmPassword: str(formData.get("confirmPassword")) },
    );
  } catch {
    return stamp(FAIL);
  }
  if (result.status === "success" && result.redirectTo) redirect(result.redirectTo);
  return stamp(result);
}

export async function logoutAction(): Promise<void> {
  try {
    const client = (await createSupabaseServerClient()) as unknown as AuthClient;
    await client.auth.signOut();
  } catch {
    // Fall through: the user is sent to the login page regardless.
  }
  redirect("/login?notice=signed-out");
}
