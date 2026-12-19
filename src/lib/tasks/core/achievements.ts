// Strict parser for the worker's earned/revoked achievement history RPC.
// Thresholds remain exact 1e-8 USD units (BigInt), matching dashboard money handling.
import { toUnits } from "../../dashboard/core/money.ts";

const TYPES = new Set(["tasks_completed", "earnings"]);
const STATUSES = new Set(["earned", "revoked"]);

export type AchievementHistoryItem = {
  userAchievementId: string;
  achievementId: string;
  code: string;
  achievementType: "tasks_completed" | "earnings";
  thresholdUnits: bigint;
  name: string;
  description: string | null;
  sortOrder: number;
  status: "earned" | "revoked";
  earnedAt: string;
  revokedAt: string | null;
};

type Row = Record<string, unknown>;

const asRow = (value: unknown): Row | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Row
    : null;

const nonEmpty = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

const dateText = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 && Number.isFinite(Date.parse(value))
    ? value
    : null;

const nullableText = (value: unknown): string | null =>
  value === null || value === undefined ? null : typeof value === "string" ? value : null;

const nonNegativeInteger = (value: unknown): number | null => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
};

/** Returns null for malformed, duplicated, or inconsistent RPC history data. */
export function toAchievementHistory(value: unknown): AchievementHistoryItem[] | null {
  if (!Array.isArray(value)) return null;

  const result: AchievementHistoryItem[] = [];
  const historyIds = new Set<string>();
  const achievementIds = new Set<string>();

  for (const item of value) {
    const row = asRow(item);
    if (!row) return null;

    const userAchievementId = nonEmpty(row.user_achievement_id);
    const achievementId = nonEmpty(row.achievement_id);
    const code = nonEmpty(row.code);
    const name = nonEmpty(row.name);
    const achievementType = nonEmpty(row.achievement_type);
    const thresholdUnits = toUnits(row.threshold);
    const sortOrder = nonNegativeInteger(row.sort_order);
    const status = nonEmpty(row.status);
    const earnedAt = dateText(row.earned_at);
    const revokedAt = row.revoked_at === null || row.revoked_at === undefined
      ? null
      : dateText(row.revoked_at);
    const description = nullableText(row.description);

    if (row.description !== null && row.description !== undefined && typeof row.description !== "string") return null;

    if (
      !userAchievementId || !achievementId || !code || !name ||
      !achievementType || !TYPES.has(achievementType) ||
      thresholdUnits === null || thresholdUnits <= 0n ||
      sortOrder === null || !status || !STATUSES.has(status) ||
      !earnedAt || (row.revoked_at !== null && row.revoked_at !== undefined && !revokedAt)
    ) return null;

    if (status === "earned" && revokedAt !== null) return null;
    if (status === "revoked" && revokedAt === null) return null;
    if (historyIds.has(userAchievementId) || achievementIds.has(achievementId)) return null;

    historyIds.add(userAchievementId);
    achievementIds.add(achievementId);
    result.push({
      userAchievementId,
      achievementId,
      code,
      achievementType: achievementType as AchievementHistoryItem["achievementType"],
      thresholdUnits,
      name,
      description,
      sortOrder,
      status: status as AchievementHistoryItem["status"],
      earnedAt,
      revokedAt,
    });
  }

  return result;
}
