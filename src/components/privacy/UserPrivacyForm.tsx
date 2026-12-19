"use client";

import { useActionState, useId } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { PROFILE_VISIBILITY_OPTIONS, type PrivacyPreferences } from "@/lib/privacy/core";
import { savePrivacyPreferencesAction } from "@/app/(protected)/account/privacy/actions";
import { Message, SubmitButton, cardCls } from "@/components/phase06/ui";

type State = ActionState<undefined>;
const SHARE_FIELDS = [
  { name: "showCountryCity", title: "Country and city", description: "Allow these location details to be included on a future member profile." },
  { name: "showOccupation", title: "Occupation", description: "Allow your occupation to be included on a future member profile." },
  { name: "showHobby", title: "Hobby", description: "Allow your hobby to be included on a future member profile." },
  { name: "showPrimaryDevice", title: "Primary device", description: "Allow your primary device to be included on a future member profile." },
] as const;

export function UserPrivacyForm({ initial }: { initial: PrivacyPreferences }) {
  const id = useId();
  const [state, action] = useActionState<State, FormData>(savePrivacyPreferencesAction, IDLE);
  const errors = state.status === "error" ? state.fieldErrors ?? {} : {};

  return (
    <form action={action} className="space-y-5">
      <section className={cardCls + " space-y-4"}>
        <div>
          <h2 className="text-base font-semibold text-slate-900">Profile visibility preference</h2>
          <p className="mt-1 text-sm text-slate-600">This is a saved preference for a future member-profile feature. It does not change current access to your profile.</p>
        </div>
        <fieldset aria-describedby={errors.profileVisibility ? id + "-visibility-help " + id + "-visibility-error" : id + "-visibility-help"}>
          <legend className="text-sm font-medium text-slate-900">Who should be allowed to view optional profile details in a future member profile?</legend>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {PROFILE_VISIBILITY_OPTIONS.map((option) => (
              <label key={option.value} className={"flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors hover:border-indigo-300 " + (initial.profileVisibility === option.value ? "border-indigo-500 bg-indigo-50" : "border-slate-200 bg-white")}>
                <input type="radio" name="profileVisibility" value={option.value} defaultChecked={initial.profileVisibility === option.value} className="mt-1 h-4 w-4 accent-indigo-600" />
                <span className="text-sm font-semibold text-slate-900">{option.label}</span>
              </label>
            ))}
          </div>
          <p id={id + "-visibility-help"} className="mt-2 text-xs text-slate-600">Private is the default. Choosing member visibility here will not publish your information today.</p>
          {errors.profileVisibility ? <p id={id + "-visibility-error"} role="alert" className="mt-1 text-xs font-medium text-red-700">{errors.profileVisibility}</p> : null}
        </fieldset>
      </section>

      <section className={cardCls + " space-y-4"}>
        <div>
          <h2 className="text-base font-semibold text-slate-900">Optional details</h2>
          <p className="mt-1 text-sm text-slate-600">Each item is off by default and can be controlled separately.</p>
        </div>
        <div className="divide-y divide-slate-200">
          {SHARE_FIELDS.map((field) => (
            <label key={field.name} className="flex items-start gap-3 py-3">
              <input type="checkbox" name={field.name} value="on" defaultChecked={initial[field.name]} className="mt-1 h-4 w-4 rounded border-slate-400 accent-indigo-600" />
              <span>
                <span className="block text-sm font-semibold text-slate-900">{field.title}</span>
                <span className="mt-1 block text-xs text-slate-600">{field.description}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="sm:w-56"><SubmitButton pending="Saving privacy choices…">Save privacy preferences</SubmitButton></div>
        <Message state={state} />
      </div>
    </form>
  );
}
