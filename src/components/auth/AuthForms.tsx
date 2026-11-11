"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { ActionState } from "@/lib/auth/core/flows";
import { forgotPasswordAction, loginAction, resendConfirmationAction, resetPasswordAction, signUpAction } from "@/app/(auth)/actions";
import { Alert, CaptchaField, Cooldown, Field, PasswordInput, SubmitButton, inputClass, linkClass } from "./ui";

const initial: ActionState = { status: "idle" };

export function SignUpForm() {
  const [s, action] = useActionState(signUpAction, initial);
  if (s.status === "success")
    return (
      <div className="space-y-4">
        <Alert kind="success">{s.message}</Alert>
        <p className="text-sm text-slate-700">Did not get it? Check your spam folder, or <Link className={linkClass} href="/login">go to sign in</Link>.</p>
      </div>
    );
  const fe = s.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-5" noValidate>
      {s.status === "error" && s.message ? <Alert kind="error">{s.message}</Alert> : null}
      <Field label="Email" name="email" error={fe.email}>
        {(p) => <input id={p.id} aria-describedby={p.describedBy} aria-invalid={p.invalid} name="email" type="email" autoComplete="email" required defaultValue={s.values?.email} className={inputClass} />}
      </Field>
      <Field label="Password" name="password" error={fe.password} hint="At least 8 characters with a letter and a number.">
        {(p) => <PasswordInput id={p.id} name="password" autoComplete="new-password" describedBy={p.describedBy} invalid={p.invalid} />}
      </Field>
      <Field label="Confirm password" name="confirmPassword" error={fe.confirmPassword}>
        {(p) => <PasswordInput id={p.id} name="confirmPassword" autoComplete="new-password" describedBy={p.describedBy} invalid={p.invalid} />}
      </Field>
      <CaptchaField refreshSignal={s} error={fe.captcha} />
      <SubmitButton pendingLabel="Creating account…">Create account</SubmitButton>
    </form>
  );
}

export function LoginForm({ next, notice }: { next?: string; notice?: string }) {
  const [s, action] = useActionState(loginAction, initial);
  const fe = s.fieldErrors ?? {};
  const notices: Record<string, string> = {
    "password-updated": "Your password was updated. Sign in with the new password.",
    "signed-out": "You have been signed out.",
  };
  return (
    <form action={action} className="space-y-5" noValidate>
      {notice && notices[notice] ? <Alert kind="info">{notices[notice]}</Alert> : null}
      {s.status === "error" && s.message ? <Alert kind="error">{s.message}</Alert> : null}
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label="Email" name="email" error={fe.email}>
        {(p) => <input id={p.id} aria-describedby={p.describedBy} aria-invalid={p.invalid} name="email" type="email" autoComplete="email" required defaultValue={s.values?.email} className={inputClass} />}
      </Field>
      <Field label="Password" name="password" error={fe.password}>
        {(p) => <PasswordInput id={p.id} name="password" autoComplete="current-password" describedBy={p.describedBy} invalid={p.invalid} />}
      </Field>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <Link className={linkClass} href="/resend-confirmation">Resend confirmation email</Link>
        <Link className={linkClass} href="/forgot-password">Forgot password?</Link>
      </div>
      <SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [s, action] = useActionState(forgotPasswordAction, initial);
  const fe = s.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-5" noValidate>
      {s.status === "success" ? <Alert kind="success">{s.message}</Alert> : null}
      {s.status === "error" && s.message ? <Alert kind="error">{s.message}</Alert> : null}
      <Field label="Email" name="email" error={fe.email}>
        {(p) => <input id={p.id} aria-describedby={p.describedBy} aria-invalid={p.invalid} name="email" type="email" autoComplete="email" required defaultValue={s.values?.email} className={inputClass} />}
      </Field>
      <Cooldown key={s.stamp ?? 0} seconds={s.cooldownSec}>
        {(left) =>
          left > 0 ? (
            <button type="button" disabled className="w-full rounded-lg bg-slate-200 px-4 py-2.5 text-base font-semibold text-slate-600">Send again in {left}s</button>
          ) : (
            <SubmitButton pendingLabel="Sending…">Send reset link</SubmitButton>
          )
        }
      </Cooldown>
    </form>
  );
}

export function ResetPasswordForm() {
  const [s, action] = useActionState(resetPasswordAction, initial);
  const fe = s.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-5" noValidate>
      {s.status === "error" && s.message ? <Alert kind="error">{s.message}</Alert> : null}
      <Field label="New password" name="password" error={fe.password} hint="At least 8 characters with a letter and a number.">
        {(p) => <PasswordInput id={p.id} name="password" autoComplete="new-password" describedBy={p.describedBy} invalid={p.invalid} />}
      </Field>
      <Field label="Confirm new password" name="confirmPassword" error={fe.confirmPassword}>
        {(p) => <PasswordInput id={p.id} name="confirmPassword" autoComplete="new-password" describedBy={p.describedBy} invalid={p.invalid} />}
      </Field>
      <SubmitButton pendingLabel="Updating…">Update password</SubmitButton>
    </form>
  );
}

export function ResendConfirmationForm() {
  const [s, action] = useActionState(resendConfirmationAction, initial);
  const fe = s.fieldErrors ?? {};
  return (
    <form action={action} className="space-y-5" noValidate>
      {s.status === "success" ? <Alert kind="success">{s.message}</Alert> : null}
      {s.status === "error" && s.message ? <Alert kind="error">{s.message}</Alert> : null}
      <Field label="Email" name="email" error={fe.email}>
        {(p) => <input id={p.id} aria-describedby={p.describedBy} aria-invalid={p.invalid} name="email" type="email" autoComplete="email" required defaultValue={s.values?.email} className={inputClass} />}
      </Field>
      <Cooldown key={s.stamp ?? 0} seconds={s.cooldownSec}>
        {(left) =>
          left > 0 ? (
            <button type="button" disabled className="w-full rounded-lg bg-slate-200 px-4 py-2.5 text-base font-semibold text-slate-600">Send again in {left}s</button>
          ) : (
            <SubmitButton pendingLabel="Sending…">Resend confirmation email</SubmitButton>
          )
        }
      </Cooldown>
    </form>
  );
}
