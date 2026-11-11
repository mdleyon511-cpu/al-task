"use client";

import { useActionState } from "react";
import Link from "next/link";
import { sanitiseSavedValues, type ActionState } from "@/lib/auth/core/flows";
import { profileCompletion } from "@/lib/auth/core/validation";
import { saveProfileAction } from "@/app/(protected)/profile/actions";
import { Alert, Field, SubmitButton, inputClass, linkClass } from "./ui";

export type ProfileValues = Record<string, string | null>;

export function ProfileForm({ profile, mode }: { profile: ProfileValues; mode: "setup" | "edit" }) {
  // `saved` is the baseline the server returns after every save, so the screen
  // never falls back to the (possibly stale) page props once something was saved.
  // The form is not remounted: after an action React resets the fields to their
  // defaultValue, which is the normalised saved values (success) or what the
  // user typed (validation error).
  const [s, action] = useActionState<ActionState, FormData>(saveProfileAction, {
    status: "idle",
    saved: sanitiseSavedValues(profile),
  });
  const fe = s.fieldErrors ?? {};
  const v = (k: string) => s.values?.[k] ?? s.saved?.[k] ?? "";
  const progress = profileCompletion(s.saved); // completion reflects what is SAVED, not unsaved typing

  const text = (name: string, label: string, extra?: { hint?: string; type?: string; maxLength?: number; placeholder?: string; autoComplete?: string }) => (
    <Field label={label} name={name} error={fe[name]} hint={extra?.hint}>
      {(p) => (
        <input id={p.id} name={name} type={extra?.type ?? "text"} defaultValue={v(name)} maxLength={extra?.maxLength}
          placeholder={extra?.placeholder} autoComplete={extra?.autoComplete ?? "off"}
          aria-invalid={p.invalid} aria-describedby={p.describedBy} className={inputClass} />
      )}
    </Field>
  );

  return (
    <form action={action} className="space-y-6" noValidate>
      <input type="hidden" name="mode" value={mode} />
      <div>
        <div className="flex items-center justify-between text-sm text-slate-700">
          <span>Profile completion</span><span>{progress.percent}%</span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Profile completion">
          <div className="h-full bg-indigo-600" style={{ width: `${progress.percent}%` }} />
        </div>
      </div>

      {s.status === "success" ? <Alert kind="success">{s.message}</Alert> : null}
      {s.status === "error" && s.message ? <Alert kind="error">{s.message}</Alert> : null}

      <div className="grid gap-5 sm:grid-cols-2">
        {text("username", "Username", { hint: "3–30 letters, numbers or underscores.", maxLength: 30, autoComplete: "username" })}
        {text("preferred_language", "Preferred language", { hint: "Language code, e.g. en or bn.", maxLength: 20 })}
        {text("country", "Country", { maxLength: 80, autoComplete: "country-name" })}
        {text("country_code", "Country code", { hint: "Two letters, e.g. BD.", maxLength: 2, placeholder: "BD", autoComplete: "country" })}
        {text("city", "City", { maxLength: 80, autoComplete: "address-level2" })}
        {text("postcode", "Postcode", { maxLength: 20, autoComplete: "postal-code" })}
        <Field label="Gender" name="gender" error={fe.gender}>
          {(p) => (
            <select id={p.id} name="gender" defaultValue={v("gender")} aria-invalid={p.invalid} aria-describedby={p.describedBy} className={inputClass}>
              <option value="">Prefer not to say</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
            </select>
          )}
        </Field>
        {text("date_of_birth", "Date of birth", { type: "date", autoComplete: "bday" })}
        {text("primary_device", "Primary device", { maxLength: 80 })}
        {text("occupation", "Occupation", { maxLength: 100 })}
        <div className="sm:col-span-2">{text("hobby", "Hobby", { maxLength: 120 })}</div>
      </div>

      <p className="text-sm text-slate-600">Every field is optional and you can save partial information. Changes are saved immediately; no review is needed.</p>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="sm:w-48"><SubmitButton pendingLabel="Saving…">Save profile</SubmitButton></div>
        <Link className={linkClass} href="/account">{mode === "setup" ? "Skip for now" : "Back to account"}</Link>
      </div>
    </form>
  );
}
