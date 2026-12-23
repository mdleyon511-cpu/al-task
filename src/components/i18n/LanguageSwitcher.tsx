"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { IDLE } from "@/lib/common/core/flow";
import type { ActionState } from "@/lib/common/core/flow";
import { useLocale } from "./LocaleProvider";
import { translate } from "@/lib/i18n/core";
import { updatePreferredLanguageAction } from "@/app/(protected)/account/settings/actions";

export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const locale = useLocale();
  const inputId = useId();
  const router = useRouter();
  const [selected, setSelected] = useState(locale);
  const [state, action, pending] = useActionState<ActionState<undefined>, FormData>(
    updatePreferredLanguageAction,
    IDLE,
  );

  useEffect(() => setSelected(locale), [locale]);
  useEffect(() => {
    if (state.status === "success") router.refresh();
  }, [state, router]);

  return (
    <form action={action} className={`flex flex-wrap items-center gap-2 ${className}`}>
      <label htmlFor={inputId} className="sr-only">{translate(locale, "language")}</label>
      <select
        id={inputId}
        name="preferredLanguage"
        value={selected}
        onChange={(event) => setSelected(event.target.value as "en" | "bn")}
        className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
      >
        <option value="en">English</option>
        <option value="bn">বাংলা</option>
      </select>
      <button
        type="submit"
        disabled={pending || selected === locale}
        className="min-h-9 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
      >
        {pending ? translate(locale, "saving") : translate(locale, "saveLanguage")}
      </button>
      {state.status === "success" ? (
        <span role="status" aria-live="polite" className="w-full text-xs text-emerald-700">
          {state.message || translate(locale, "languageSaved")}
        </span>
      ) : state.status === "error" ? (
        <span role="alert" className="w-full text-xs text-red-700">
          {state.message || translate(locale, "languageSaveFailed")}
        </span>
      ) : null}
    </form>
  );
}
