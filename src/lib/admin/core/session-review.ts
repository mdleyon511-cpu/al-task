export type AdminSessionReviewItem = {
  username: string | null;
  role_codes: string[];
  created_at: string | null;
  last_refreshed_at: string | null;
  not_after: string | null;
  aal: string | null;
  ip_prefix: string | null;
  user_agent: string;
  is_current_session: boolean;
  session_limit_state: "no_limit" | "past_limit" | "within_limit";
};

export type AdminSessionReviewPage = {
  items: AdminSessionReviewItem[];
  totalCount: number;
  limit: number;
  offset: number;
};

const asString = (value: unknown, max = 300): string | null =>
  typeof value === "string" && value.length > 0 ? value.slice(0, max) : null;

const asTimestamp = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > 64) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? value : null;
};

export function parseAdminSessionReview(value: unknown): AdminSessionReviewPage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.items) || !Number.isInteger(raw.total_count) ||
      !Number.isInteger(raw.limit) || !Number.isInteger(raw.offset)) return null;

  const items: AdminSessionReviewItem[] = [];
  for (const candidate of raw.items) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
    const item = candidate as Record<string, unknown>;
    if (typeof item.is_current_session !== "boolean") return null;
    if (!["no_limit", "past_limit", "within_limit"].includes(String(item.session_limit_state))) return null;
    if (!Array.isArray(item.role_codes) || !item.role_codes.every((x) => typeof x === "string")) return null;

    items.push({
      username: asString(item.username, 40),
      role_codes: item.role_codes.filter((x): x is string => typeof x === "string").slice(0, 12),
      created_at: asTimestamp(item.created_at),
      last_refreshed_at: asTimestamp(item.last_refreshed_at),
      not_after: asTimestamp(item.not_after),
      aal: item.aal === "aal1" || item.aal === "aal2" ? item.aal : null,
      ip_prefix: asString(item.ip_prefix, 50),
      user_agent: asString(item.user_agent, 160) ?? "",
      is_current_session: item.is_current_session,
      session_limit_state: item.session_limit_state as AdminSessionReviewItem["session_limit_state"],
    });
  }

  const limit = Math.min(Math.max(Number(raw.limit), 1), 100);
  const offset = Math.min(Math.max(Number(raw.offset), 0), 100000);
  return { items, totalCount: Math.max(0, Number(raw.total_count)), limit, offset };
}

/** Reduce raw user-agent details to a short browser/platform hint before rendering. */
export function summarizeAdminUserAgent(value: string): string {
  const ua = value.toLowerCase();
  const browser = ua.includes("edg/") ? "Edge"
    : ua.includes("opr/") ? "Opera"
    : ua.includes("firefox/") ? "Firefox"
    : ua.includes("chrome/") || ua.includes("crios/") ? "Chrome"
    : ua.includes("safari/") ? "Safari"
    : "Other browser";
  const platform = ua.includes("windows") ? "Windows"
    : ua.includes("android") ? "Android"
    : ua.includes("iphone") || ua.includes("ipad") || ua.includes("ios") ? "iOS"
    : ua.includes("mac os") || ua.includes("macintosh") ? "macOS"
    : ua.includes("linux") ? "Linux"
    : "device";
  return ua ? `${browser} on ${platform}` : "Device details unavailable";
}
