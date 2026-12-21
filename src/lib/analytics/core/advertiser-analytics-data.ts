import type { DbClient, Section } from "../../dashboard/core/data";
import {
  parseAdvertiserAnalyticsQuery,
  toAdvertiserAnalytics,
  type AdvertiserAnalytics,
  type AdvertiserAnalyticsQuery,
} from "./advertiser-analytics.ts";

type RpcResult = {
  data: unknown;
  error: { message?: string } | null;
};

type RpcClient = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResult>;
};

const failed = (): Section<AdvertiserAnalytics> => ({
  status: "error",
  message: "Advertiser analytics could not be loaded. Please try again.",
});

async function callRpc(
  db: DbClient,
  args: AdvertiserAnalyticsQuery,
): Promise<RpcResult> {
  return await (db as unknown as RpcClient).rpc("get_my_advertiser_analytics", {
    p_from: args.from,
    p_to: args.to,
    p_granularity: args.granularity,
  });
}

export async function loadAdvertiserAnalytics(
  db: DbClient,
  input: { from: unknown; to: unknown; granularity: unknown },
): Promise<Section<AdvertiserAnalytics>> {
  const query = parseAdvertiserAnalyticsQuery(input.from, input.to, input.granularity);
  if (!query.ok) return { status: "error", message: query.message };

  try {
    const { data, error } = await callRpc(db, query.value);
    if (error) return failed();
    const analytics = toAdvertiserAnalytics(data);
    return analytics ? { status: "ok", data: analytics } : failed();
  } catch {
    return failed();
  }
}
