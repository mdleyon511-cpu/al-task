import { requireMode } from "@/lib/dashboard/access";
import { WorkerProgressPageView } from "@/components/dashboard/WorkerProgress";
import { loadWorkerProgressPage } from "@/lib/tasks/core/progress-data";

export const metadata = { title: "My progress — AL Task" };

export default async function WorkerProgressPage() {
  const { db } = await requireMode("worker", "/worker/progress");
  const { progress, history } = await loadWorkerProgressPage(db);
  return <WorkerProgressPageView progress={progress} history={history} />;
}
