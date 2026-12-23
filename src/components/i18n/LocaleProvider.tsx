"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import type { ActionState } from "@/lib/common/core/flow";
import type { Locale } from "@/lib/i18n/core";

export type SaveLanguageAction = (
  previous: ActionState<undefined>,
  formData: FormData,
) => Promise<ActionState<undefined>>;

const LocaleContext = createContext<Locale>("en");
const MissingLanguageAction: SaveLanguageAction = async () => ({
  status: "error",
  message: "Language preference is unavailable in this preview.",
  stamp: 0,
});
const LanguageActionContext = createContext<SaveLanguageAction>(MissingLanguageAction);

export function LocaleProvider({
  locale,
  saveLanguageAction,
  children,
}: {
  locale: Locale;
  saveLanguageAction: SaveLanguageAction;
  children: ReactNode;
}) {
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return (
    <LocaleContext.Provider value={locale}>
      <LanguageActionContext.Provider value={saveLanguageAction}>
        {children}
      </LanguageActionContext.Provider>
    </LocaleContext.Provider>
  );
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

export function useSaveLanguageAction(): SaveLanguageAction {
  return useContext(LanguageActionContext);
}
