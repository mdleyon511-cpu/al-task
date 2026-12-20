import type { DbClient, Section } from "../../dashboard/core/data";
import {
  parseWorkerAnalyticsQuery,
  toWorkerAnalytics,
  type WorkerAnalytics,
  type WorkerAnalyticsQuery,
} from "./worker-analytics.ts";

type RpcResult = {
  data: unknown;
  error: { message?: string } | null;
};

type RpcClient = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResult>;
};

const failed = (): Section<WorkerAnalytics> => ({
  status: "error",
  message: "Worker analytics could not be loaded. Please try again.",
});

async function callRpc(
  db: DbClient,
  args: WorkerAnalyticsQuery,
): Promise<RpcResult> {
  return await (db as unknown as RpcClient).rpc("get_my_worker_analytics", {
    p_from: args.from,
    p_to: args.to,
    p_granularity: args.granularity,
  });
}

export async function loadWorkerAnalytics(
  db: DbClient,
  input: { from: unknown; to: unknown; granularity: unknown },
): Promise<Section<WorkerAnalytics>> {
  const query = parseWorkerAnalyticsQuery(input.from, input.to, input.granularity);
  if (!query.ok) return { status: "error", message: query.message };

  try {
    const { data, error } = await callRpc(db, query.value);
    if (error) return failed();
    const analytics = toWorkerAnalytics(data);
    return analytics ? { status: "ok", data: analytics } : failed();
  } catch {
    return failed();
  }
}
