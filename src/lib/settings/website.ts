export const WEBSITE_SETTING_KEYS = [
  "platform.name",
  "platform.logo_reference",
  "support.information",
  "website.configuration",
  "site.maintenance",
  "public_announcement.settings",
] as const;

export type WebsiteSettings = {
  platformName: string;
  logoReference: string;
  support: { email: string; website: string; message: string };
  website: { description: string; defaultLanguage: "en" | "bn"; timeZone: string };
  maintenance: { enabled: boolean; message: string };
  announcement: { enabled: boolean; title: string; message: string; linkLabel: string; linkUrl: string };
};

export type WebsiteSettingRow = { key: string; value: unknown };

export const DEFAULT_WEBSITE_SETTINGS: WebsiteSettings = {
  platformName: "AL Task",
  logoReference: "/logos/al-task-logo.png",
  support: {
    email: "",
    website: "",
    message: "For help with your account or campaigns, contact the AL Task support team.",
  },
  website: {
    description: "AL Task is a human-reviewed social media task marketplace for workers and advertisers.",
    defaultLanguage: "en",
    timeZone: "UTC",
  },
  maintenance: {
    enabled: false,
    message: "We are carrying out scheduled maintenance. Please check back shortly.",
  },
  announcement: {
    enabled: false,
    title: "Platform notice",
    message: "",
    linkLabel: "",
    linkUrl: "",
  },
};

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

/** Same-site paths and HTTPS URLs only. Protocol-relative and traversal paths are rejected. */
export function safeWebsiteHref(value: unknown): string {
  if (typeof value !== "string") return "";
  const href = value.trim();
  if (!href || href.length > 500 || /[\u0000-\u0020\u007f]/.test(href)) return "";
  if (href.startsWith("/") && !href.startsWith("//") && !/(^|\/)\.\.?($|\/|\?)/.test(href)) return href;
  return /^https:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/[^\s]*)?$/i.test(href) ? href : "";
}

function supportedTimeZone(value: unknown): string {
  if (typeof value !== "string" || value.length > 80) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}

export function readWebsiteSettings(rows: readonly WebsiteSettingRow[] | null | undefined): WebsiteSettings {
  const map = new Map((rows ?? []).map((row) => [row.key, row.value]));
  const support = objectValue(map.get("support.information"));
  const website = objectValue(map.get("website.configuration"));
  const maintenance = objectValue(map.get("site.maintenance"));
  const announcement = objectValue(map.get("public_announcement.settings"));

  const logoReference = safeWebsiteHref(map.get("platform.logo_reference"));
  const supportEmail = stringValue(support.email, "").trim();
  const announcementLinkUrl = safeWebsiteHref(announcement.link_url);

  return {
    platformName: stringValue(map.get("platform.name"), DEFAULT_WEBSITE_SETTINGS.platformName).trim().slice(0, 80)
      || DEFAULT_WEBSITE_SETTINGS.platformName,
    logoReference: logoReference || DEFAULT_WEBSITE_SETTINGS.logoReference,
    support: {
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail) ? supportEmail.slice(0, 254) : "",
      website: safeWebsiteHref(support.website),
      message: stringValue(support.message, DEFAULT_WEBSITE_SETTINGS.support.message).slice(0, 180),
    },
    website: {
      description: stringValue(website.description, DEFAULT_WEBSITE_SETTINGS.website.description).slice(0, 240),
      defaultLanguage: website.default_language === "bn" ? "bn" : "en",
      timeZone: supportedTimeZone(website.time_zone),
    },
    maintenance: {
      enabled: maintenance.enabled === true,
      message: stringValue(maintenance.message, DEFAULT_WEBSITE_SETTINGS.maintenance.message).slice(0, 300),
    },
    announcement: {
      enabled: announcement.enabled === true,
      title: stringValue(announcement.title, DEFAULT_WEBSITE_SETTINGS.announcement.title).slice(0, 100),
      message: stringValue(announcement.message, "").slice(0, 280),
      linkLabel: stringValue(announcement.link_label, "").slice(0, 40),
      linkUrl: announcementLinkUrl,
    },
  };
}
