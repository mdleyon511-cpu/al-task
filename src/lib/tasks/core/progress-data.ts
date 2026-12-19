// Read-only loaders for the authenticated worker progress and achievement RPCs.
import type { DbClient, Section } from "../../dashboard/core/data";
import { toAchievementHistory, type AchievementHistoryItem } from "./achievements.ts";
import { toWorkerProgress, type WorkerProgress } from "./progress.ts";

type RpcResult = {
  data: unknown;
  error: { message?: string } | null;
};

type RpcClient = {
  rpc(name: string): PromiseLike<RpcResult>;
};

const failed = <T>(label: string): Section<T> => ({
  status: "error",
  message: `${label} could not be loaded. Please try again.`,
});

async function callRpc(db: DbClient, name: string): Promise<RpcResult> {
  return await (db as unknown as RpcClient).rpc(name);
}

export async function loadWorkerProgress(db: DbClient): Promise<Section<WorkerProgress>> {
  try {
    const { data, error } = await callRpc(db, "get_my_worker_progress");
    if (error) return failed<WorkerProgress>("Your progress");
    const progress = toWorkerProgress(data);
    return progress ? { status: "ok", data: progress } : failed<WorkerProgress>("Your progress");
  } catch {
    return failed<WorkerProgress>("Your progress");
  }
}

export async function loadWorkerAchievementHistory(
  db: DbClient,
): Promise<Section<AchievementHistoryItem[]>> {
  try {
    const { data, error } = await callRpc(db, "get_my_achievement_history");
    if (error) return failed<AchievementHistoryItem[]>("Your achievement history");
    const history = toAchievementHistory(data);
    return history ? { status: "ok", data: history } : failed<AchievementHistoryItem[]>("Your achievement history");
  } catch {
    return failed<AchievementHistoryItem[]>("Your achievement history");
  }
}

export async function loadWorkerProgressPage(db: DbClient) {
  const [progress, history] = await Promise.all([
    loadWorkerProgress(db),
    loadWorkerAchievementHistory(db),
  ]);
  return { progress, history };
}
