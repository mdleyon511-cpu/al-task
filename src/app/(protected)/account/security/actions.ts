"use server";

import { revalidatePath } from "next/cache";
import { fail, type ActionState } from "@/lib/common/core/flow";
import { formToRaw, sessionDeps } from "@/lib/phase06/server";
import { siteUrl } from "@/lib/auth/site";
import {
  changeEmailFlow,
  changePasswordFlow,
  signOutOtherSessionsFlow,
  type SecurityAuthClient,
  type SecurityUser,
} from "@/lib/security/flows";

async function securityContext() {
  const { supabase, base } = await sessionDeps();
  const { data, error } = await supabase.auth.getUser();
  const user: SecurityUser = error || !data.user
    ? null
    : {
        id: data.user.id,
        email: data.user.email ?? null,
        emailConfirmed: !!data.user.email_confirmed_at,
      };
  return {
    user,
    auth: supabase.auth as unknown as SecurityAuthClient,
    limiter: base.limiter,
    ip: base.ip,
  };
}

function refreshSecurityPages() {
  revalidatePath("/account/security");
  revalidatePath("/account");
}

export async function changePasswordAction(
  _previous: ActionState<undefined>,
  formData: FormData,
): Promise<ActionState<undefined>> {
  try {
    const context = await securityContext();
    const raw = formToRaw(formData, ["currentPassword", "newPassword", "confirmPassword"]);
    const result = await changePasswordFlow(context, raw);
    if (result.status === "success") refreshSecurityPages();
    return result;
  } catch {
    return fail("We couldn't complete this security change. Please try again.");
  }
}

export async function changeEmailAction(
  _previous: ActionState<undefined>,
  formData: FormData,
): Promise<ActionState<undefined>> {
  try {
    const context = await securityContext();
    const raw = formToRaw(formData, ["currentPassword", "newEmail"]);
    const site = await siteUrl();
    const result = await changeEmailFlow(
      context,
      raw,
      site + "/auth/confirm?next=/account",
    );
    if (result.status === "success") refreshSecurityPages();
    return result;
  } catch {
    return fail("We couldn't complete this security change. Please try again.");
  }
}

export async function signOutOtherSessionsAction(
  _previous: ActionState<undefined>,
  formData: FormData,
): Promise<ActionState<undefined>> {
  if (formData.get("confirmOtherSessions") !== "yes") {
    return fail("Confirm that you want to sign out other sessions.");
  }
  try {
    const context = await securityContext();
    const result = await signOutOtherSessionsFlow(context);
    if (result.status === "success") refreshSecurityPages();
    return result;
  } catch {
    return fail("We couldn't complete this security change. Please try again.");
  }
}
