"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { IDLE } from "@/lib/common/core/flow";
import type { ActionState } from "@/lib/common/core/flow";
import { useLocale, useSaveLanguageAction } from "./LocaleProvider";
import type { Locale } from "@/lib/i18n/core";
import { translate } from "@/lib/i18n/core";
import type { SaveLanguageAction } from "./LocaleProvider";

export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const locale = useLocale();
  const saveLanguageAction = useSaveLanguageAction();

  // Remount the small form when the server-confirmed locale changes. This resets
  // the selected option without an effect-driven state update or hydration flash.
  return (
    <LanguageSwitcherForm
      key={locale}
      locale={locale}
      saveLanguageAction={saveLanguageAction}
      className={className}
    />
  );
}

function LanguageSwitcherForm({
  locale,
  saveLanguageAction,
  className,
}: {
  locale: Locale;
  saveLanguageAction: SaveLanguageAction;
  className: string;
}) {
  const inputId = useId();
  const router = useRouter();
  const [selected, setSelected] = useState(locale);
  const [state, action, pending] = useActionState<ActionState<undefined>, FormData>(
    saveLanguageAction,
    IDLE,
  );

  useEffect(() => {
    if (state.status === "success") router.refresh();
  }, [state, router]);

  return (
    <form action={action} className={`flex flex-wrap items-center gap-2 ${className}`}>
      <label htmlFor={inputId} className="sr-only">{translate(locale, "language")}</label>
      <select
        id={inputId}
        name="preferredLanguage"
        aria-invalid={state.status === "error"}
        aria-describedby={state.status === "error" ? `${inputId}-error` : undefined}
        value={selected}
        onChange={(event) => setSelected(event.target.value as Locale)}
        className="min-h-11 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
      >
        <option value="en">English</option>
        <option value="bn">বাংলা</option>
      </select>
      <button
        type="submit"
        disabled={pending || selected === locale}
        className="min-h-11 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
      >
        {pending ? translate(locale, "saving") : translate(locale, "saveLanguage")}
      </button>
      {state.status === "success" ? (
        <span role="status" aria-live="polite" className="w-full text-xs text-emerald-700">
          {state.message || translate(locale, "languageSaved")}
        </span>
      ) : state.status === "error" ? (
        <span id={`${inputId}-error`} role="alert" aria-atomic="true" className="w-full text-sm text-red-700">
          {state.message || translate(locale, "languageSaveFailed")}
        </span>
      ) : null}
    </form>
  );
}
