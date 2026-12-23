export const SUPPORTED_LOCALES = ["en", "bn"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "bn";
}

/** Account preference wins over this browser's saved choice, which wins over the website default. */
export function resolveLocale(
  accountPreference: unknown,
  cookiePreference: unknown,
  defaultLanguage: Locale,
): Locale {
  if (isLocale(accountPreference)) return accountPreference;
  if (isLocale(cookiePreference)) return cookiePreference;
  return defaultLanguage;
}

const EN = {
  language: "Language",
  menu: "Menu",
  saveLanguage: "Save",
  saving: "Saving…",
  languageSaved: "Language preference saved.",
  languageSaveFailed: "Could not save the language preference.",
  signOut: "Sign out",
  notifications: "Notifications",
  notificationsUnread: "Notifications — {count} unread",
  skipToContent: "Skip to content",
  openMenu: "Open menu",
  closeMenu: "Close menu",
  soon: "Soon",
  adminMenu: "Admin menu",
  adminSections: "Admin sections",
  workerNavigation: "Worker navigation",
  advertiserNavigation: "Advertiser navigation",
  accountSuspended: "Account suspended",
  accountRestricted: "Account restricted",
  suspendedDescription: "Some AL Task features are unavailable while this account is under an urgent review. You can read the notice and request a review.",
  restrictedDescription: "Some AL Task features are temporarily limited. Open Account Appeals to see the reason and request a human review.",
  viewAccountNotice: "View account notice",
  languageAndRegionalFormat: "Language & regional format",
  languageAndRegionalDescription: "Choose your preferred language and the time zone used for notification dates.",
  preferredLanguage: "Preferred language",
  languagePreferenceHint: "Saved to your account. English and বাংলা are supported.",
  timeZone: "Time zone",
  timeZoneHint: "Notification timestamps will use this time zone.",
  workspace: "Workspace",
  workspaceDescription: "Choose which panel is highlighted as your preferred starting workspace on your account page.",
  worker: "Worker",
  advertiser: "Advertiser",
  workerDescription: "Find tasks and manage your work.",
  advertiserDescription: "Create campaigns and manage advertising.",
  accessibility: "Accessibility",
  reduceMotionDescription: "Reduce interface motion across AL Task, including animations and transitions.",
  reduceMotion: "Reduce motion",
  reduceMotionHint: "Your choice is saved to your account.",
  saveSettings: "Save settings",
  savingSettings: "Saving settings…",
} as const;

const BN: Record<keyof typeof EN, string> = {
  language: "ভাষা",
  menu: "মেনু",
  saveLanguage: "সংরক্ষণ",
  saving: "সংরক্ষণ হচ্ছে…",
  languageSaved: "ভাষার পছন্দ সংরক্ষণ করা হয়েছে।",
  languageSaveFailed: "ভাষার পছন্দ সংরক্ষণ করা যায়নি।",
  signOut: "সাইন আউট",
  notifications: "নোটিফিকেশন",
  notificationsUnread: "নোটিফিকেশন — অপঠিত {count}টি",
  skipToContent: "মূল কনটেন্টে যান",
  openMenu: "মেনু খুলুন",
  closeMenu: "মেনু বন্ধ করুন",
  soon: "শীঘ্রই",
  adminMenu: "অ্যাডমিন মেনু",
  adminSections: "অ্যাডমিন বিভাগসমূহ",
  workerNavigation: "কর্মী নেভিগেশন",
  advertiserNavigation: "বিজ্ঞাপনদাতা নেভিগেশন",
  accountSuspended: "অ্যাকাউন্ট স্থগিত",
  accountRestricted: "অ্যাকাউন্ট সীমাবদ্ধ",
  suspendedDescription: "জরুরি পর্যালোচনা চলাকালে AL Task-এর কিছু সুবিধা ব্যবহার করা যাবে না। আপনি নোটিশ পড়তে এবং পর্যালোচনার আবেদন করতে পারবেন।",
  restrictedDescription: "AL Task-এর কিছু সুবিধা সাময়িকভাবে সীমিত। কারণ জানতে এবং মানবিক পর্যালোচনার আবেদন করতে Account Appeals খুলুন।",
  viewAccountNotice: "অ্যাকাউন্ট নোটিশ দেখুন",
  languageAndRegionalFormat: "ভাষা ও আঞ্চলিক ফরম্যাট",
  languageAndRegionalDescription: "আপনার পছন্দের ভাষা এবং নোটিফিকেশনের তারিখের সময় অঞ্চল নির্বাচন করুন।",
  preferredLanguage: "পছন্দের ভাষা",
  languagePreferenceHint: "আপনার অ্যাকাউন্টে সংরক্ষিত হবে। English ও বাংলা সমর্থিত।",
  timeZone: "সময় অঞ্চল",
  timeZoneHint: "নোটিফিকেশনের সময় এই সময় অঞ্চল অনুযায়ী দেখানো হবে।",
  workspace: "ওয়ার্কস্পেস",
  workspaceDescription: "অ্যাকাউন্ট পেজে কোন প্যানেলটি প্রথমে দেখানো হবে তা নির্বাচন করুন।",
  worker: "কর্মী",
  advertiser: "বিজ্ঞাপনদাতা",
  workerDescription: "কাজ খুঁজুন এবং আপনার কাজ পরিচালনা করুন।",
  advertiserDescription: "ক্যাম্পেইন তৈরি করুন এবং বিজ্ঞাপন পরিচালনা করুন।",
  accessibility: "অ্যাক্সেসিবিলিটি",
  reduceMotionDescription: "অ্যানিমেশন ও ট্রানজিশনসহ AL Task-এর ইন্টারফেসের নড়াচড়া কমান।",
  reduceMotion: "নড়াচড়া কমান",
  reduceMotionHint: "আপনার পছন্দ অ্যাকাউন্টে সংরক্ষিত হবে।",
  saveSettings: "সেটিংস সংরক্ষণ",
  savingSettings: "সেটিংস সংরক্ষণ হচ্ছে…",
};

