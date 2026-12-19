"use client";

import { useActionState, useId, useState } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import {
  changeEmailAction,
  changePasswordAction,
  signOutOtherSessionsAction,
} from "@/app/(protected)/account/security/actions";
import { FieldError, Message, SubmitButton, cardCls, inputCls } from "@/components/phase06/ui";

type State = ActionState<undefined>;

function PasswordField({ id, name, label, autoComplete, error }: {
  id: string;
  name: string;
  label: string;
  autoComplete: "current-password" | "new-password";
  error?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-900">{label}</label>
      <input
        id={id}
        name={name}
        type="password"
        autoComplete={autoComplete}
        required
        maxLength={72}
        aria-invalid={!!error}
        aria-describedby={error ? id + "-error" : undefined}
        className={inputCls}
      />
      <FieldError id={id + "-error"} text={error} />
    </div>
  );
}

export function AccountSecurityForms({ currentEmail, hasPassword }: { currentEmail: string; hasPassword: boolean }) {
  const passwordId = useId();
  const emailId = useId();
  const sessionId = useId();
  const [passwordState, passwordAction] = useActionState<State, FormData>(changePasswordAction, IDLE);
  const [emailState, emailAction] = useActionState<State, FormData>(changeEmailAction, IDLE);
  const [sessionState, sessionAction] = useActionState<State, FormData>(signOutOtherSessionsAction, IDLE);
  const [confirmOthers, setConfirmOthers] = useState(false);

  const passwordErrors = passwordState.status === "error" ? passwordState.fieldErrors ?? {} : {};
  const emailErrors = emailState.status === "error" ? emailState.fieldErrors ?? {} : {};

  return (
    <div className="space-y-5">
      <section aria-labelledby="password-change-title" className={cardCls}>
        <h2 id="password-change-title" className="text-base font-semibold text-slate-900">Change password</h2>
        {hasPassword ? (
          <>
            <p className="mt-1 text-sm text-slate-600">Confirm your current password before choosing a new one. Use a password you do not use on other websites.</p>
            <form action={passwordAction} className="mt-4 space-y-4">
              <Message state={passwordState} />
              <PasswordField id={passwordId + "-current"} name="currentPassword" label="Current password" autoComplete="current-password" error={passwordErrors.currentPassword} />
              <PasswordField id={passwordId + "-new"} name="newPassword" label="New password" autoComplete="new-password" error={passwordErrors.newPassword} />
              <p className="text-xs text-slate-600">At least 8 characters, including a letter and a number.</p>
              <PasswordField id={passwordId + "-confirm"} name="confirmPassword" label="Confirm new password" autoComplete="new-password" error={passwordErrors.confirmPassword} />
              <SubmitButton pending="Updating password…">Update password</SubmitButton>
            </form>
          </>
        ) : (
          <p className="mt-2 text-sm text-slate-700">This account does not currently use email/password sign-in. Manage its password with the listed identity provider.</p>
        )}
      </section>

      <section aria-labelledby="email-change-title" className={cardCls}>
        <h2 id="email-change-title" className="text-base font-semibold text-slate-900">Change email address</h2>
        {hasPassword ? (
          <>
            <p className="mt-1 text-sm text-slate-600">Current address: <span className="break-all font-medium text-slate-900">{currentEmail || "Not available"}</span></p>
            <p className="mt-2 text-sm text-slate-600">We will ask you to confirm the change by email. The new address is not active until the required confirmation is complete.</p>
            <form action={emailAction} className="mt-4 space-y-4">
              <Message state={emailState} />
              <div>
                <label htmlFor={emailId + "-new"} className="block text-sm font-medium text-slate-900">New email address</label>
                <input id={emailId + "-new"} name="newEmail" type="email" autoComplete="email" required maxLength={254}
                  aria-invalid={!!emailErrors.newEmail} aria-describedby={emailErrors.newEmail ? emailId + "-new-error" : undefined} className={inputCls} />
                <FieldError id={emailId + "-new-error"} text={emailErrors.newEmail} />
              </div>
              <PasswordField id={emailId + "-password"} name="currentPassword" label="Current password" autoComplete="current-password" error={emailErrors.currentPassword} />
              <SubmitButton pending="Sending confirmation…">Request email change</SubmitButton>
            </form>
          </>
        ) : (
          <p className="mt-2 text-sm text-slate-700">Email changes for this sign-in method must be managed by its identity provider.</p>
        )}
      </section>

      <section aria-labelledby="session-title" className={cardCls}>
        <h2 id="session-title" className="text-base font-semibold text-slate-900">Active sessions</h2>
        <p className="mt-1 text-sm text-slate-600">Sign out AL Task sessions on other browsers and devices while keeping this browser signed in. A previously issued access token may remain valid until it expires.</p>
        <form action={sessionAction} className="mt-4 space-y-3">
          <Message state={sessionState} />
          <label htmlFor={sessionId + "-confirm"} className="flex items-start gap-2 text-sm text-slate-800">
            <input id={sessionId + "-confirm"} name="confirmOtherSessions" type="checkbox" value="yes" checked={confirmOthers}
              onChange={(event) => setConfirmOthers(event.target.checked)} className="mt-1 h-4 w-4 rounded border-slate-400" />
            Sign out my other AL Task sessions.
          </label>
          <SubmitButton tone="neutral" pending="Signing out other sessions…" disabled={!confirmOthers}>Sign out other sessions</SubmitButton>
        </form>
      </section>
    </div>
  );
}
