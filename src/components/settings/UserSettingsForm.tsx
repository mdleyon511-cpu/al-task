"use client";

import { useActionState } from "react";
import { IDLE, type ActionState } from "@/lib/common/core/flow";
import { DEFAULT_PANEL_OPTIONS, LANGUAGE_OPTIONS, TIME_ZONE_OPTIONS, type UserSettings } from "@/lib/settings/core";
import { saveUserSettingsAction } from "@/app/(protected)/account/settings/actions";
import { Message, SubmitButton, cardCls, inputCls } from "@/components/phase06/ui";

export function UserSettingsForm({ initial }: { initial: UserSettings }) {
  const [state, action] = useActionState<ActionState<undefined>, FormData>(saveUserSettingsAction, IDLE);
  const errors = (state.status === "error" ? state.fieldErrors : undefined) ?? {};
  const field = (id: string, label: string, name: string, value: string, choices: readonly { value: string; label: string }[], hint: string) => (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-slate-900">{label}</label>
      <select id={id} name={name} defaultValue={value} required aria-invalid={!!errors[name]}
        aria-describedby={errors[name] ? `${id}-hint ${id}-error` : `${id}-hint`} className={inputCls}>
        {choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>
      <p id={`${id}-hint`} className="mt-1 text-xs text-slate-600">{hint}</p>
      {errors[name] ? <p id={`${id}-error`} className="mt-1 text-xs font-medium text-red-700">{errors[name]}</p> : null}
    </div>
  );

  return (
    <form action={action} className="space-y-5">
      <div className={`${cardCls} space-y-5`}>
        <div>
          <h2 className="text-base font-semibold text-slate-900">Language & regional format</h2>
          <p className="mt-1 text-sm text-slate-600">Choose your preferred language and the time zone used for notification dates.</p>
        </div>
        {field("settings-language", "Preferred language", "preferredLanguage", initial.preferredLanguage, LANGUAGE_OPTIONS,
          "Saved to your account. English and বাংলা are the currently supported language preferences.")}
        {field("settings-time-zone", "Time zone", "timeZone", initial.timeZone, TIME_ZONE_OPTIONS,
          "Notification timestamps will use this time zone.")}
      </div>

      <div className={`${cardCls} space-y-4`}>
        <div>
          <h2 className="text-base font-semibold text-slate-900">Workspace</h2>
          <p className="mt-1 text-sm text-slate-600">Choose which panel is highlighted as your preferred starting workspace on your account page.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {DEFAULT_PANEL_OPTIONS.map((choice) => (
            <label key={choice.value} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors hover:border-indigo-300 ${initial.defaultPanel === choice.value ? "border-indigo-500 bg-indigo-50" : "border-slate-200 bg-white"}`}>
              <input type="radio" name="defaultPanel" value={choice.value} defaultChecked={initial.defaultPanel === choice.value}
                className="mt-1 h-4 w-4 accent-indigo-600" />
              <span>
                <span className="block text-sm font-semibold text-slate-900">{choice.label}</span>
                <span className="mt-1 block text-xs text-slate-600">{choice.value === "worker" ? "Find tasks and manage your work." : "Create campaigns and manage advertising."}</span>
              </span>
            </label>
          ))}
        </div>
        {errors.defaultPanel ? <p className="text-xs font-medium text-red-700">{errors.defaultPanel}</p> : null}
      </div>

      <div className={`${cardCls} space-y-3`}>
        <div>
          <h2 className="text-base font-semibold text-slate-900">Accessibility</h2>
          <p className="mt-1 text-sm text-slate-600">Reduce interface motion across AL Task, including animations and transitions.</p>
        </div>
        <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-4">
          <input type="checkbox" name="reducedMotion" value="on" defaultChecked={initial.reducedMotion}
            className="mt-1 h-4 w-4 rounded accent-indigo-600" />
          <span>
            <span className="block text-sm font-semibold text-slate-900">Reduce motion</span>
            <span className="mt-1 block text-xs text-slate-600">Recommended for people who prefer fewer animations. Your choice is saved to your account.</span>
          </span>
        </label>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="sm:w-56"><SubmitButton pending="Saving settings…">Save settings</SubmitButton></div>
        <Message state={state} />
      </div>
    </form>
  );
}