const WORKER_NAV_BN: Record<string, string> = {
  dashboard: "ড্যাশবোর্ড",
  accounts: "অ্যাকাউন্ট যোগ করুন",
  "find-tasks": "কাজ খুঁজুন",
  "my-tasks": "আমার কাজ",
  progress: "আমার অগ্রগতি",
  analytics: "বিশ্লেষণ",
  withdraw: "উত্তোলন",
  support: "সহায়তা",
  appeals: "অ্যাকাউন্ট আপিল",
  "report-account": "অ্যাকাউন্ট রিপোর্ট",
  help: "সহায়তা কেন্দ্র",
  profile: "প্রোফাইল",
};

const ADVERTISER_NAV_BN: Record<string, string> = {
  overview: "ওভারভিউ",
  campaigns: "ক্যাম্পেইন",
  analytics: "বিশ্লেষণ",
  pro: "প্রো ক্যাম্পেইন",
  "add-funds": "ফান্ড যোগ করুন",
  support: "সহায়তা",
  appeals: "অ্যাকাউন্ট আপিল",
  "report-account": "অ্যাকাউন্ট রিপোর্ট",
  help: "সহায়তা কেন্দ্র",
  profile: "প্রোফাইল",
};

const ADMIN_NAV_BN: Record<string, string> = {
  dashboard: "অ্যাডমিন ড্যাশবোর্ড",
  users: "ব্যবহারকারী ব্যবস্থাপনা",
  "account-verification": "অ্যাকাউন্ট যাচাই",
  advertisers: "বিজ্ঞাপনদাতা ব্যবস্থাপনা",
  networks: "নেটওয়ার্ক ব্যবস্থাপনা",
  services: "সার্ভিস ব্যবস্থাপনা",
  campaigns: "ক্যাম্পেইন ব্যবস্থাপনা",
  "task-review": "কাজ পর্যালোচনা",
  "task-reports": "কাজের রিপোর্ট",
  "pro-campaigns": "প্রো ক্যাম্পেইন",
  "add-funds": "ফান্ড যোগ",
  withdrawals: "উত্তোলন",
  "wallet-management": "ওয়ালেট ব্যবস্থাপনা",
  "reward-commission": "রিওয়ার্ড ও কমিশন",
  "support-tickets": "সাপোর্ট টিকিট",
  announcements: "ঘোষণা",
  guides: "গাইড",
  "al-task-rules": "AL Task-এর নিয়ম",
  "analytics-revenue": "অ্যানালিটিক্স ও আয়",
  "notification-management": "নোটিফিকেশন ব্যবস্থাপনা",
  "website-settings": "ওয়েবসাইট সেটিংস",
  "admin-security": "অ্যাডমিন নিরাপত্তা ও কার্যকলাপ লগ",
  "email-infrastructure": "ইমেইল অবকাঠামো",
  integrations: "ইন্টিগ্রেশন অবস্থা",
  "background-jobs": "ব্যাকগ্রাউন্ড কাজ ও পুনরুদ্ধার",
};

export type MessageId = keyof typeof EN;

export function translate(
  locale: Locale,
  id: MessageId,
  values?: Readonly<Record<string, string | number>>,
): string {
  const template = locale === "bn" ? BN[id] : EN[id];
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const value = values?.[key];
    return value === undefined ? match : String(value);
  });
}

export function navigationLabel(locale: Locale, mode: "worker" | "advertiser", id: string, fallback: string): string {
  if (locale === "en") return fallback;
  return (mode === "worker" ? WORKER_NAV_BN : ADVERTISER_NAV_BN)[id] ?? fallback;
}

export function adminNavigationLabel(locale: Locale, slug: string, fallback: string): string {
  if (locale === "en") return fallback;
  return ADMIN_NAV_BN[slug] ?? fallback;
}
