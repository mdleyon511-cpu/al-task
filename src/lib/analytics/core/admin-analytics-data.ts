import type { DbClient, Section } from "../../dashboard/core/data";
import {
  parseAdminAnalyticsQuery,
  toAdminAnalytics,
  type AdminAnalytics,
  type AdminAnalyticsQuery,
} from "./admin-analytics.ts";

type RpcResult = { data: unknown; error: { message?: string } | null };
type RpcClient = { rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResult> };
const failed = (): Section<AdminAnalytics> => ({
  status: "error",
  message: "Admin analytics could not be loaded. Please try again.",
});

export async function loadAdminAnalytics(
  db: DbClient,
  input: { from: unknown; to: unknown; granularity: unknown },
): Promise<Section<AdminAnalytics>> {
  const query = parseAdminAnalyticsQuery(input.from, input.to, input.granularity);
  if (!query.ok) return { status: "error", message: query.message };
  try {
    const { data, error } = await (db as unknown as RpcClient).rpc("get_admin_platform_analytics", {
      p_from: (query.value as AdminAnalyticsQuery).from,
      p_to: query.value.to,
      p_granularity: query.value.granularity,
    });
    if (error) return failed();
    const analytics = toAdminAnalytics(data);
    return analytics ? { status: "ok", data: analytics } : failed();
  } catch {
    return failed();
  }
}
