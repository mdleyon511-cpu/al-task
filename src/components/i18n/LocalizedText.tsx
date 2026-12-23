"use client";

import { adminNavigationLabel, translate, type MessageId } from "@/lib/i18n/core";
import { useLocale } from "./LocaleProvider";

export function LocalizedText({
  id,
  fallback,
  values,
}: {
  id: MessageId;
  fallback?: string;
  values?: Readonly<Record<string, string | number>>;
}) {
  const locale = useLocale();
  return <>{translate(locale, id, values) || fallback || id}</>;
}

export function LocalizedAdminLabel({ slug, fallback }: { slug: string; fallback: string }) {
  const locale = useLocale();
  return <>{adminNavigationLabel(locale, slug, fallback)}</>;
}
